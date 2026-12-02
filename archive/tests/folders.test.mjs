// Copyright (c) Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * Archive suite (an earlier design): every archived folder still verifies as
 * it did, and the chain evidence the folders carry (floor block headers of
 * the fused form, Base ceilings) still checks when asked for. Not part of the
 * default `npm test`; run `npm run test:archive`.
 *
 * Every chain fact here is read from a file in the folder. The network is
 * shut for this process, as in verifier/exam.mjs.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyExam } from "@mikeargento/exam-verify";

globalThis.fetch = () => { throw new Error("the archive suite tried to use the network"); };

const ARCHIVE = fileURLToPath(new URL("../", import.meta.url));
const ROOT = join(ARCHIVE, "..");
const DEMO = join(ROOT, "demo", "claude-haiku-4-5.exam");
const FIXTURES = join(ROOT, "packages", "exam-cli", "fixtures");

const dirs = async (dir, suffix = "") => (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name.endsWith(suffix)).map((e) => join(dir, e.name)).sort();
const expected = async (root) => {
  const m = /Expected:\s*(ACCEPT|REJECT|NO-EVIDENCE)(?:\s*\((\w+)\))?/.exec(await readFile(join(root, "FIXTURE.txt"), "utf8"));
  assert.ok(m, `${root}: FIXTURE.txt names no expected verdict`);
  return { verdict: m[1], disagreed: m[2] ?? null };
};
const score = (v) => (v.score ? `${v.score.correct}/${v.score.k}` : null);

for (const set of ["2026-09-fixtures", "2026-10-fixtures"]) {
  test(`${set}: every fused fixture gives its expected verdict, floors labeled earlier design`, async () => {
    for (const root of await dirs(join(ARCHIVE, set))) {
      const want = await expected(root);
      const v = await verifyExam(root);
      assert.equal(v.verdict, want.verdict, `${root}: ${v.reason}`);
      if (want.disagreed) assert.equal(v.disagreed, want.disagreed, root);
      for (const l of v.lines.filter((x) => / floor/.test(x.name))) assert.match(l.name, /\(earlier design\)$/, `${root}: ${l.name}`);
    }
  });
}

for (const set of ["2026-09-sittings", "2026-10-sittings", "2026-10-19-sitting"]) {
  test(`${set}: every sitting verifies to the verdict and score its console transcript recorded, with and without its ceilings checked`, async () => {
    for (const root of await dirs(join(ARCHIVE, set), ".exam")) {
      // <name>.console.txt beside <name>.exam is what `exam run` printed when the sitting was made.
      const printed = await readFile(root.replace(/\.exam$/, ".console.txt"), "utf8");
      const recorded = { verdict: /^Verified$/m.test(printed) ? "ACCEPT" : null, score: /^Score (\d+\/\d+)\./m.exec(printed)?.[1] ?? null };
      assert.equal(recorded.verdict, "ACCEPT", `${root}: its console transcript records no verdict`);
      for (const checkCeiling of [false, true]) {
        const v = await verifyExam(root, { checkCeiling });
        assert.equal(v.verdict, recorded.verdict, `${root} (checkCeiling ${checkCeiling}): ${v.reason}`);
        assert.equal(score(v), recorded.score, root);
        const ceilings = v.lines.filter((l) => / ceiling \(earlier design\)$/.test(l.name));
        for (const l of ceilings) assert.equal(l.state, checkCeiling ? "PASS" : "NOT-CHECKED", `${root}: ${l.name}`);
      }
    }
  });
}

test("the 24 October 2026 sitting: B's Base ceiling, an earlier design, checks offline when asked for", async () => {
  const v = await verifyExam(DEMO, { checkCeiling: true });
  assert.equal(v.verdict, "ACCEPT");
  assert.equal(score(v), "14/20");
  assert.equal(v.answers?.ceiling?.blockNumber, 53041769);
  assert.equal(v.lines.find((l) => l.name === "B's ceiling (earlier design)")?.state, "PASS");
});

test("the two-BitGraph fixtures give their expected verdicts with their ceilings checked too", async () => {
  for (const root of await dirs(FIXTURES)) {
    const want = await expected(root);
    const v = await verifyExam(root, { checkCeiling: true });
    assert.equal(v.verdict, want.verdict, `${root}: ${v.reason}`);
    if (want.disagreed) assert.equal(v.disagreed, want.disagreed, root);
  }
});

test("NEGATIVE a ceiling that does not check is a contradiction only when checking was asked for", async () => {
  const dir = await mkdtemp(join(tmpdir(), "exam-ceiling-"));
  const root = join(dir, "sitting.exam");
  await cp(DEMO, root, { recursive: true });
  const file = join(root, "answers", "base-ceiling", "ceiling.json");
  const c = JSON.parse(await readFile(file, "utf8"));
  c.proofHash = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  await writeFile(file, `${JSON.stringify(c, null, 2)}\n`);
  assert.equal((await verifyExam(root)).verdict, "ACCEPT");
  const v = await verifyExam(root, { checkCeiling: true });
  assert.equal(v.verdict, "REJECT");
  assert.equal(v.lines.find((l) => l.name === "B's ceiling (earlier design)")?.state, "FAIL");
  await rm(dir, { recursive: true });
});
