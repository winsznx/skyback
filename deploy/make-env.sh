#!/usr/bin/env bash
# Writes deploy/.env (compose variables) and deploy/backend.env (server env)
# from the root .env. Both are gitignored. Prints nothing secret.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${APP_URL:=https://skyback.vercel.app}"
umask 077
cat > deploy/.env <<E
DB_OWNER_PASSWORD=${DB_OWNER_PASSWORD}
DB_APP_PASSWORD=${DB_APP_PASSWORD}
DB_WORKER_PASSWORD=${DB_WORKER_PASSWORD}
E
cat > deploy/backend.env <<E
APP_URL=${APP_URL}
SOLANA_CLUSTER=devnet
ALLOW_REAL_MONEY=false
SOLANA_RPC_URL=${SOLANA_RPC_URL:-https://api.devnet.solana.com}
DATABASE_URL=postgres://skyback_app:${DB_APP_PASSWORD}@skyback-db:5432/skyback
DATABASE_WORKER_URL=postgres://skyback_worker:${DB_WORKER_PASSWORD}@skyback-db:5432/skyback
MIGRATION_DATABASE_URL=postgres://skyback_worker:${DB_WORKER_PASSWORD}@skyback-db:5432/skyback
WEATHER_USER_AGENT=${WEATHER_USER_AGENT}
RECEIPT_TOKEN_PEPPER=${RECEIPT_TOKEN_PEPPER}
SESSION_SECRET=${SESSION_SECRET}
OPERATOR_TOKEN=${OPERATOR_TOKEN}
ORDER_ISSUER_SECRET=${ORDER_ISSUER_SECRET}
ATTESTOR_SECRET=${ATTESTOR_SECRET}
DEMO_MERCHANT_SECRET=${DEMO_MERCHANT_SECRET}
DEMO_FUNDER_SECRET=${DEMO_FUNDER_SECRET}
ROLLBACK_MERCHANT_SECRET=${ROLLBACK_MERCHANT_SECRET}
KEEPER_FEE_PAYER_SECRET=${KEEPER_FEE_PAYER_SECRET}
JUDGE_POOL_SECRET=${JUDGE_POOL_SECRET}
INTERNAL_TEST_WALLETS=${INTERNAL_TEST_WALLETS:-}
SOLANA_SCAN_RPC_URL=https://api.devnet.solana.com
E
echo "wrote deploy/.env and deploy/backend.env"
