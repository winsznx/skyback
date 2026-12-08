// Generates the project's keys into .env (gitignored). Prints public keys only.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, appendFileSync } from "node:fs";

const ROLES = [
  "PROGRAM_ID",          // skyback program id keypair
  "UPGRADE_AUTHORITY",   // program deploy + upgrade key
  "ORDER_ISSUER",
  "ATTESTOR",
  "DEMO_MERCHANT",
  "DEMO_FUNDER",
  "ROLLBACK_MERCHANT",
  "KEEPER_FEE_PAYER",
  "JUDGE_POOL",
];

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(bytes) {
  let n = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
  return out;
}

const envPath = new URL("../.env", import.meta.url);
const existing = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const lines = [];
for (const role of ROLES) {
  if (existing.includes(`${role}_SECRET=`)) continue;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const full = [...seed, ...pub];
  lines.push(`${role}_SECRET=${JSON.stringify(full)}`, `${role}_PUBKEY=${b58(pub)}`);
  console.log(`${role.padEnd(20)} ${b58(pub)}`);
}
if (lines.length) appendFileSync(envPath, `\n# generated keys (never commit)\n${lines.join("\n")}\n`, { mode: 0o600 });
