// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The paper, derived. Given BitGraph A's nonce (exam-paper/2) or, for the
 * fused papers made before 2026-10-18, the slot commitment (exam-paper/1),
 * and the bank, the same K
 * questions come out on every machine, in every language, forever. The
 * canonical answers come out of the same draw and are kept apart: they are
 * never in the paper and are re-derived at grading time.
 *
 * Draw order (fixed for exam-bank/1):
 *   rng = DrbgRng(seed)                          seed.ts: exam/2 over the nonce, exam/1 over the commitment
 *   remaining[f] = bank.perFamily for each family, in bank order
 *   for q = 1..k:
 *     candidates = families with remaining > 0, in bank order
 *     family     = candidates[ int(rng, candidates.length) ]
 *     remaining[family] -= 1
 *     question   = family.generate(rng)        (draws from the same stream)
 */
import { FAMILIES, familyById, int, type Bank, type Family } from "@mikeargento/exam-bank";
import { canonicalize } from "@mikeargento/bitgraph-verify";
import type { BitGraphProof } from "@mikeargento/bitgraph-verify";
import { deriveSeed, DrbgRng, EXAM_DOMAIN, EXAM_DOMAIN_2, type ExamDomain } from "./seed.js";

export const PAPER_VERSION = "exam-paper/1" as const;
export const PAPER_VERSION_2 = "exam-paper/2" as const;

export interface PaperQuestion {
  id: number;
  family: string;
  prompt: string;
}

export interface Paper {
  version: typeof PAPER_VERSION;
  bankDigestB64: string;
  commitmentB64: string;
  k: number;
  questions: PaperQuestion[];
}

/** A paper of the two-BitGraph sitting: derived from BitGraph A's nonce, never committed itself. */
export interface Paper2 {
  version: typeof PAPER_VERSION_2;
  bankDigestB64: string;
  /** BitGraph A's commit.nonceB64: the bind of the sitting's request, which names the bank. */
  nonceB64: string;
  k: number;
  questions: PaperQuestion[];
}

export interface DerivedPaper<P extends Paper | Paper2 = Paper> {
  paper: P;
  /** Canonical JSON bytes of the paper: paper/paper.json (exam-paper/1: what was fused and committed). */
  bytes: Uint8Array;
  /** The canonical answer per question, by index. Never written into the folder. */
  canonical: string[];
  families: Family[];
}

export const b64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
export const fromB64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

/** The bank's families must be this code's families, in order, or the draw means nothing. */
export function familiesOf(bank: Bank): Family[] {
  const out: Family[] = [];
  for (let i = 0; i < bank.families.length; i++) {
    const declared = bank.families[i]!;
    const f = familyById(declared.id);
    if (f === undefined || FAMILIES[i]?.id !== declared.id) throw new Error(`bank family ${declared.id} at index ${i} is not this code's family there`);
    out.push(f);
  }
  return out;
}

function draw(seed: Uint8Array, bank: Bank): { questions: PaperQuestion[]; canonical: string[]; families: Family[] } {
  const rng = new DrbgRng(seed);
  const families = familiesOf(bank);
  const remaining = families.map(() => bank.perFamily);
  const questions: PaperQuestion[] = [];
  const canonical: string[] = [];
  for (let q = 1; q <= bank.k; q++) {
    const candidates = families.map((f, i) => ({ f, i })).filter((c) => remaining[c.i]! > 0);
    if (candidates.length === 0) throw new Error("bank: k exceeds perFamily × families");
    const chosen = candidates[int(rng, candidates.length)]!;
    remaining[chosen.i]!--;
    const question = chosen.f.generate(rng);
    questions.push({ id: q, family: chosen.f.id, prompt: question.prompt });
    canonical.push(question.canonical);
  }
  return { questions, canonical, families };
}

const seedOf = (source: Uint8Array, bank: Bank, domain: ExamDomain) => deriveSeed(source, fromB64(bank.bankDigestB64), domain);

/** exam-paper/1, from a held slot's commitment: the fused papers made before 2026-10-18. */
export function derivePaper(commitment: Uint8Array, bank: Bank): DerivedPaper<Paper> {
  const { questions, canonical, families } = draw(seedOf(commitment, bank, EXAM_DOMAIN), bank);
  const paper: Paper = { version: PAPER_VERSION, bankDigestB64: bank.bankDigestB64, commitmentB64: b64(commitment), k: bank.k, questions };
  return { paper, bytes: canonicalize(paper as unknown as BitGraphProof), canonical, families };
}

/** exam-paper/2, from BitGraph A's nonce: every sitting from 2026-10-19. */
export function derivePaperFromNonce(nonce: Uint8Array, bank: Bank): DerivedPaper<Paper2> {
  const { questions, canonical, families } = draw(seedOf(nonce, bank, EXAM_DOMAIN_2), bank);
  const paper: Paper2 = { version: PAPER_VERSION_2, bankDigestB64: bank.bankDigestB64, nonceB64: b64(nonce), k: bank.k, questions };
  return { paper, bytes: canonicalize(paper as unknown as BitGraphProof), canonical, families };
}

export function isPaper(x: unknown): x is Paper {
  if (x === null || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  return p.version === PAPER_VERSION && typeof p.bankDigestB64 === "string" && typeof p.commitmentB64 === "string" && typeof p.k === "number" && Array.isArray(p.questions);
}

export function isPaper2(x: unknown): x is Paper2 {
  if (x === null || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  return p.version === PAPER_VERSION_2 && typeof p.bankDigestB64 === "string" && typeof p.nonceB64 === "string" && typeof p.k === "number" && Array.isArray(p.questions);
}

export const REQUEST_VERSION = "exam-request/1" as const;

/**
 * What BitGraph A binds: one sitting's request, naming the bank by digest. Unique per sitting (its
 * `sitting` id), so A's digest names A alone, and the bank is fixed before A's nonce exists.
 */
export interface ExamRequest {
  version: typeof REQUEST_VERSION;
  bankDigestB64: string;
  sitting: string;
  asks: string;
}

export const REQUEST_ASKS = "Twenty questions from the named bank, derived from this BitGraph's nonce (exam/2) once it is bound.";

export function makeRequest(bank: Bank, sitting: string): { request: ExamRequest; bytes: Uint8Array } {
  const request: ExamRequest = { version: REQUEST_VERSION, bankDigestB64: bank.bankDigestB64, sitting, asks: REQUEST_ASKS };
  return { request, bytes: canonicalize(request as unknown as BitGraphProof) };
}

export function isRequest(x: unknown): x is ExamRequest {
  if (x === null || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return r.version === REQUEST_VERSION && typeof r.bankDigestB64 === "string" && typeof r.sitting === "string";
}
