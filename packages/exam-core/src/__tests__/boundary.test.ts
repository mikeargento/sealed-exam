/**
 * The boundary against a mock site: nothing here reaches the network, and
 * nothing is bound. The proofs are real: BitGraph A and B of the honest
 * fixture (exam-cli/fixtures/honest), a real sitting on enclave v13, served
 * back by the mock as /api/commit would. No chain is involved; the tests of
 * the earlier designs (Base ceilings, floor blocks) are in archive/tests/.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { b64, bind, checkBound, proofHashOf, BoundaryError, type LedgerProof } from "../index.js";
import { sha256 } from "@noble/hashes/sha256";

const PKG = fileURLToPath(new URL("../../", import.meta.url));
const HONEST = join(PKG, "..", "exam-cli", "fixtures", "honest");
const read = (p: string) => readFile(join(HONEST, p));
const proofOf = async (p: string) => JSON.parse(await readFile(join(HONEST, p), "utf8")) as LedgerProof;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const site = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => { const url = String(input instanceof Request ? input.url : input); calls.push(`${init?.method ?? "GET"} ${url}`); return handler(url, init); };
  return { calls, t: { baseUrl: "https://example.invalid", fetch } };
};

test("bind sends only the digest to /api/commit and returns the proof checked in full", async () => {
  const request = new Uint8Array(await read("request/request.json"));
  const A = await proofOf("request/proof.json");
  let sent: Record<string, unknown> | null = null;
  const s = site((url, init) => {
    assert.equal(url, "https://example.invalid/api/commit");
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return json(200, [A]);
  });
  const bound = await bind(s.t, request);
  assert.deepEqual(sent, { digests: [{ digestB64: b64(sha256(request)), hashAlg: "sha256" }], chainId: "bitgraph:main" });
  assert.equal(b64(bound.nonce), A.commit.nonceB64);
  assert.equal(bound.proofHash, proofHashOf(A));
  assert.ok(bound.image !== null && ["v12", "v13"].includes(bound.image.version), `a bind image: ${bound.image?.version}`);
  assert.ok(bound.attestedAtMs !== null);
});

test("NEGATIVE a proof of other bytes is refused", async () => {
  const A = await proofOf("request/proof.json");
  await assert.rejects(checkBound(A, new TextEncoder().encode("not the request")), (e: unknown) => e instanceof BoundaryError && e.code === "malformed");
});

test("NEGATIVE a proof that is not a bind (no commit.atomic) seeds nothing", async () => {
  const request = new Uint8Array(await read("request/request.json"));
  const { atomic: _a, ...commit } = (await proofOf("request/proof.json")).commit;
  await assert.rejects(checkBound({ ...(await proofOf("request/proof.json")), commit } as LedgerProof, request), /not a bind/);
});

test("NEGATIVE a carried proofHash that is not the proof's own is refused", async () => {
  const request = new Uint8Array(await read("request/request.json"));
  await assert.rejects(checkBound({ ...(await proofOf("request/proof.json")), proofHash: b64(new Uint8Array(32)) }, request), /proofHash/);
});

test("NEGATIVE a lost answer is not sent again when the caller cannot read it back", async () => {
  const request = new Uint8Array(await read("request/request.json"));
  const s = site(() => { throw new Error("socket hang up"); });
  await assert.rejects(bind(s.t, request), (e: unknown) => e instanceof BoundaryError && e.code === "network");
  assert.deepEqual(s.calls, ["POST https://example.invalid/api/commit"]);
});

test("NEGATIVE a 4xx is a refusal: nothing was bound, nothing is read back", async () => {
  const request = new Uint8Array(await read("request/request.json"));
  const s = site(() => json(400, { error: "bad digest" }));
  await assert.rejects(bind(s.t, request, { readBack: true }), (e: unknown) => e instanceof BoundaryError && e.code === "refused");
  assert.equal(s.calls.length, 1);
});

test("a lost answer for unique bytes (the sheet) is read back by digest, once", async () => {
  const sheet = new Uint8Array(await read("answers/answers.json"));
  const B = await proofOf("answers/proof.json");
  const s = site((url) => {
    if (url.endsWith("/api/commit")) throw new Error("socket hang up");
    return json(200, { proofs: [{ proof: B }] });
  });
  const bound = await bind(s.t, sheet, { readBack: true });
  assert.equal(bound.proof.commit.counter, B.commit.counter);
  assert.equal(s.calls.length, 2);
  assert.match(s.calls[1]!, /^GET https:\/\/example\.invalid\/api\/proofs\/[A-Za-z0-9_-]{43}$/);
});

test("NEGATIVE the core no longer opens positions: nothing in src/ calls /api/fuse", async () => {
  const src = join(PKG, "src");
  for (const f of (await readdir(src)).filter((n) => n.endsWith(".ts"))) assert.doesNotMatch(await readFile(join(src, f), "utf8"), /api\/fuse/, f);
});
