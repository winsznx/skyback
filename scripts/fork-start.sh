#!/usr/bin/env bash
# Starts a Surfpool fork of mainnet on :8999. Uses MAINNET_RPC_URL if set, else the public endpoint.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { set -a; . ./.env; set +a; }
if [ -n "${MAINNET_RPC_URL:-}" ]; then
  exec surfpool start --rpc-url "$MAINNET_RPC_URL" --no-tui --no-studio --no-deploy -y -p 8999 -w 9000
else
  exec surfpool start --network mainnet --no-tui --no-studio --no-deploy -y -p 8999 -w 9000
fi
