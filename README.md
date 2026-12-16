# Doorpay

Pay on delivery, without the cash. The delivery code is the payment.

Doorpay locks a buyer's payment in a Fiber hold invoice at checkout. The buyer's delivery
QR is the payment secret. When the rider scans it at the door, the vendor is paid. If the
order is rejected or the window expires, the buyer is refunded automatically.

Status: feasibility gate passing on CKB testnet (`scripts/hold-test.js`). App build in
progress. See NOTES.md.
