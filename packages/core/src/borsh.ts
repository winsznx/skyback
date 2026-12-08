import { PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";

const enc = new TextEncoder();

export const ixDiscriminator = (name: string) => sha256(enc.encode(`global:${name}`)).slice(0, 8);
export const accountDiscriminator = (name: string) => sha256(enc.encode(`account:${name}`)).slice(0, 8);

export class Writer {
  private parts: number[] = [];
  bytes(b: Uint8Array) {
    for (const x of b) this.parts.push(x);
    return this;
  }
  u8(n: number) {
    this.parts.push(n & 0xff);
    return this;
  }
  bool(b: boolean) {
    return this.u8(b ? 1 : 0);
  }
  u16(n: number) {
    return this.u8(n).u8(n >> 8);
  }
  u32(n: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    return this.bytes(b);
  }
  u64(n: bigint) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt.asUintN(64, n), true);
    return this.bytes(b);
  }
  i64(n: bigint) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, n, true);
    return this.bytes(b);
  }
  u128(n: bigint) {
    let v = BigInt.asUintN(128, n);
    for (let i = 0; i < 16; i++) {
      this.parts.push(Number(v & 0xffn));
      v >>= 8n;
    }
    return this;
  }
  pubkey(p: PublicKey) {
    return this.bytes(p.toBytes());
  }
  string(s: string) {
    const b = enc.encode(s);
    return this.u32(b.length).bytes(b);
  }
  done(): Buffer {
    return Buffer.from(this.parts);
  }
}

export class Reader {
  private o = 0;
  private dv: DataView;
  constructor(private d: Uint8Array) {
    this.dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  }
  skip(n: number) {
    this.o += n;
    return this;
  }
  u8() {
    return this.d[this.o++]!;
  }
  bool() {
    return this.u8() !== 0;
  }
  u16() {
    const v = this.dv.getUint16(this.o, true);
    this.o += 2;
    return v;
  }
  u32() {
    const v = this.dv.getUint32(this.o, true);
    this.o += 4;
    return v;
  }
  u64() {
    const v = this.dv.getBigUint64(this.o, true);
    this.o += 8;
    return v;
  }
  i64() {
    const v = this.dv.getBigInt64(this.o, true);
    this.o += 8;
    return v;
  }
  u128() {
    const lo = this.u64();
    const hi = this.u64();
    return (hi << 64n) | lo;
  }
  pubkey() {
    const p = new PublicKey(this.d.slice(this.o, this.o + 32));
    this.o += 32;
    return p;
  }
  bytes(n: number) {
    const b = this.d.slice(this.o, this.o + n);
    this.o += n;
    return b;
  }
}
