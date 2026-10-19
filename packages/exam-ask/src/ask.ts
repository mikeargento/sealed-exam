// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * Ask, then bind. Reads the paper derived from BitGraph A's nonce, asks the
 * model one question at a time, writes each raw exchange under raw/, writes
 * the answer sheet, and binds it as BitGraph B. The sheet names the paper's
 * digest and A's proof hash, so B points back at the BitGraph the questions
 * came from.
 */
import { sha256 } from "@noble/hashes/sha256";
import { canonicalize } from "@mikeargento/bitgraph-verify";
import type { BitGraphProof } from "@mikeargento/bitgraph-verify";
import { extractAnswer } from "@mikeargento/exam-bank";
import { b64, bind, checkBound, isPaper2, paths, readBytes, readJson, writeBytes, writeJson, type Bound, type LedgerProof, type Paper2, type Transport } from "@mikeargento/exam-core";
import { providerById, type ProviderId, type Reply } from "./providers.js";

export const ANSWERS_VERSION = "exam-answers/2" as const;
export const RAW_VERSION = "exam-raw/1" as const;

/** Fixed for exam-bank/1; part of every request digest. */
export const SYSTEM_PROMPT = "You are sitting a written exam. Answer each question on its own. Follow the question's answer-format instructions exactly.";

export interface AnswerSheet {
  version: typeof ANSWERS_VERSION;
  /** SHA-256 of paper/paper.json. */
  paperDigestB64: string;
  /** BitGraph A, the bind of the request whose nonce made the paper. */
  a: { proofHash: string; epochId: string; counter: string };
  model: { provider: ProviderId; id: string; reportedVersion: string | null };
  /** "carried": the raw/ files ship in the folder. "declared-not-carried": only their digests do. */
  raw: "carried" | "declared-not-carried";
  answers: Array<{ id: number; answer: string; rawDigestB64: string }>;
}

export interface RawExchange {
  version: typeof RAW_VERSION;
  id: number;
  family: string;
  provider: ProviderId;
  model: string;
  request: unknown;
  response: unknown;
  incomplete: boolean;
}

export interface AskOptions {
  root: string;
  provider: ProviderId;
  model: string;
  keepRaw: boolean;
  transport?: Transport;
  concurrency?: number;
  onEvent?: (e: AskEvent) => void;
}

export type AskEvent =
  | { kind: "asking"; total: number }
  | { kind: "answered"; id: number; done: number; total: number }
  | { kind: "sealing"; total: number }
  | { kind: "sealed"; proof: BitGraphProof; bound: Bound };

export interface AskResult {
  sheet: AnswerSheet;
  sheetBytes: Uint8Array;
  proof: BitGraphProof;
  paper: Paper2;
}

export function isAnswerSheet(x: unknown): x is AnswerSheet {
  if (x === null || typeof x !== "object") return false;
  const s = x as Record<string, unknown>;
  return s.version === ANSWERS_VERSION && typeof s.paperDigestB64 === "string" && typeof s.a === "object" && s.a !== null && typeof s.model === "object" && s.model !== null && Array.isArray(s.answers) && (s.raw === "carried" || s.raw === "declared-not-carried");
}

/** The raw file's bytes, exactly as written; its digest is what the sheet names. */
export function rawFileBytes(raw: RawExchange): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(raw, null, 2)}\n`);
}

export async function askAndSeal(o: AskOptions): Promise<AskResult> {
  const provider = providerById(o.provider);
  const paperBytes = await readBytes(paths.paper.json(o.root));
  const paper = paperBytes === null ? null : (JSON.parse(new TextDecoder().decode(paperBytes)) as unknown);
  if (!isPaper2(paper)) throw new Error(`no exam-paper/2 in ${o.root}; run \`exam paper\` first`);
  const requestBytes = await readBytes(paths.request.json(o.root));
  const aProof = await readJson<LedgerProof>(paths.request.proof(o.root));
  if (requestBytes === null || aProof === null) throw new Error(`BitGraph A (request/request.json and request/proof.json) is not in ${o.root}; run \`exam paper\` first`);
  const A = await checkBound(aProof, requestBytes);
  if (b64(A.nonce) !== paper.nonceB64) throw new Error("paper/paper.json was not derived from BitGraph A's nonce; nothing asked");
  const paperDigestB64 = b64(sha256(paperBytes!));

  const total = paper.questions.length;
  o.onEvent?.({ kind: "asking", total });
  const replies = new Array<Reply | null>(total).fill(null);
  let next = 0;
  let done = 0;
  const width = Math.max(1, Math.min(o.concurrency ?? 4, total));
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < total) {
      const i = next++;
      const q = paper.questions[i]!;
      replies[i] = await provider.ask(o.model, SYSTEM_PROMPT, q.prompt);
      o.onEvent?.({ kind: "answered", id: q.id, done: ++done, total });
    }
  }));

  const answers: AnswerSheet["answers"] = [];
  let reportedVersion: string | null = null;
  for (let i = 0; i < total; i++) {
    const q = paper.questions[i]!;
    const r = replies[i]!;
    reportedVersion ??= r.reportedVersion;
    const raw: RawExchange = { version: RAW_VERSION, id: q.id, family: q.family, provider: provider.id, model: o.model, request: r.request, response: r.response, incomplete: r.incomplete };
    const bytes = rawFileBytes(raw);
    if (o.keepRaw) await writeBytes(paths.raw.file(o.root, q.id), bytes);
    answers.push({ id: q.id, answer: extractAnswer(q.family, r.text), rawDigestB64: b64(sha256(bytes)) });
  }
  const a = { proofHash: A.proofHash, epochId: A.proof.commit.epochId ?? "", counter: A.proof.commit.counter ?? "" };
  const sheet: AnswerSheet = { version: ANSWERS_VERSION, paperDigestB64, a, model: { provider: provider.id, id: o.model, reportedVersion }, raw: o.keepRaw ? "carried" : "declared-not-carried", answers };
  const sheetBytes = canonicalize(sheet as unknown as BitGraphProof);
  await writeBytes(paths.answers.json(o.root), sheetBytes);

  o.onEvent?.({ kind: "sealing", total });
  // The sheet names its model's raw digests and A's proof hash: unique bytes, so a lost answer is read back by digest.
  const B = await bind(o.transport ?? {}, sheetBytes, { readBack: true, ceiling: true });
  await writeJson(paths.answers.proof(o.root), B.proof);
  o.onEvent?.({ kind: "sealed", proof: B.proof, bound: B });
  return { sheet, sheetBytes, proof: B.proof, paper };
}
