// Copies the quote engine WebAssembly (built by `pnpm quote:wasm` at the repo root) into public/.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const src = resolve(import.meta.dirname, "../../../packages/core/wasm/skyback_quote.wasm");
const dst = resolve(import.meta.dirname, "../public/skyback_quote.wasm");
if (!existsSync(src)) {
  console.error("quote wasm missing: run `pnpm quote:wasm` at the repo root");
  process.exit(1);
}
mkdirSync(resolve(dst, ".."), { recursive: true });
copyFileSync(src, dst);
