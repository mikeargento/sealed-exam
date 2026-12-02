// Copyright (c) Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * The two-BitGraph sitting (exam-paper/2, exam-answers/2; from 2026-10-19),
 * offline. Two binds bracket the work:
 *
 *   A   request/proof.json   binds request/request.json, which names the bank by digest. Its nonce, drawn in the
 *                            same atomic action, seeds the paper.
 *   B   answers/proof.json   binds answers/answers.json, which names the paper's digest and A's proof hash.
 *
 * No chain is read. Each bind's time is its AWS Nitro attestation's own
 * signed time. A Base ceiling (answers/base-ceiling/, an earlier design
 * carried by sittings up to 24 October 2026) is reported as present and not
 * checked unless { checkCeiling: true } asks for it; the verdict never
 * depends on it by default.
 *
 * Step 1 checks A in full with bitgraph-verify's verifyAttested (signature,
 * AWS Nitro attestation over the signed body, a published BitGraph enclave
 * image, the atomic form) against the request's bytes, and the bank it names.
 * Step 2 re-derives the paper from A's nonce. Step 3 checks B the same way,
 * its place after A in the same epoch, and what the sheet names. Step 4 grades.
 */
import { sha256 } from "@noble/hashes/sha256";
import { canonicalize, verifyAttested } from "@mikeargento/bitgraph-verify";
import type { BitGraphProof } from "@mikeargento/bitgraph-verify";
import { computeBankDigest, familyById, generatorSourceTar, isBank, type Bank } from "@mikeargento/exam-bank";
import { CLAIM_2, bitgraphName, b64, derivePaperFromNonce, formatUtc, isPaper2, isRequest, paths, proofHashOf, proofPageUrl, readBytes, readJson, type LedgerProof, type Paper2 } from "@mikeargento/exam-core";
import { ceilingOf, type CeilingReport, type Disagreed, type ExamVerdict, type Line, type PositionReport, type QuestionReport, type Verdict, type VerifyOptions } from "./verify.js";

interface Sheet2 {
  version: "exam-answers/2";
  paperDigestB64: string;
  a: { proofHash: string; epochId: string; counter: string };
  model: { provider: string; id: string; reportedVersion: string | null };
  raw: string;
  answers: Array<{ id: number; answer: string; rawDigestB64: string }>;
}

const isSheet2 = (x: unknown): x is Sheet2 => {
  if (x === null || typeof x !== "object") return false;
  const s = x as Record<string, unknown>;
  const a = s.a as Record<string, unknown> | null | undefined;
  return s.version === "exam-answers/2" && typeof s.paperDigestB64 === "string" && typeof a === "object" && a !== null && typeof a.proofHash === "string"
    && typeof s.model === "object" && s.model !== null && Array.isArray(s.answers);
};

/** ceilingStep words a unit as "the paper's"; a BitGraph named by its letter reads "A's", "B's". */
const named = (l: Line): Line => ({ ...l, detail: l.detail.replace(/\bthe ([AB])('s)?\b/g, "$1$2") });

const bytesEq = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const parse = (b: Uint8Array): unknown => { try { return JSON.parse(new TextDecoder().decode(b)) as unknown; } catch { return null; } };

/**
 * One bind, in full: verifyAttested over the bytes it names, and the atomic
 * form. A proof that is not atomic had its nonce handed out before the bind,
 * so the nonce seeds nothing and orders nothing: a FAIL, not a gap.
 */
async function bindStep(step: 1 | 3, proof: LedgerProof, bytes: Uint8Array, what: string, file: string): Promise<{ lines: Line[]; ok: boolean; attestedAtMs: number | null }> {
  const lines: Line[] = [];
  if (proof.commit?.atomic !== true) {
    lines.push({ step, name: `${what} bind`, state: "FAIL", detail: `the ${what} proof is not a bind (commit.atomic): its nonce and its payload were not one action` });
    return { lines, ok: false, attestedAtMs: null };
  }
  if (typeof proof.environment?.attestation?.reportB64 !== "string") {
    lines.push({ step, name: `${what} attestation`, state: "NO-EVIDENCE", detail: `the ${what} proof carries no attestation document` });
    return { lines, ok: false, attestedAtMs: null };
  }
  let r: Awaited<ReturnType<typeof verifyAttested>>;
  try {
    r = await verifyAttested({ proof, bytes });
  } catch (err) {
    lines.push({ step, name: `${what} proof`, state: "FAIL", detail: `bitgraph-verify verifyAttested threw: ${err instanceof Error ? err.message : String(err)}` });
    return { lines, ok: false, attestedAtMs: null };
  }
  if (!r.valid) {
    lines.push({ step, name: `${what} proof`, state: "FAIL", detail: `bitgraph-verify verifyAttested: ${r.reason ?? "invalid"}` });
    return { lines, ok: false, attestedAtMs: null };
  }
  lines.push({ step, name: `${what} proof`, state: "PASS", detail: `${file} hashes to the bound digest; the nonce at count ${proof.commit.slotCounter} and the digest at ${proof.commit.counter} are one atomic action; signature and nonce record verify (bitgraph-verify verifyAttested)` });
  lines.push({ step, name: `${what} attestation`, state: "PASS", detail: `AWS Nitro attestation chains to the AWS root at its own instant; user_data is this proof's signed body; PCR0 is the published BitGraph enclave ${r.image?.version ?? "?"} (since ${r.image?.since ?? "?"})` });
  return { lines, ok: true, attestedAtMs: r.attestedAtMs };
}

function positionOf(proof: LedgerProof, recordedAtMs: number | null, ceiling: { ceiling: CeilingReport | null; carried: boolean }): PositionReport {
  const counter = proof.commit.counter ?? "";
  return {
    bitgraph: bitgraphName(counter), proofUrl: proofPageUrl(proof),
    epochId: proof.commit.epochId ?? "", counter, slotCounter: proof.commit.slotCounter ?? null, chainId: (proof.commit as { chainId?: string }).chainId ?? null,
    floor: null, recordedAtMs, ceiling: ceiling.ceiling, ceilingCarried: ceiling.carried,
  };
}

export async function verifyBoundExam(root: string, opts: VerifyOptions = {}): Promise<ExamVerdict> {
  const lines: Line[] = [];
  const notes: string[] = [];
  const missing: string[] = [];
  let disagreed: Disagreed | null = null;
  let reason: string | null = null;
  let undetermined: string | null = null;
  const fail = (d: Disagreed, sentence: string) => { if (disagreed === null) { disagreed = d; reason = sentence; } };

  // ── the folder ──────────────────────────────────────────────────────────
  const bankBytes = await readBytes(paths.bank.json(root));
  const bank = bankBytes === null ? null : parse(bankBytes);
  const tar = await readBytes(paths.bank.tar(root));
  const requestBytes = await readBytes(paths.request.json(root));
  const aProof = await readJson<LedgerProof>(paths.request.proof(root));
  const paperBytes = await readBytes(paths.paper.json(root));
  const sheetBytes = await readBytes(paths.answers.json(root));
  const bProof = await readJson<LedgerProof>(paths.answers.proof(root));
  if (bank === null || !isBank(bank)) missing.push("bank/bank.json");
  if (tar === null) missing.push("bank/generator.tar");
  if (requestBytes === null) missing.push("request/request.json");
  if (aProof === null) missing.push("request/proof.json (BitGraph A)");
  if (paperBytes === null) missing.push("paper/paper.json");
  if (sheetBytes === null) missing.push("answers/answers.json");
  if (bProof === null) missing.push("answers/proof.json (BitGraph B)");
  if ((await readBytes(`${root}/grade.json`)) !== null) notes.push("A grade.json was found in the folder and was not read; the score below was recomputed by running the checkers.");

  const empty = (verdict: Verdict, r: string): ExamVerdict => ({
    version: "exam-verdict/1", form: "two-bitgraph", verdict, exitCode: verdict === "ACCEPT" ? 0 : verdict === "REJECT" ? 1 : 2, reason: r, disagreed, missing, score: null, families: [], questions: [],
    paper: null, answers: null, model: null, lines, notes, claim: { sentence: null, began: null, proves: CLAIM_2.proves, doesNotProve: CLAIM_2.doesNotProve, footer: CLAIM_2.footer },
  });
  if (missing.length > 0) return empty("NO-EVIDENCE", `Missing from the folder: ${missing.join(", ")}. Nothing here is a finding against the run; the files are simply not in hand.`);
  const theBank = bank as Bank;
  const A = aProof!, B = bProof!;

  // ── step 1: BitGraph A, the bind of the request ─────────────────────────
  const a = await bindStep(1, A, requestBytes!, "A's", "request/request.json");
  lines.push(...a.lines);
  if (!a.ok && a.lines.some((l) => l.state === "FAIL")) fail("bank", `BitGraph A does not verify as the bind of request/request.json: ${a.lines.find((l) => l.state === "FAIL")!.detail}.`);
  const request = parse(requestBytes!);
  if (!isRequest(request)) { lines.push({ step: 1, name: "request", state: "FAIL", detail: "request/request.json is not an exam-request/1 document" }); fail("bank", "The request BitGraph A bound is not an exam-request/1 document."); }
  else if (request.bankDigestB64 !== theBank.bankDigestB64) { lines.push({ step: 1, name: "request names the bank", state: "FAIL", detail: "the request A bound names another bank than bank/bank.json" }); fail("bank", "BitGraph A's request names another bank than the one in this folder."); }
  else lines.push({ step: 1, name: "request names the bank", state: "PASS", detail: `the request A bound names bank ${theBank.bankDigestB64.slice(0, 12)}…, so the bank was fixed before A's nonce existed` });
  const tarDigest = b64(sha256(tar!));
  const bankOk = computeBankDigest(theBank) === theBank.bankDigestB64 && tarDigest === theBank.generatorTarDigestB64;
  if (bankOk) lines.push({ step: 1, name: "bank digest", state: "PASS", detail: `bank/bank.json recomputes to ${theBank.bankDigestB64.slice(0, 12)}… from its content and bank/generator.tar` });
  else { lines.push({ step: 1, name: "bank digest", state: "FAIL", detail: "bank/bank.json's digest does not recompute from its content and bank/generator.tar" }); fail("bank", "The bank in the folder does not recompute to the digest it claims."); }
  // A never carried a ceiling; a file, if one is put there, is treated as B's is.
  const aCeiling = await ceilingOf(1, A, paths.request.ceiling(root), "A", opts);
  lines.push(...aCeiling.lines.map(named));

  // ── step 2: the paper, re-derived from A's nonce ────────────────────────
  const paperParsed = parse(paperBytes!);
  const paper: Paper2 | null = isPaper2(paperParsed) ? paperParsed : null;
  if (paper === null) {
    lines.push({ step: 2, name: "paper shape", state: "FAIL", detail: "paper/paper.json is not an exam-paper/2 document" });
    fail("paper", "paper/paper.json is not an exam-paper/2 document.");
  }
  const ownTarDigest = b64(sha256(await generatorSourceTar()));
  let derived: ReturnType<typeof derivePaperFromNonce> | null = null;
  const nonce = new Uint8Array(Buffer.from(A.commit?.nonceB64 ?? "", "base64"));
  if (ownTarDigest !== tarDigest) {
    lines.push({ step: 2, name: "bank known", state: "UNDETERMINED", detail: `this verifier's generator source (${ownTarDigest.slice(0, 12)}…) is not the folder's (${tarDigest.slice(0, 12)}…); it cannot re-derive that bank's paper` });
    undetermined ??= "The bank in the folder is not the bank this verifier was built from, so the paper cannot be re-derived here. Not a finding against the run.";
  } else if (nonce.length !== 32) {
    lines.push({ step: 2, name: "paper re-derived", state: "FAIL", detail: "A's nonce is not 32 bytes" });
    fail("paper", "BitGraph A carries no 32-byte nonce to derive the paper from.");
  } else {
    lines.push({ step: 2, name: "bank known", state: "PASS", detail: "the folder's generator archive is byte for byte this verifier's own" });
    try { derived = derivePaperFromNonce(nonce, theBank); } catch (err) { lines.push({ step: 2, name: "paper re-derived", state: "FAIL", detail: `derivation threw: ${err instanceof Error ? err.message : String(err)}` }); }
    if (derived !== null && paper !== null) {
      if (bytesEq(derived.bytes, paperBytes!)) lines.push({ step: 2, name: "paper re-derived", state: "PASS", detail: `re-instantiating all ${derived.paper.k} questions from A's nonce and the bank digest (exam/2) reproduces paper/paper.json byte for byte` });
      else {
        const canon = (q: unknown) => Buffer.from(canonicalize(q as unknown as BitGraphProof)).toString("base64");
        const first = derived.paper.questions.findIndex((q, i) => canon(q) !== canon(paper.questions[i]));
        const which = paper.nonceB64 !== derived.paper.nonceB64 ? "it names another nonce than A's" : first >= 0 ? `question ${first + 1} differs` : "its bytes differ";
        lines.push({ step: 2, name: "paper re-derived", state: "FAIL", detail: `the paper A's nonce produces is not paper/paper.json: ${which}` });
        fail("paper", `paper/paper.json is not the paper BitGraph A's nonce produces: ${which}.`);
      }
    }
  }

  // ── step 3: BitGraph B, the bind of the answer sheet ────────────────────
  const parsedSheet = parse(sheetBytes!);
  const sheet: Sheet2 | null = isSheet2(parsedSheet) ? parsedSheet : null;
  if (sheet === null) {
    lines.push({ step: 3, name: "answers shape", state: "FAIL", detail: "answers/answers.json is not an exam-answers/2 document" });
    fail("answers", "The answer sheet is not an exam-answers/2 document.");
  }
  const sameEpoch = A.commit.epochId === B.commit.epochId && (A.commit as { chainId?: string }).chainId === (B.commit as { chainId?: string }).chainId;
  if (!sameEpoch) {
    lines.push({ step: 3, name: "order", state: "UNDETERMINED", detail: "A and B sit in different epochs or chains; counts do not compare across them" });
    undetermined ??= "BitGraph A and BitGraph B were bound in different epochs, and counts do not compare across epochs; their order is undetermined here.";
  } else {
    // B's own nonce must come after A's payload: B began after A was bound.
    let after = false;
    try { after = BigInt(B.commit.slotCounter ?? B.commit.counter ?? "0") > BigInt(A.commit.counter ?? "0"); } catch { after = false; }
    if (after) lines.push({ step: 3, name: "order", state: "PASS", detail: `B's nonce at count ${B.commit.slotCounter} comes after A's bind at ${A.commit.counter}, same epoch, same chain` });
    else { lines.push({ step: 3, name: "order", state: "FAIL", detail: `B (count ${B.commit.slotCounter ?? B.commit.counter}) does not come after A (count ${A.commit.counter})` }); fail("order", `BitGraph B, the answers, sits at count ${B.commit.counter}, which is not after BitGraph A at ${A.commit.counter}.`); }
  }
  const b = await bindStep(3, B, sheetBytes!, "B's", "answers/answers.json");
  lines.push(...b.lines);
  if (!b.ok && b.lines.some((l) => l.state === "FAIL")) fail("answers", `BitGraph B does not verify as the bind of answers/answers.json: ${b.lines.find((l) => l.state === "FAIL")!.detail}.`);
  const bCeiling = await ceilingOf(3, B, paths.answers.ceiling(root), "B", opts);
  lines.push(...bCeiling.lines.map(named));
  if (sheet !== null) {
    const paperDigest = b64(sha256(paperBytes!));
    if (sheet.paperDigestB64 === paperDigest) lines.push({ step: 3, name: "answers name the paper", state: "PASS", detail: "paperDigestB64 is SHA-256 of paper/paper.json" });
    else { lines.push({ step: 3, name: "answers name the paper", state: "FAIL", detail: "paperDigestB64 is not SHA-256 of paper/paper.json" }); fail("answers", "The answer sheet names a different paper than the one in this folder."); }
    const aHash = proofHashOf(A);
    if (sheet.a.proofHash === aHash) lines.push({ step: 3, name: "answers name A", state: "PASS", detail: `a.proofHash is A's proof hash (${aHash.slice(0, 12)}…)` });
    else { lines.push({ step: 3, name: "answers name A", state: "FAIL", detail: "a.proofHash is not the proof hash of request/proof.json" }); fail("answers", "The answer sheet names another BitGraph A than the one in this folder."); }
    if ((A as { proofHash?: string }).proofHash !== undefined && (A as { proofHash?: string }).proofHash !== aHash) lines.push({ step: 1, name: "A's proof hash", state: "FAIL", detail: "request/proof.json carries a proofHash that is not its own" });
    let checked = 0, absent = 0, refused = 0;
    for (const ans of sheet.answers) {
      const raw = await readBytes(paths.raw.file(root, ans.id));
      if (raw === null) { absent++; continue; }
      checked++;
      if ((parse(raw) as { incomplete?: unknown } | null)?.incomplete === true) refused++;
      if (b64(sha256(raw)) !== ans.rawDigestB64) { lines.push({ step: 3, name: `raw q${ans.id}`, state: "FAIL", detail: `raw/q${String(ans.id).padStart(2, "0")}.json does not hash to the digest the sheet names` }); fail("answers", `The raw reply for question ${ans.id} is not the one the answer sheet names.`); }
    }
    if (checked > 0) lines.push({ step: 3, name: "raw replies", state: "PASS", detail: `${checked} raw repl${checked === 1 ? "y" : "ies"} hash to the digests the sheet names` });
    if (absent > 0) lines.push({ step: 3, name: "raw replies", state: "NO-EVIDENCE", detail: sheet.raw === "carried" ? `${absent} raw replies the sheet says are carried are not in the folder; their digests stand as declared` : `${absent} raw replies are declared, not carried` });
    if (refused > 0 && derived !== null) notes.push(`${refused} of the ${derived.paper.k} replies came back refused or truncated by the provider (recorded in raw/ as incomplete) and count as wrong.`);
  }

  // ── step 4: grade ───────────────────────────────────────────────────────
  const questions: QuestionReport[] = [];
  const families: ExamVerdict["families"] = [];
  let score: ExamVerdict["score"] = null;
  if (derived !== null && sheet !== null) {
    const byId = new Map(sheet.answers.map((x) => [x.id, x.answer]));
    let correct = 0;
    const perFamily = new Map<string, { correct: number; total: number }>();
    for (let i = 0; i < derived.paper.questions.length; i++) {
      const q = derived.paper.questions[i]!;
      const canonical = derived.canonical[i]!;
      const family = familyById(q.family)!;
      const answer = byId.get(q.id) ?? null;
      const ok = answer === null ? false : await family.check(answer, canonical);
      if (ok) correct++;
      const f = perFamily.get(q.family) ?? { correct: 0, total: 0 };
      f.total++; if (ok) f.correct++;
      perFamily.set(q.family, f);
      questions.push({ id: q.id, family: q.family, prompt: q.prompt, answer, canonical: family.display(canonical), correct: ok });
    }
    for (const bf of theBank.families) { const f = perFamily.get(bf.id) ?? { correct: 0, total: 0 }; families.push({ id: bf.id, title: bf.title, correct: f.correct, total: f.total }); }
    score = { correct, k: derived.paper.k };
    lines.push({ step: 4, name: "grade", state: "PASS", detail: `${correct}/${derived.paper.k} by re-running each family's checker on the canonical answers re-derived from A's nonce` });
  }

  // ── the verdict ─────────────────────────────────────────────────────────
  const firstFail = lines.find((l) => l.state === "FAIL");
  if (disagreed === null && firstFail !== undefined) fail(firstFail.step === 3 ? "answers" : firstFail.step === 2 ? "paper" : "bank", `${firstFail.detail.charAt(0).toUpperCase()}${firstFail.detail.slice(1)}.`);
  const missingAttestation = lines.find((l) => l.state === "NO-EVIDENCE" && / attestation$/.test(l.name));
  if (undetermined === null && missingAttestation !== undefined) undetermined = `${missingAttestation.detail.charAt(0).toUpperCase()}${missingAttestation.detail.slice(1)}, so nothing ties its signature to the measured enclave.`;
  const verdict: Verdict = disagreed !== null ? "REJECT" : undetermined !== null ? "NO-EVIDENCE" : "ACCEPT";
  const aCounter = A.commit.counter ?? "?";
  return {
    version: "exam-verdict/1",
    form: "two-bitgraph",
    verdict,
    exitCode: verdict === "ACCEPT" ? 0 : verdict === "REJECT" ? 1 : 2,
    reason: verdict === "REJECT" ? reason : verdict === "NO-EVIDENCE" ? undetermined : null,
    disagreed: verdict === "REJECT" ? disagreed : null,
    missing,
    score,
    families,
    questions,
    paper: positionOf(A, a.attestedAtMs, aCeiling),
    answers: positionOf(B, b.attestedAtMs, bCeiling),
    model: sheet?.model ?? null,
    lines,
    notes,
    claim: {
      sentence: CLAIM_2.sentence(aCounter),
      began: a.attestedAtMs !== null ? CLAIM_2.bound(aCounter, formatUtc(Math.floor(a.attestedAtMs / 1000))) : null,
      proves: CLAIM_2.proves, doesNotProve: CLAIM_2.doesNotProve, footer: CLAIM_2.footer,
    },
  };
}
