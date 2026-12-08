#!/usr/bin/env bash
# Builds programs/skyback as SBPFv3. Clusters with SIMD-500 active (devnet as of
# Agave 4.5) reject new deployments of SBPF v0-v2, so v3 is required.
# Install: cargo +1.95 install cargo-build-sbf --version 4.6.0 --locked --root ~/skyback-work/cargo-build-sbf-4.6.0
set -euo pipefail
cd "$(dirname "$0")/.."
SBF_BIN="${SBF_BIN:-$HOME/skyback-work/cargo-build-sbf-4.6.0/bin}"
(cd programs/skyback && "$SBF_BIN/cargo-build-sbf" --tools-version "${SBF_TOOLS:-v1.56}" --arch v3 --sbf-out-dir ../../target/deploy)
rm -f target/deploy/skyback-keypair.json
shasum -a 256 target/deploy/skyback.so
