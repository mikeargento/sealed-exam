// Copyright (c) Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/** The verdict for a terminal: the two BitGraphs (bound counts, recorded), score, the boundary. No durations. Chain parts of old folders say "earlier design". */
import { blockName, formatUtc } from "@mikeargento/exam-core";
import { EARLIER_DESIGN, type ExamVerdict, type FloorReport, type PositionReport } from "./verify.js";

/** "not before Base block N (header time T)"; an Ethereum floor (papers before 2026-10-07) is "Ethereum block N". */
export function floorPhrase(f: FloorReport | null): string {
  if (f === null) return "no floor in hand";
  const block = blockName(f.blockNumber, f.chain ?? "ethereum");
  if (f.time !== null) return `not before ${block} (header time ${formatUtc(f.time)})`;
  return f.timeWithheld !== undefined ? `not before ${block} (header time withheld: stamped after the attestation)` : `not before ${block} (header time not in hand)`;
}

/** The ceiling row: only when a base-ceiling/ is in the folder, always labeled an earlier design. */
export function ceilingPhrase(p: PositionReport): string | null {
  if (p.ceiling !== null) return `existed by ${blockName(p.ceiling.blockNumber, "base")} (header time ${formatUtc(p.ceiling.time)}); ${EARLIER_DESIGN}`;
  return p.ceilingCarried === true ? `base-ceiling/ in the folder, not checked (${EARLIER_DESIGN})` : null;
}

/** One BitGraph as its proof page reads: the name and link, then floor (fused form, an earlier design) or the bind's two counts, recorded, and a carried ceiling. */
export function bitgraphLines(label: string, p: PositionReport, form: ExamVerdict["form"] = "fused"): string[] {
  const out = [`${label}: ${p.bitgraph}  ${p.proofUrl}`];
  if (form === "two-bitgraph") out.push(`  bound     nonce at count ${p.slotCounter ?? "?"}, digest at ${p.counter}, one atomic action, epoch ${p.epochId.slice(0, 12)}…`);
  else out.push(`  floor     ${floorPhrase(p.floor)}; ${EARLIER_DESIGN}`);
  out.push(`  recorded  ${p.recordedAtMs !== null ? `${formatUtc(Math.floor(p.recordedAtMs / 1000))} (the AWS Nitro attestation's time)` : "no validated attestation time"}`);
  const ceiling = ceilingPhrase(p);
  if (ceiling !== null) out.push(`  ceiling   ${ceiling}`);
  return out;
}

/** The two BitGraphs' labels: A and B in the two-BitGraph form, the paper and the answers in the fused one. */
export function labels(v: ExamVerdict): [string, string] {
  return v.form === "two-bitgraph" ? ["A (the request; its nonce made the paper)", "B (the answers)"] : ["Paper", "Answers"];
}

export function renderText(v: ExamVerdict): string {
  const out: string[] = [];
  out.push(v.verdict === "ACCEPT" ? "ACCEPT" : v.verdict === "REJECT" ? "REJECT" : "NO-EVIDENCE");
  if (v.reason) out.push(v.reason);
  if (v.score) out.push(`Score ${v.score.correct}/${v.score.k}`);
  for (const f of v.families) out.push(`  ${f.title}: ${f.correct}/${f.total}`);
  if (v.claim.sentence) out.push(v.claim.sentence);
  if (v.claim.began) out.push(v.claim.began);
  const [first, second] = labels(v);
  if (v.paper) out.push(...bitgraphLines(first, v.paper, v.form));
  if (v.answers) out.push(...bitgraphLines(second, v.answers, v.form));
  if (v.model) out.push(`Model: ${v.model.provider} ${v.model.id}${v.model.reportedVersion && v.model.reportedVersion !== v.model.id ? ` (reported ${v.model.reportedVersion})` : ""}`);
  out.push("");
  for (const l of v.lines) out.push(`  [${l.state}] step ${l.step} ${l.name}: ${l.detail}`);
  for (const n of v.notes) out.push(`  note: ${n}`);
  out.push("");
  out.push(v.claim.proves);
  out.push(v.claim.doesNotProve);
  out.push(v.claim.footer);
  return `${out.join("\n")}\n`;
}
