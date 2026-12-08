#!/usr/bin/env bash
# Builds the quote engine to WebAssembly for the web app and the backend.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p skyback-quote --release --target wasm32-unknown-unknown
mkdir -p packages/core/wasm
cp target/wasm32-unknown-unknown/release/skyback_quote.wasm packages/core/wasm/skyback_quote.wasm
ls -la packages/core/wasm/skyback_quote.wasm
