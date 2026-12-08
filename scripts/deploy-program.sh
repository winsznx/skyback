#!/usr/bin/env bash
# Deploys or upgrades target/deploy/skyback.so to the RPC in $1 using the keys
# in .env. Keypair files exist only for the duration of the command.
set -euo pipefail
cd "$(dirname "$0")/.."
RPC="${1:?rpc url}"
set -a; . ./.env; set +a
TMP="$(mktemp -d)"; chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT
printf '%s' "$PROGRAM_ID_SECRET" > "$TMP/prog.json"
printf '%s' "$UPGRADE_AUTHORITY_SECRET" > "$TMP/upg.json"
solana -u "$RPC" program deploy target/deploy/skyback.so \
  --program-id "$TMP/prog.json" --keypair "$TMP/upg.json" --upgrade-authority "$TMP/upg.json" \
  --max-sign-attempts 100 ${DEPLOY_USE_RPC:+--use-rpc} ${DEPLOY_BUFFER:+--buffer "$DEPLOY_BUFFER"}
