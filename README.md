# Doorpay

Pay on delivery, without the cash. The delivery code is the payment.

Doorpay locks a buyer's payment in a Fiber hold invoice at checkout. The buyer's delivery
QR is the payment secret. When the rider scans it at the door, the vendor is paid. If the
order is rejected or the 6-hour window passes, the buyer is refunded automatically. No
cash, no escrow contract, no per-order gas.

## How it uses Fiber

- **Lock**: the buyer's browser generates a 32-byte secret s and sends only H = sha256(s).
  The vendor's node creates a hold invoice for H, and the order page shows it as a QR code.
  The buyer scans it with a Fiber wallet and pays; once the HTLC is held (`Received`) the
  order moves to locked, and the vendor cannot claim the funds yet. A hosted demo wallet
  can pay instead, as a fallback. Wallets must support hold invoices (a payment hash with
  no preimage) to pay this QR.
- **Deliver**: the rider scans s from the buyer's QR. The server checks sha256(s) = H and
  calls `settle_invoice`, which releases the funds to the vendor in about 2 seconds.
- **Reject / expire**: `cancel_invoice` on the held invoice returns the funds to the buyer.
  The expiry worker runs this for any order held past 6 hours.

Feasibility was checked against the live testnet nodes: `scripts/hold-test.js` covers both
the settle and the cancel path. Findings, including a 16-hour minimum in the RPC docs that
the node does not enforce, are in `NOTES.md`.

## What is real and what is mocked

Real (CKB testnet): hold invoices, settlement, refunds, ML-DSA-44 signed receipts, and
Merkle anchoring of receipt batches to CKB testnet.

Mocked for the demo: buyer wallets are hosted on the demo node (not self-custodial),
there is no real login (names only), the ₦ rate is fixed at ₦2,500 per CKB, and no
Naira rails exist. Everything is testnet; no real money moves.

## Run it

```bash
npm install
# export PROVIDER_FIBER_RPC, AGENT_FIBER_RPC, PQ_SEED, ANCHOR_PRIVATE_KEY
node server.js                  # API + static page on :3201
node scripts/seed-demo.js       # five demo orders in mixed states
node scripts/hold-test.js       # feasibility gate: settle and cancel on testnet
```

Deploy on the VPS with `deploy/deploy.sh` (pm2 + Caddy).

## Roadmap

Self-custodial buyer wallets, Naira on/off-ramp, stablecoin pricing, a WhatsApp order
bot, a rider network, and Lightning payers through the cross-chain hub.

## Built on

The Fiber RPC client, ML-DSA-44 signing, and Merkle anchoring utilities come from the
author's earlier repository, `davieslennox0/qorbit-fiber`.
