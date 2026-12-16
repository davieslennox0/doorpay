# Doorpay — CKBoost "Show Me the Use Case" submission

**Pitch:** Pay on delivery, without the cash. The delivery code is the payment.
**Live URL:** https://doorpay.managerx.xyz *(pending deploy)*
**Repo:** https://github.com/davieslennox0/doorpay
**Network:** CKB testnet (Pudge) only. No real money.

## 1. Summary and team

Syketex Technologies. Founder: Favour "Syke" Ezeoke.

## 2. Users, market, fit, acquisition

- **Users:** Instagram and WhatsApp vendors in Lagos who sell pay-on-delivery, their buyers,
  and the riders who carry the goods.
- **Problem:** buyers don't trust vendors, riders carry cash, and orders fail at the door.
- **Market:** Nigeria social commerce and pay-on-delivery logistics.
- **Fit:** Fiber hold invoices let the buyer's payment be locked at checkout and released
  only when the rider scans the buyer's code. No escrow contract, no per-order gas.
- **Acquisition:** vendor communities on Instagram and WhatsApp, and dispatch companies.

## 3. Live URL

https://doorpay.managerx.xyz (vendor, buyer order link, and rider scanner on one page).

## 4. Two-minute video script

1. (0:00) Problem: a Lagos vendor, a rider with cash, an order that fails at the door.
2. (0:15) Vendor creates an order on her phone and shares the link.
3. (0:30) Buyer opens the link and taps "Pay & lock". The money is locked, not paid.
4. (0:50) Buyer's delivery QR is shown on screen.
5. (1:00) Rider scans the QR at the door. "PAID ₦25,000" in about two seconds.
6. (1:15) Second order: buyer rejects the item. Funds return. Refund shown.
7. (1:40) Receipts are ML-DSA-44 signed and anchored to CKB testnet. Verify button.
8. (1:50) "Pay on delivery, without the cash. The delivery code is the payment."

## 5. Fiber technical breakdown

- Hold invoice: `new_invoice` with `payment_hash` and no preimage, `hash_algorithm: sha256`.
  The HTLC is held (`Received`) and cannot be claimed until the preimage is known.
- Delivery: `settle_invoice(H, s)` releases the funds to the vendor.
- Reject or expiry: `cancel_invoice(H)` returns the funds to the buyer.
- Verified on testnet: delivered settles in about 2 s; rejected and expired refund.
- Deviation logged in `NOTES.md`: the RPC docs state a 16-hour minimum for
  `final_expiry_delta`, but the node accepted 6 hours. The app enforces the 6-hour window
  through the expiry worker.

## 6. Roadmap and go-to-market

Self-custodial buyer wallets, Naira on/off-ramp, stablecoin pricing, WhatsApp order bot,
rider network, Lightning payers through the cross-chain hub.

## 7. What works vs. what is mocked

**Working:** hold-invoice lock, settle on delivery, reject and expiry refunds, signed
receipts, receipt verification, Merkle anchoring to testnet.

**Mocked for the demo:** hosted buyer wallets on the demo node, names-only login, a fixed
₦2,500 per CKB rate, and no Naira rails. Everything is testnet.
