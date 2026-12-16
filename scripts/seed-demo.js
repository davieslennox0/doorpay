// Seeds the demo: one vendor, two buyers, five orders in mixed states, all on CKB testnet.
// Usage: node scripts/seed-demo.js  (API must be running; DOORPAY_API defaults to localhost:3201)
import crypto from 'crypto';

const API = process.env.DOORPAY_API || 'http://127.0.0.1:3201';
const VENDOR = "Ada's Thrift, Yaba";

const post = (u, b) => fetch(API + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(async (r) => {
  const d = await r.json();
  if (!r.ok) throw new Error(`${u}: ${d.error}`);
  return d;
});
const secret = () => {
  const s = crypto.randomBytes(32);
  return { s: s.toString('hex'), h: '0x' + crypto.createHash('sha256').update(s).digest('hex') };
};

const plan = [
  { item: 'Ankara jacket, M', ckb: 10, buyer: 'Tope', end: 'delivered' },
  { item: 'Adire scarf', ckb: 4, buyer: 'Chioma', end: 'delivered' },
  { item: 'Sneakers, 42', ckb: 12, buyer: 'Tope', end: 'rejected', reason: 'wrong size' },
  { item: 'Ankara bag', ckb: 6, buyer: 'Chioma', end: 'locked' },
  { item: 'Linen shirt', ckb: 3, buyer: 'Tope', end: 'created' },
];

for (const p of plan) {
  const o = await post('/api/orders', { item: p.item, priceCkb: p.ckb, buyerName: p.buyer, vendorName: VENDOR });
  console.log(`[${p.end}] ${p.item} (${o.id})`);
  if (p.end === 'created') continue;
  const sec = secret();
  await post(`/api/orders/${o.id}/lock`, { paymentHash: sec.h });
  if (p.end === 'locked') continue;
  if (p.end === 'delivered') await post(`/api/orders/${o.id}/deliver`, { preimage: sec.s });
  if (p.end === 'rejected') await post(`/api/orders/${o.id}/reject`, { reason: p.reason });
}
console.log('seeded.');
