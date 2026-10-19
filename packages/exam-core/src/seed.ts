// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * seed = SHA-256( domain || 0x00 || source || 0x00 || bankDigest )
 *
 *   exam/2  source = BitGraph A's nonce (commit.nonceB64, 32 bytes): the bind
 *           of the bank, enclave v11 onward. The paper of every new sitting.
 *   exam/1  source = the held slot's commitment (bitgraph-fuse/1, 32 bytes):
 *           the fused papers of 2026-09 and 2026-10, verified as they were.
 *
 * The bank digest is exam-bank/1's bankDigestB64 decoded (32 bytes). One seed, one paper.
 */
import { sha256 } from "@noble/hashes/sha256";
import type { Rng } from "@mikeargento/exam-bank";
import { HmacDrbg } from "./drbg.js";

export const EXAM_DOMAIN = "exam/1";
export const EXAM_DOMAIN_2 = "exam/2";
export type ExamDomain = typeof EXAM_DOMAIN | typeof EXAM_DOMAIN_2;

export function deriveSeed(source: Uint8Array, bankDigest: Uint8Array, domain: ExamDomain = EXAM_DOMAIN): Uint8Array {
  if (source.length !== 32) throw new TypeError(domain === EXAM_DOMAIN_2 ? "nonce must be 32 bytes" : "commitment must be 32 bytes");
  if (bankDigest.length !== 32) throw new TypeError("bankDigest must be 32 bytes");
  const label = new TextEncoder().encode(domain);
  const pre = new Uint8Array(label.length + 1 + 32 + 1 + 32);
  pre.set(label, 0);
  pre[label.length] = 0x00;
  pre.set(source, label.length + 1);
  pre[label.length + 1 + 32] = 0x00;
  pre.set(bankDigest, label.length + 2 + 32);
  return sha256(pre);
}

/**
 * The bank's Rng over the DRBG: every u32 is ONE Generate call of four bytes,
 * read big-endian. Simple to restate in any language, and the draw count is
 * visible in reseedCounter.
 */
export class DrbgRng implements Rng {
  readonly drbg: HmacDrbg;
  constructor(seed: Uint8Array) {
    this.drbg = new HmacDrbg(seed);
  }
  u32(): number {
    const b = this.drbg.generate(4);
    return ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  }
}
