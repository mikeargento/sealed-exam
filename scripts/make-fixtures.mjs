#!/usr/bin/env node
/**
 * The two-BitGraph fixtures, from ONE real sitting, offline: every fixture is
 * a copy of that folder, untouched or with one thing changed. Nothing here
 * reaches the network and nothing is bound; the only BitGraphs are the
 * sitting's own A and B.
 *
 *   node scripts/make-fixtures.mjs <sitting.exam>      writes packages/exam-cli/fixtures/
 *
 * Run `npm run build` first. Each fixture gets a FIXTURE.txt whose first line
 * says what it is and whose "Expected:" line selftest reads.
 */
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSignedBody, canonicalSlotBody, canonicalize, computeSlotRecordHash } from "@mikeargento/bitgraph-verify";
import { loadBank } from "@mikeargento/exam-bank";
import { derivePaperFromNonce } from "@mikeargento/exam-core";
import { sha256 } from "@noble/hashes/sha256";

const here = fileURLToPath(new URL("./", import.meta.url));
const OUT = join(here, "..", "packages", "exam-cli", "fixtures");
const src = process.argv[2] ? resolve(process.argv[2]) : null;
if (!src) { process.stderr.write("usage: node scripts/make-fixtures.mjs <sitting.exam>\n"); process.exit(64); }

const b64 = (b) => Buffer.from(b).toString("base64");
const readJ = async (root, p) => JSON.parse(await readFile(join(root, p), "utf8"));
const writeJ = (root, p, v) => writeFile(join(root, p), `${JSON.stringify(v, null, 2)}\n`);

async function fixture(name, first, expected, change) {
  const root = join(OUT, name);
  await rm(root, { recursive: true, force: true });
  await cp(src, root, { recursive: true });
  for (const f of ["verdict.json", "report.html"]) await rm(join(root, f), { force: true });
  if (change) await change(root);
  await writeFile(join(root, "FIXTURE.txt"), `${name}: ${first}\nExpected: ${expected}\n`);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const A = await readJ(src, "request/proof.json");
const B = await readJ(src, "answers/proof.json");
const model = (await readJ(src, "answers/answers.json")).model.id;

await fixture("honest", `a real sitting (${model}, enclave v13, BitGraph #${A.commit.counter} then #${B.commit.counter}), untouched.`, "ACCEPT");

await fixture("graded-file-lies", "a grade.json claiming 20/20 sits in the folder; the verifier ignores it and prints the recomputed score.", "ACCEPT",
  (root) => writeJ(root, "grade.json", { score: { correct: 20, k: 20 } }));

await fixture("no-bank", "the folder without bank/ (the bank A's request names).", "NO-EVIDENCE",
  (root) => rm(join(root, "bank"), { recursive: true }));

await fixture("edited-request", "request/request.json changed to name the sitting differently after A bound it: A no longer binds these bytes.", "REJECT (bank)", async (root) => {
  const r = await readJ(root, "request/request.json");
  r.sitting = "00000000-0000-4000-8000-000000000000";
  await writeFile(join(root, "request/request.json"), canonicalize(r));
});

await fixture("edited-paper", "one prompt in paper/paper.json altered after it was derived from A's nonce.", "REJECT (paper)", async (root) => {
  const paper = await readJ(root, "paper/paper.json");
  paper.questions[0].prompt = paper.questions[0].prompt.replace(/\d/, (d) => String((Number(d) + 1) % 10));
  await writeFile(join(root, "paper/paper.json"), canonicalize(paper));
});

await fixture("other-nonce", "paper/paper.json derived, correctly, from a nonce that is not A's: questions that could have been written before A.", "REJECT (paper)", async (root) => {
  const d = derivePaperFromNonce(sha256(new TextEncoder().encode("a nonce chosen in advance")), await loadBank());
  await writeFile(join(root, "paper/paper.json"), d.bytes);
});

await fixture("answers-before-bank", "B's counts moved below A's (which also breaks B's signature: a real enclave cannot sign this).", "REJECT (order)", async (root) => {
  const p = await readJ(root, "answers/proof.json");
  p.commit.slotCounter = String(Number(A.commit.counter) - 3);
  p.commit.counter = String(Number(A.commit.counter) - 2);
  await writeJ(root, "answers/proof.json", p);
});

await fixture("forged-answers-proof", "B re-signed with a key made on a laptop: its signature and nonce record verify against the key it carries, but the AWS Nitro attestation is over another body.", "REJECT (answers)", async (root) => {
  const p = await readJ(root, "answers/proof.json");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = b64(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  const key = createPrivateKey(privateKey.export({ format: "pem", type: "pkcs8" }));
  p.slotAllocation.publicKeyB64 = pub;
  p.slotAllocation.signatureB64 = b64(sign(null, canonicalize(canonicalSlotBody(p.slotAllocation)), key));
  p.commit.slotHashB64 = b64(computeSlotRecordHash(p.slotAllocation));
  p.signer.publicKeyB64 = pub;
  p.signer.signatureB64 = b64(sign(null, canonicalize(buildSignedBody(p)), key));
  delete p.proofHash;
  await writeJ(root, "answers/proof.json", p);
});

await fixture("edited-raw", "one raw reply in raw/ altered after the sheet named its digest.", "REJECT (answers)", async (root) => {
  const raw = await readJ(root, "raw/q01.json");
  raw.model = `${raw.model} (edited)`;
  await writeJ(root, "raw/q01.json", raw);
});

process.stdout.write(`fixtures written to ${OUT}\n`);
