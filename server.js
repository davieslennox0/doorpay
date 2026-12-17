// Doorpay API: pay-on-delivery orders locked in Fiber hold invoices. The buyer's delivery
// secret never reaches the server until the rider scans it at the door.
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { FiberClient } from './lib/fiber.js';
import { getPqKeypair, signReceipt, toBase64, verifyPqSignature } from './lib/pq-signing.js';
import { AnchorService, readAnchors, leafFor } from './lib/anchor.js';
import QRCode from 'qrcode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.DOORPAY_PORT || 3201);
const VENDOR_RPC = process.env.PROVIDER_FIBER_RPC || 'http://127.0.0.1:8227';
const BUYER_RPC = process.env.AGENT_FIBER_RPC || 'http://127.0.0.1:8237';
const PQ_SEED = process.env.PQ_SEED;
const DELIVERY_WINDOW_MS = 6 * 3600 * 1000;
const HTLC_BACKSTOP_MS = 16 * 3600 * 1000;
const NGN_PER_CKB = 2500; // fixed demo rate, shown in the UI

const ORDERS_PATH = path.join(__dirname, 'data', 'orders.json');
const RECEIPTS_PATH = path.join(__dirname, 'data', 'receipts.jsonl');

const vendorFiber = new FiberClient(VENDOR_RPC);
const buyerFiber = new FiberClient(BUYER_RPC);
const pq = getPqKeypair(PQ_SEED);
const pqPublicKey = toBase64(pq.publicKey);
const anchorService = new AnchorService({ anchorPrivateKey: process.env.ANCHOR_PRIVATE_KEY, network: 'testnet' });

function loadOrders() {
  if (!fs.existsSync(ORDERS_PATH)) return {};
  return JSON.parse(fs.readFileSync(ORDERS_PATH, 'utf8'));
}
function saveOrders(orders) {
  fs.mkdirSync(path.dirname(ORDERS_PATH), { recursive: true });
  fs.writeFileSync(ORDERS_PATH, JSON.stringify(orders, null, 2));
}
function appendReceipt(receipt) {
  fs.mkdirSync(path.dirname(RECEIPTS_PATH), { recursive: true });
  fs.appendFileSync(RECEIPTS_PATH, JSON.stringify(receipt) + '\n');
}
function sha256Hex(hexSecret) {
  return '0x' + crypto.createHash('sha256').update(Buffer.from(hexSecret.replace(/^0x/, ''), 'hex')).digest('hex');
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
async function pollUntil(fn, ok, tries, intervalMs) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (ok(v)) return v;
    await sleep(intervalMs);
  }
  return null;
}
function publicOrder(o) {
  const { lockedAt, deliveredAt, ...rest } = o;
  return { ...rest, lockedAt, deliveredAt, ngn: Math.round((Number(o.amountShannons) / 1e8) * NGN_PER_CKB) };
}
function signedReceipt(order, extra) {
  const payload = {
    receiptId: crypto.randomUUID(),
    orderId: order.id,
    vendor: order.vendorName,
    buyer: order.buyerName,
    amountShannons: order.amountShannons,
    paymentHash: order.paymentHash,
    status: extra.status,
    reason: extra.reason,
    timestamp: Date.now(),
  };
  const signed = signReceipt(payload, PQ_SEED);
  const receipt = { ...payload, signature: signed.signature, publicKey: signed.publicKey, algorithm: signed.algorithm };
  appendReceipt(receipt);
  anchorService.recordReceipt(receipt);
  return receipt;
}

const app = express();
app.use(express.json());

app.get('/api/health', (req, res) => res.json({ ok: true, network: 'testnet', pqPublicKey }));

app.post('/api/orders', (req, res) => {
  const { item, priceCkb, buyerName, vendorName } = req.body || {};
  const ckb = Number(priceCkb);
  if (!item || !buyerName || !vendorName || !(ckb > 0)) {
    return res.status(400).json({ error: 'item, priceCkb (>0), buyerName, vendorName are required' });
  }
  const id = crypto.randomBytes(6).toString('hex');
  const orders = loadOrders();
  orders[id] = {
    id,
    item,
    buyerName,
    vendorName,
    amountShannons: String(Math.round(ckb * 1e8)),
    status: 'created',
    createdAt: Date.now(),
    paymentHash: null,
    lockedAt: null,
    deliveredAt: null,
    settleMs: null,
  };
  saveOrders(orders);
  res.status(201).json({ id, link: `/o/${id}` });
});

app.get('/api/orders', (req, res) => {
  const list = Object.values(loadOrders()).map(publicOrder).sort((a, b) => b.createdAt - a.createdAt);
  res.json({ orders: list });
});

app.get('/api/orders/:id', async (req, res) => {
  const orders = loadOrders();
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  if (order.status === 'awaiting') {
    try {
      const inv = await vendorFiber.getInvoice(order.paymentHash);
      if (inv.status === 'Received') {
        order.status = 'locked';
        order.lockedAt = Date.now();
        saveOrders(orders);
      } else if (inv.status === 'Cancelled' || inv.status === 'Expired') {
        order.status = 'created';
        order.invoice = null;
        order.paymentHash = null;
        saveOrders(orders);
      }
    } catch (err) {
      console.error(`invoice check failed for ${order.id}: ${err.message}`);
    }
  }
  const awaiting = order.status === 'awaiting' && order.invoice;
  const qrSvg = awaiting ? await QRCode.toString(order.invoice, { type: 'svg', margin: 1 }) : null;
  res.json({ order: publicOrder(order), invoice: awaiting ? order.invoice : null, qrSvg, windowMs: DELIVERY_WINDOW_MS });
});

// Wallet-first flow: create the hold invoice for H so the buyer can scan it and pay from their own wallet.
app.post('/api/orders/:id/invoice', async (req, res) => {
  const orders = loadOrders();
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  if (order.status !== 'created') return res.status(409).json({ error: `order is ${order.status}` });
  const { paymentHash } = req.body || {};
  if (!/^0x[0-9a-f]{64}$/i.test(paymentHash || '')) return res.status(400).json({ error: 'paymentHash must be 0x + 32 bytes hex' });
  try {
    const inv = await vendorFiber.newInvoice({
      amountShannons: BigInt(order.amountShannons),
      description: `Doorpay ${order.id}: ${order.item} (${order.buyerName})`,
      hashAlgorithm: 'sha256',
      paymentHash,
      expirySeconds: 3600,
      finalExpiryDeltaMs: HTLC_BACKSTOP_MS,
    });
    order.paymentHash = paymentHash;
    order.invoice = inv.invoice_address;
    order.status = 'awaiting';
    saveOrders(orders);
    res.json({ order: publicOrder(order), invoice: inv.invoice_address });
  } catch (err) {
    res.status(502).json({ error: `invoice failed: ${err.message}` });
  }
});

// Buyer's browser generated s and sends only H = sha256(s). The server never sees s here.
app.post('/api/orders/:id/lock', async (req, res) => {
  const orders = loadOrders();
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  if (order.status !== 'created') return res.status(409).json({ error: `order is ${order.status}` });
  const { paymentHash } = req.body || {};
  if (!/^0x[0-9a-f]{64}$/i.test(paymentHash || '')) return res.status(400).json({ error: 'paymentHash must be 0x + 32 bytes hex' });

  try {
    const inv = await vendorFiber.newInvoice({
      amountShannons: BigInt(order.amountShannons),
      description: `Doorpay order ${order.id}: ${order.item}`,
      hashAlgorithm: 'sha256',
      paymentHash,
      expirySeconds: 3600,
      finalExpiryDeltaMs: HTLC_BACKSTOP_MS,
    });
    buyerFiber.sendPayment({ invoice: inv.invoice_address }).catch(() => {});
    const held = await pollUntil(() => vendorFiber.getInvoice(paymentHash), (i) => i.status === 'Received', 30, 2000);
    if (!held) return res.status(504).json({ error: 'payment did not lock in time' });
  } catch (err) {
    return res.status(502).json({ error: `lock failed: ${err.message}` });
  }

  order.paymentHash = paymentHash;
  order.status = 'locked';
  order.lockedAt = Date.now();
  saveOrders(orders);
  res.json({ order: publicOrder(order) });
});

// Rider scan: the QR carries s. Verified against H, then the held HTLC settles and the vendor is paid.
app.post('/api/orders/:id/deliver', async (req, res) => {
  const orders = loadOrders();
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  if (order.status !== 'locked') return res.status(409).json({ error: `order is ${order.status}` });
  const { preimage } = req.body || {};
  if (!preimage || sha256Hex(preimage) !== order.paymentHash) return res.status(400).json({ error: 'delivery code does not match this order' });

  const started = Date.now();
  try {
    await vendorFiber.settleInvoice(order.paymentHash, preimage);
    const paid = await pollUntil(() => buyerFiber.getPayment(order.paymentHash), (p) => p.status === 'Success', 15, 2000);
    if (!paid) return res.status(504).json({ error: 'settlement not confirmed in time' });
  } catch (err) {
    return res.status(502).json({ error: `settle failed: ${err.message}` });
  }

  order.status = 'delivered';
  order.deliveredAt = Date.now();
  order.settleMs = order.deliveredAt - started;
  const receipt = signedReceipt(order, { status: 'delivered' });
  saveOrders(orders);
  res.json({ order: publicOrder(order), settleMs: order.settleMs, receipt });
});

// Buyer rejects while held: the vendor cancels the HTLC and the buyer's funds return.
app.post('/api/orders/:id/reject', async (req, res) => {
  const orders = loadOrders();
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  if (order.status !== 'locked') return res.status(409).json({ error: `order is ${order.status}` });
  const reason = (req.body && req.body.reason) || 'buyer rejected item';
  try {
    await vendorFiber.cancelInvoice(order.paymentHash);
  } catch (err) {
    return res.status(502).json({ error: `refund failed: ${err.message}` });
  }
  order.status = 'refunded';
  order.reason = reason;
  const receipt = signedReceipt(order, { status: 'refunded', reason });
  saveOrders(orders);
  res.json({ order: publicOrder(order), receipt });
});

function readReceipts() {
  if (!fs.existsSync(RECEIPTS_PATH)) return [];
  return fs.readFileSync(RECEIPTS_PATH, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

app.get('/api/anchors', (req, res) => res.json({ anchors: readAnchors() }));

app.get('/api/receipts/:id/verify', (req, res) => {
  const receipts = readReceipts();
  const receipt = receipts.find((r) => r.receiptId === req.params.id);
  if (!receipt) return res.status(404).json({ error: 'receipt not found' });
  const { signature, publicKey, algorithm, ...payload } = receipt;
  const signatureValid = verifyPqSignature(payload, signature, publicKey);
  const anchor = readAnchors().find((a) => a.receiptIds.includes(receipt.receiptId)) || null;
  const merkle = anchor ? anchorService.proofFor(receipt.receiptId, receipts) : null;
  res.json({ receipt, signatureValid, algorithm, anchor, merkleValid: merkle ? Boolean(merkle.valid ?? merkle) : null });
});

app.get('/api/stats', (req, res) => {
  const orders = Object.values(loadOrders());
  const sum = (list) => list.reduce((s, o) => s + Number(o.amountShannons), 0);
  const delivered = orders.filter((o) => o.status === 'delivered');
  const refunded = orders.filter((o) => o.status === 'refunded' || o.status === 'expired');
  const locked = orders.filter((o) => o.status === 'locked');
  const settleTimes = delivered.map((o) => o.settleMs).filter((x) => x != null).sort((a, b) => a - b);
  res.json({
    orders: orders.length,
    lockedValueShannons: String(sum(locked)),
    settledValueShannons: String(sum(delivered)),
    refunds: refunded.length,
    refundedValueShannons: String(sum(refunded)),
    medianSettleMs: settleTimes.length ? settleTimes[Math.floor(settleTimes.length / 2)] : null,
  });
});

// Expiry worker: a held order past the delivery window is cancelled and refunded.
setInterval(async () => {
  const orders = loadOrders();
  let changed = false;
  for (const o of Object.values(orders)) {
    if (o.status === 'locked' && Date.now() - o.lockedAt > DELIVERY_WINDOW_MS) {
      try {
        await vendorFiber.cancelInvoice(o.paymentHash);
        o.status = 'expired';
        o.reason = 'delivery window passed';
        signedReceipt(o, { status: 'expired', reason: o.reason });
        changed = true;
      } catch (err) {
        console.error(`expiry cancel failed for ${o.id}: ${err.message}`);
      }
    }
  }
  if (changed) saveOrders(orders);
}, 30_000);

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => console.log(`doorpay api on :${PORT}`));
