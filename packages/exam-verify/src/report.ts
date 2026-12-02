// Copyright (c) Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * report.html: one self-contained page for everyone who is not a developer.
 * Inline CSS, no scripts required (the one expander is a <details>), reads
 * correctly with CSS off because the document order IS the reading order:
 * verdict, score, the sentence, the two BitGraphs (each as its proof page
 * reads: bound counts (or an archived folder's floor), recorded, a carried
 * ceiling labeled earlier design, and a link to that page), the model, the
 * families, one question, the claim boundary, the footer. Nothing else.
 *
 * Verified / Contradiction / No evidence never share a colour or a word.
 */
import { blockName, formatUtc } from "@mikeargento/exam-core";
import { EARLIER_DESIGN, type CeilingReport, type ExamVerdict, type FloorReport, type PositionReport } from "./verify.js";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const EXPLORER = { ethereum: "https://etherscan.io/block/", base: "https://basescan.org/block/" } as const;
const explorer = (f: FloorReport): string => `${EXPLORER[f.chain ?? "ethereum"]}${f.blockNumber}`;
/** "Base block <a>N</a>": the chain as a word, the number linked to a public explorer. */
const blockLink = (f: FloorReport, cls = ""): string => esc(blockName(f.blockNumber, f.chain ?? "ethereum")).replace(String(f.blockNumber), `<a${cls ? ` class="${cls}"` : ""} href="${explorer(f)}">${f.blockNumber}</a>`);
const ceilingLink = (c: CeilingReport): string => `Base block <a class="mono" href="${EXPLORER.base}${c.blockNumber}">${c.blockNumber}</a>`;
const timeOf = (f: FloorReport): string => f.time !== null ? `header time ${esc(formatUtc(f.time))}` : f.timeWithheld !== undefined ? "header time withheld: the block is stamped after the attestation" : "header time not in hand";

const CSS = `
:root { color-scheme: light; }
html { background: #fff; }
body { margin: 0; padding: 48px 24px 64px; color: #000; background: #fff; font: 17px/1.45 "acumin-pro", "Acumin Pro", -apple-system, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 720px; margin: 0 auto; }
h1 { font-size: 64px; line-height: 1; font-weight: 900; letter-spacing: -0.01em; margin: 0 0 24px; }
h1.contradiction { color: #e3181c; }
h1.noevidence { color: #000; font-weight: 400; }
.score { font-size: 40px; font-weight: 900; margin: 0 0 32px; }
p { margin: 0 0 18px; }
.sentence { font-size: 22px; font-weight: 700; margin-bottom: 6px; }
.sentence a { color: #e3181c; text-decoration: underline; }
.floor { margin: 0 0 6px; }
.floor b { font-weight: 700; }
.bitgraph { margin: 0 0 24px; }
.bitgraph .name { font-size: 20px; font-weight: 700; margin: 0 0 8px; }
.bitgraph .name a { color: #0065a4; }
.bitgraph .unit { font-weight: 400; color: #555; }
.row { display: grid; grid-template-columns: 6.5em 1fr; gap: 12px; padding: 4px 0; }
.row .k { color: #555; }
.mono, code { font-family: "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; font-size: 15px; }
.section { margin-top: 40px; }
h2 { font-size: 15px; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700; margin: 0 0 12px; border-top: 1px solid #000; padding-top: 10px; }
ul { list-style: none; padding: 0; margin: 0; }
li { padding: 6px 0; border-bottom: 1px solid #ddd; display: flex; justify-content: space-between; gap: 16px; }
li .mark { color: #e3181c; font-weight: 900; }
details { margin-top: 12px; }
summary { cursor: pointer; font-weight: 700; }
details pre { white-space: pre-wrap; background: #fff; border: 1px solid #000; padding: 12px; margin: 12px 0; font-family: "SF Mono", Menlo, Consolas, monospace; font-size: 14px; }
.label { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; margin: 14px 0 4px; }
.claim { margin-top: 48px; border-top: 1px solid #000; padding-top: 16px; }
.footer { margin-top: 32px; font-size: 14px; }
.reason { font-size: 20px; margin-bottom: 28px; }
`;

/** One BitGraph as its proof page reads: name (linked to that page), floor, recorded, ceiling. */
function bitgraphBlock(unit: string, p: PositionReport, form: ExamVerdict["form"]): string {
  const floor = `${p.floor === null ? "no floor in hand" : `after ${blockLink(p.floor, "mono")}, ${timeOf(p.floor)}`} (${EARLIER_DESIGN})`;
  const bound = `nonce at count <span class="mono">${esc(p.slotCounter ?? "?")}</span>, digest at <span class="mono">${esc(p.counter)}</span>, one atomic action`;
  const recorded = p.recordedAtMs !== null ? `${esc(formatUtc(Math.floor(p.recordedAtMs / 1000)))}, the AWS Nitro attestation's time` : "no validated attestation time";
  const ceiling = p.ceiling !== null ? `by ${ceilingLink(p.ceiling)}, header time ${esc(formatUtc(p.ceiling.time))} (${EARLIER_DESIGN})` : p.ceilingCarried === true ? `<span class="mono">base-ceiling/</span> in the folder, not checked (${EARLIER_DESIGN})` : null;
  return [
    `<div class="bitgraph">`,
    `<p class="name"><a href="${esc(p.proofUrl)}">${esc(p.bitgraph)}</a> <span class="unit">${esc(unit)}</span></p>`,
    form === "two-bitgraph" ? `<div class="row"><span class="k">Bound</span><span>${bound}</span></div>` : `<div class="row"><span class="k">Floor</span><span>${floor}</span></div>`,
    `<div class="row"><span class="k">Recorded</span><span>${recorded}</span></div>`,
    ceiling === null ? "" : `<div class="row"><span class="k">Ceiling</span><span>${ceiling}</span></div>`,
    `</div>`,
  ].join("");
}

export function renderReport(v: ExamVerdict): string {
  const word = v.verdict === "ACCEPT" ? "Verified" : v.verdict === "REJECT" ? "Contradiction" : "No evidence";
  const cls = v.verdict === "ACCEPT" ? "verified" : v.verdict === "REJECT" ? "contradiction" : "noevidence";
  const parts: string[] = [];
  parts.push(`<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(word)}: sealed exam</title>`);
  parts.push(`<link rel="stylesheet" href="https://use.typekit.net/svq0oqy.css">`);
  parts.push(`<style>${CSS}</style></head><body><main>`);
  parts.push(`<h1 class="${cls}">${esc(word)}</h1>`);
  if (v.verdict === "REJECT" && v.reason) parts.push(`<p class="reason">${esc(v.reason)}</p>`);
  if (v.verdict === "NO-EVIDENCE" && v.reason) parts.push(`<p class="reason">${esc(v.reason)}</p>`);
  if (v.score) parts.push(`<p class="score">${v.score.correct}/${v.score.k}</p>`);
  if (v.claim.sentence && v.paper) {
    const p = v.paper;
    parts.push(`<p class="sentence">${esc(v.claim.sentence).replace(esc(p.bitgraph), `<a href="${esc(p.proofUrl)}">${esc(p.bitgraph)}</a>`)}</p>`);
    if (v.form === "two-bitgraph" && v.claim.began) parts.push(`<p>${esc(v.claim.began)}</p>`);
    else if (p.floor) parts.push(`<p>It began after ${blockLink(p.floor)}${p.floor.time !== null ? `, ${esc(formatUtc(p.floor.time))}` : ""} (a floor block: ${EARLIER_DESIGN}).</p>`);
  }
  if (v.paper || v.answers) {
    parts.push(`<div class="section"><h2>The two BitGraphs</h2>`);
    const two = v.form === "two-bitgraph";
    if (v.paper) parts.push(bitgraphBlock(two ? "A: the request; its nonce made the paper" : "the paper", v.paper, v.form));
    if (v.answers) parts.push(bitgraphBlock(two ? "B: the answers" : "the answers", v.answers, v.form));
    parts.push(`</div>`);
  }
  if (v.model) {
    parts.push(`<div class="section"><h2>Model</h2><p>${esc(v.model.provider)} · <span class="mono">${esc(v.model.id)}</span>${v.model.reportedVersion && v.model.reportedVersion !== v.model.id ? ` (reported as <span class="mono">${esc(v.model.reportedVersion)}</span>)` : ""}</p></div>`);
  }
  if (v.families.length > 0) {
    parts.push(`<div class="section"><h2>Per family</h2><ul>`);
    for (const f of v.families) {
      const wrong = f.total - f.correct;
      parts.push(`<li><span>${esc(f.title)}</span><span>${f.correct}/${f.total}${wrong > 0 ? ` <span class="mark" title="${wrong} wrong">✕${wrong > 1 ? ` ×${wrong}` : ""}</span>` : ""}</span></li>`);
    }
    parts.push(`</ul></div>`);
  }
  if (v.questions.length > 0) {
    const shown = v.questions.find((q) => q.family === "logic") ?? v.questions[0]!;
    parts.push(`<div class="section"><details><summary>Show a question</summary>`);
    parts.push(`<p class="label">Question ${shown.id} (${esc(shown.family)})</p><pre>${esc(shown.prompt)}</pre>`);
    parts.push(`<p class="label">The model's answer${shown.correct === false ? ' <span class="mark">✕ wrong</span>' : ""}</p><pre>${esc(shown.answer ?? "(no answer)")}</pre>`);
    parts.push(`<p class="label">The canonical answer</p><pre>${esc(shown.canonical)}</pre>`);
    parts.push(`</details></div>`);
  }
  if (v.notes.length > 0) parts.push(`<div class="section">${v.notes.map((n) => `<p>${esc(n)}</p>`).join("")}</div>`);
  parts.push(`<div class="claim"><p>${esc(v.claim.proves)}</p><p>${esc(v.claim.doesNotProve)}</p></div>`);
  parts.push(`<p class="footer">${esc(v.claim.footer)}</p>`);
  parts.push(`</main></body></html>\n`);
  return parts.join("\n");
}
