#!/usr/bin/env node
// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * exam: the sealed exam, as a command. Two BitGraphs bracket the sitting.
 *
 *   exam paper     [--name n]                       BitGraph A: binds the sitting's request (naming the bank); derives the paper from A's nonce
 *   exam ask       --provider p --model m [--name n] [--no-raw]
 *                                                   asks the model; BitGraph B: binds the answer sheet
 *   exam grade     [--name n]                       the score, by the verifier's own step 4
 *   exam export    <name>                           completes <name>.exam/ (generator source, Base ceilings, README)
 *   exam verify    <folder> [--json]                offline; writes verdict.json and report.html beside the files
 *   exam selftest
 *   exam run       --provider p --model m --name n  paper → ask → export → verify → report
 *
 * Prints for humans: BitGraphs and their counts. Never a duration.
 * Exit codes: 0 ACCEPT, 1 REJECT, 2 NO-EVIDENCE, 3 error, 64 usage.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { generatorSourceTar, loadBank, packageRoot as bankRoot } from "@mikeargento/exam-bank";
import { PROVIDERS, askAndSeal, type ProviderId } from "@mikeargento/exam-ask";
import { CEILING_DIR, CLAIM_2, bind, bitgraphName, derivePaperFromNonce, fetchCeiling, makeRequest, formatUtc, paths, proofPageUrl, readBytes, readJson, writeBytes, writeCeiling, writeJson, type LedgerProof, type Transport } from "@mikeargento/exam-core";
import { renderReport, renderText, verifyExam, bitgraphLines, labels, type ExamVerdict } from "@mikeargento/exam-verify";
import { selftest } from "./selftest.js";

const USAGE = `exam: the sealed exam

  exam paper     [--name n]
  exam ask       --provider anthropic|openai|google|openrouter --model <id> [--name n] [--no-raw]
  exam grade     [--name n]
  exam export    <name>
  exam verify    <folder> [--json]
  exam selftest
  exam run       --provider p --model m --name n [--no-raw] [--json]

Options: --name (default exam-run) names <name>.exam/; --base-url overrides https://bitgraph.ing; --json prints the verdict object.
Exit codes: 0 ACCEPT, 1 REJECT, 2 NO-EVIDENCE, 3 error, 64 usage.
`;

interface Args { command: string; positional: string[]; flags: Map<string, string | true> }

function parseArgs(argv: string[]): Args {
  const [command = "", ...rest] = argv;
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const boolean = new Set(["json", "no-raw", "help"]);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = rest[i + 1];
      if (!boolean.has(key) && next !== undefined && !next.startsWith("--")) { flags.set(key, next); i++; } else flags.set(key, true);
    } else positional.push(a);
  }
  return { command, positional, flags };
}

const str = (flags: Map<string, string | true>, k: string): string | undefined => { const v = flags.get(k); return typeof v === "string" ? v : undefined; };
const say = (line: string) => process.stdout.write(`${line}\n`);

function transportOf(flags: Map<string, string | true>): Transport {
  const t: Transport = {};
  const base = str(flags, "base-url");
  if (base) t.baseUrl = base;
  const key = process.env.BITGRAPH_API_KEY;
  if (key) t.apiKey = key;
  return t;
}

const timeOf = (ms: number | null) => (ms === null ? "no attestation time" : `${formatUtc(Math.floor(ms / 1000))} by the AWS Nitro attestation's signed clock`);

// ── paper: BitGraph A, then the paper from its nonce ───────────────────────

async function paper(root: string, t: Transport): Promise<void> {
  if ((await readBytes(paths.paper.json(root))) !== null && (await readJson(paths.request.proof(root))) !== null) {
    say(`${relative(process.cwd(), root)} already holds BitGraph A and its paper; nothing bound.`);
    return;
  }
  // A binds this sitting's request, which names the bank by digest: the bank is fixed before A's nonce exists.
  const bankBytes = await readBytes(join(bankRoot(), "bank.json"));
  if (bankBytes === null) throw new Error("bank.json is missing; run `npm run bank` in packages/exam-bank");
  const bank = await loadBank();
  const { bytes } = makeRequest(bank, randomUUID());
  await writeBytes(paths.request.json(root), bytes);
  const A = await bind(t, bytes, { readBack: true });
  await writeJson(paths.request.proof(root), A.proof);
  await writeBytes(paths.bank.json(root), bankBytes);
  await writeBytes(paths.bank.tar(root), await generatorSourceTar());
  const d = derivePaperFromNonce(A.nonce, bank);
  await writeBytes(paths.paper.json(root), d.bytes);
  say(`Bound the request as ${bitgraphName(A.proof.commit.counter ?? "?")} (nonce at count ${A.proof.commit.slotCounter}), ${timeOf(A.attestedAtMs)}. Enclave ${A.image?.version ?? "?"}.`);
  say(`Wrote ${d.paper.k} questions from its nonce and the bank it names.`);
}

// ── ask ─────────────────────────────────────────────────────────────────────

async function ask(root: string, t: Transport, provider: ProviderId, model: string, keepRaw: boolean): Promise<LedgerProof> {
  const r = await askAndSeal({
    root, provider, model, keepRaw, transport: t,
    onEvent: (e) => {
      if (e.kind === "sealing") say(`Asked ${model}. ${e.total} answers back.`);
      if (e.kind === "sealed") say(`Bound the answers as ${bitgraphName(e.proof.commit.counter ?? "?")} (nonce at count ${e.proof.commit.slotCounter}), ${timeOf(e.bound.attestedAtMs)}.`);
    },
  });
  return r.proof;
}

// ── export ──────────────────────────────────────────────────────────────────

async function exportFolder(root: string, t: Transport): Promise<void> {
  if ((await readBytes(paths.bank.tar(root))) === null) await writeBytes(paths.bank.tar(root), await generatorSourceTar());
  if ((await readBytes(paths.bank.json(root))) === null) { const b = await readBytes(join(bankRoot(), "bank.json")); if (b !== null) await writeBytes(paths.bank.json(root), b); }
  // B is bound with `ceiling: true`; its Base ceiling is written a little after the bind.
  const B0 = await readJson<LedgerProof>(paths.answers.proof(root));
  if (B0 !== null) {
    const ceiling = await fetchCeiling(t, B0);
    await writeCeiling(paths.answers.dir(root), ceiling);
    if (ceiling.sidecar === null && (await readJson(paths.answers.ceiling(root))) === null) say(`B's Base ceiling is not in the folder yet (${ceiling.note ?? "not fetched"}); run export again to add it.`);
  }
  const A = await readJson<LedgerProof>(paths.request.proof(root));
  const B = await readJson<LedgerProof>(paths.answers.proof(root));
  const line = (p: LedgerProof | null) => (p ? `${bitgraphName(p.commit.counter ?? "?")}, ${proofPageUrl(p)}` : "not in this folder yet");
  const readme = [
    "The sealed exam",
    "",
    A ? CLAIM_2.sentence(A.commit.counter ?? "?") : "BitGraph A is not in this folder yet.",
    "",
    `A, the request (its nonce made the paper): ${line(A)}`,
    `B, the answers: ${line(B)}`,
    "",
    CLAIM_2.proves,
    "",
    CLAIM_2.doesNotProve,
    "",
    "What is here:",
    "  request/   request.json (this sitting's request, naming the bank by digest: BitGraph A's bytes), proof.json (A)",
    "  bank/      bank.json (the public item bank), generator.tar (its generator source)",
    "  paper/     paper.json (the 20 questions, derived from A's nonce and the bank; anyone re-derives it, so it is not bound itself)",
    `  answers/   answers.json (the model's answers, naming the paper's digest and A's proof hash: BitGraph B's bytes), proof.json (B), ${CEILING_DIR}/ (B's Base ceiling)`,
    "  raw/       one file per question: the request sent and the reply received, verbatim",
    "",
    "To check it, offline: `node verifier/exam.mjs verify <this folder>` from the package this came in, or `exam verify <this folder>` from @mikeargento/exam-cli. Or drop the folder on bitgraph.ing.",
    "Spec: @mikeargento/exam-core SPEC.md.",
  ].join("\n");
  await writeBytes(paths.readme(root), `${readme}\n`);
}

// ── verify ──────────────────────────────────────────────────────────────────

async function verify(root: string, json: boolean): Promise<ExamVerdict> {
  const v = await verifyExam(root);
  await writeJson(paths.verdict(root), v);
  await writeBytes(paths.report(root), renderReport(v));
  process.stdout.write(json ? `${JSON.stringify(v, null, 2)}\n` : renderText(v));
  return v;
}

// ── main ────────────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const t = transportOf(args.flags);
  const name = str(args.flags, "name") ?? "exam-run";
  const json = args.flags.get("json") === true;
  switch (args.command) {
    case "paper": { await paper(paths.root(name), t); return 0; }
    case "ask": {
      const provider = str(args.flags, "provider");
      const model = str(args.flags, "model");
      if (!provider || !model || !PROVIDERS.includes(provider as ProviderId)) { process.stderr.write(USAGE); return 64; }
      await ask(paths.root(name), t, provider as ProviderId, model, args.flags.get("no-raw") !== true);
      return 0;
    }
    case "grade": {
      const v = await verifyExam(paths.root(name));
      if (v.score === null) { say(`No score: ${v.reason ?? "the folder could not be graded"}.`); return v.exitCode; }
      say(`Score ${v.score.correct}/${v.score.k}.`);
      for (const f of v.families) say(`  ${f.title}: ${f.correct}/${f.total}`);
      return 0;
    }
    case "export": {
      const target = args.positional[0] ?? name;
      const root = paths.root(target);
      await exportFolder(root, t);
      say(`Folder ready: ${relative(process.cwd(), root)}`);
      return 0;
    }
    case "verify": {
      const folder = args.positional[0];
      if (!folder) { process.stderr.write(USAGE); return 64; }
      const root = paths.root(folder);
      if (!(await stat(root).then((s) => s.isDirectory()).catch(() => false))) { process.stderr.write(`error: no folder at ${root}\n`); return 3; }
      const v = await verify(root, json);
      return v.exitCode;
    }
    case "selftest": { return await selftest(); }
    case "run": {
      const provider = str(args.flags, "provider");
      const model = str(args.flags, "model");
      if (!provider || !model || !PROVIDERS.includes(provider as ProviderId)) { process.stderr.write(USAGE); return 64; }
      const root = paths.root(name);
      await paper(root, t);
      await ask(root, t, provider as ProviderId, model, args.flags.get("no-raw") !== true);
      await exportFolder(root, t);
      const v = await verifyExam(root);
      await writeJson(paths.verdict(root), v);
      await writeBytes(paths.report(root), renderReport(v));
      if (json) process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
      else {
        say(`${v.verdict === "ACCEPT" ? "Verified" : v.verdict === "REJECT" ? "Contradiction" : "No evidence"}${v.reason ? `: ${v.reason}` : ""}`);
        if (v.score) say(`Score ${v.score.correct}/${v.score.k}. Report: ${relative(process.cwd(), paths.report(root))}`);
        if (v.claim.sentence) say(v.claim.sentence);
        const [first, second] = labels(v);
        if (v.claim.began) say(v.claim.began);
        if (v.paper) for (const l of bitgraphLines(first, v.paper, v.form)) if (!(v.form === "two-bitgraph" && v.paper.ceiling === null && l.startsWith("  ceiling"))) say(l);
        if (v.answers) for (const l of bitgraphLines(second, v.answers, v.form)) say(l);
      }
      if (process.platform === "darwin" && !json && !process.env.EXAM_NO_OPEN) spawn("open", [paths.report(root)], { detached: true, stdio: "ignore" }).unref();
      return v.exitCode;
    }
    default:
      process.stderr.write(USAGE);
      return args.command === "" || args.command === "--help" || args.command === "help" ? 0 : 64;
  }
}

main().then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    const e = err as { code?: string; message?: string };
    process.stderr.write(`error: ${e?.message ?? String(err)}\n`);
    process.exitCode = 3;
  },
);

