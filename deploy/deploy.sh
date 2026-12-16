#!/usr/bin/env bash
# Deploys Doorpay on the VPS: API under pm2, static page to /var/www/doorpay, Caddy block added.
# Run from the repo root as root. Requires the env from qorbit-fiber/.env (PROVIDER_FIBER_RPC,
# AGENT_FIBER_RPC, PQ_SEED, ANCHOR_PRIVATE_KEY) to be exported first.
set -euo pipefail
pm2 delete dp-backend 2>/dev/null || true
pm2 start server.js --name dp-backend --cwd "$(pwd)" --update-env
mkdir -p /var/www/doorpay && cp -r public/* /var/www/doorpay/
grep -q "doorpay.managerx.xyz" /etc/caddy/Caddyfile || cat deploy/Caddyfile.doorpay >> /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy
pm2 save
