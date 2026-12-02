/**
 * The default path reads no chain. The honest fixture (exam-cli/fixtures/honest,
 * a copy of the 24 October 2026 sitting) carries answers/base-ceiling/, a Base
 * ceiling from an earlier design: it is reported as in the folder and not
 * checked, and the verdict and score are the same with it, without it, or with
 * it broken. The network is shut for this process. The checks of the chain
 * evidence itself are in the repository's archive suite (npm run test:archive).
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Socket } from "node:net";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderReport, renderText, verifyExam, type ExamVerdict } from "../index.js";

const shut = (): never => { throw new Error("the verifier tried to use the network"); };
globalThis.fetch = shut;
Socket.prototype.connect = shut;

const PKG = fileURLToPath(new URL("../../", import.meta.url));
const HONEST = join(PKG, "..", "exam-cli", "fixtures", "honest");

async function copy(): Promise<{ dir: string; root: string }> {
  const dir = await mkdtemp(join(tmpdir(), "exam-verify-"));
  const root = join(dir, "sitting.exam");
  await cp(HONEST, root, { recursive: true });
  return { dir, root };
}

const summary = (v: ExamVerdict) => ({
  verdict: v.verdict, score: v.score, a: v.paper?.counter, b: v.answers?.counter,
  lines: v.lines.filter((l) => !/ceiling/.test(l.name)).map((l) => `${l.state} ${l.step} ${l.name}`),
});

test("the honest sitting verifies with no chain: ACCEPT 14/20, A #14, B #18, the carried ceiling not checked", async () => {
  const v = await verifyExam(HONEST);
  assert.equal(v.verdict, "ACCEPT");
  assert.deepEqual(v.score, { correct: 14, k: 20 });
  assert.equal(v.paper?.counter, "14");
  assert.equal(v.answers?.counter, "18");
  assert.equal(v.lines.filter((l) => l.state === "FAIL").length, 0);
  const ceiling = v.lines.filter((l) => /ceiling/.test(l.name));
  assert.deepEqual(ceiling.map((l) => `${l.state} ${l.name}`), ["NOT-CHECKED B's ceiling (earlier design)"]);
  assert.equal(v.answers?.ceiling, null);
  assert.equal(v.answers?.ceilingCarried, true);
  assert.equal(v.paper?.ceilingCarried, false);
  assert.doesNotMatch(v.claim.proves, /Base|Ethereum|ceiling|block/);
  const text = renderText(v);
  assert.match(text, /^ {2}ceiling {3}base-ceiling\/ in the folder, not checked \(earlier design\)$/m);
  assert.equal(text.match(/^ {2}ceiling/gm)?.length, 1, "only B carries a ceiling");
  assert.match(renderReport(v), /not checked \(earlier design\)/);
});

test("without base-ceiling/ the verdict, score and every other line are the same, and no ceiling is mentioned", async () => {
  const { dir, root } = await copy();
  await rm(join(root, "answers", "base-ceiling"), { recursive: true });
  const without = await verifyExam(root);
  assert.deepEqual(summary(without), summary(await verifyExam(HONEST)));
  assert.equal(without.lines.some((l) => /ceiling/.test(l.name)), false);
  assert.equal(without.answers?.ceilingCarried, false);
  assert.doesNotMatch(renderText(without), /ceiling/);
  assert.doesNotMatch(renderReport(without), /Ceiling/);
  await rm(dir, { recursive: true });
});

test("a broken base-ceiling/ceiling.json changes nothing by default: the verdict does not depend on it", async () => {
  const { dir, root } = await copy();
  await writeFile(join(root, "answers", "base-ceiling", "ceiling.json"), "not a ceiling\n");
  const v = await verifyExam(root);
  assert.deepEqual(summary(v), summary(await verifyExam(HONEST)));
  assert.equal(v.lines.find((l) => /ceiling/.test(l.name))?.state, "NOT-CHECKED");
  await rm(dir, { recursive: true });
});
