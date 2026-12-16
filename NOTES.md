# Doorpay - build notes

## Phase 1 - hold-invoice feasibility gate (passed)

`scripts/hold-test.js` runs against the live testnet fnn nodes:

- **Settle path**: provider mints a hold invoice for H = sha256(s); buyer pays; invoice
  reaches `Received` (HTLC held); provider calls `settle_invoice` with s; buyer payment
  -> `Success`; invoice -> `Paid`.
- **Reject path**: same setup, provider calls `cancel_invoice` on the `Received` invoice;
  invoice -> `Cancelled`; buyer payment -> `Failed` (refunded), within seconds.

Hold invoices are supported, so locked pay-on-delivery is the headline flow (no instant
checkout fallback needed).

## Hold window

- The RPC docs (fnn v0.10.1) say `new_invoice.final_expiry_delta` has a **16-hour minimum**
  and a 14-day maximum.
- Empirically, the running node **accepted both 16h and 6h** `final_expiry_delta` values
  on hold invoices. The docs' minimum is not enforced at this version. This is a deviation
  from the docs and is recorded here rather than assumed either way.
- Target delivery window: **6 hours**. The window is enforced by the Doorpay expiry worker,
  which calls `cancel_invoice` on any `Received` invoice past its deadline. The reject
  path above proves that cancel works on held invoices, so the app-level window does not
  depend on the HTLC timeout.
- The HTLC's own `final_expiry_delta` is kept as a backstop only. Set it to the 16h
  documented minimum so the protocol timeout is never shorter than the docs allow.

## Not yet verified

- A live 6-hour expiry run (the probe only confirmed the node accepts the value).
- Anything past Phase 1: backend, frontend, demo seeding, deployment, and submission docs
  are not started.
