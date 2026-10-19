/**
 * The boundary against a mock site: nothing here reaches the network, and
 * nothing is bound. The proofs are real: BitGraph A and B of the honest
 * fixture (exam-cli/fixtures/honest), a real sitting on enclave v13, served
 * back by the mock as /api/commit would.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { b64, bind, checkBound, proofHashOf, signedFloorOf, BoundaryError, type LedgerProof } from "../index.js";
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

test("bind sends only the digest (and no ceiling unless asked) to /api/commit and returns the proof checked in full", async () => {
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

test("B asks for its Base ceiling: ceiling: true goes with the digest", async () => {
  const sheet = new Uint8Array(await read("answers/answers.json"));
  const B = await proofOf("answers/proof.json");
  let sent: Record<string, unknown> | null = null;
  const s = site((_url, init) => { sent = JSON.parse(String(init?.body)) as Record<string, unknown>; return json(200, [B]); });
  await bind(s.t, sheet, { readBack: true, ceiling: true });
  assert.equal((sent as Record<string, unknown> | null)?.ceiling, true);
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

test("signedFloorOf (fused folders) names the chain: Base for slotFloor, Ethereum for slotAnchor, and refuses both", () => {
  const FLOOR = { chain: "base", evmChainId: 8453, blockNumber: 52271417, blockHash: "0x71d926aeae9847fcc15fad2d4de8871923f56862d42db7a7463e95a838f8f9b0", blockTimestamp: 1791332181 } as const;
  const ANCHOR = { counter: "8592", blockNumber: 25962579, blockHash: "0xd00e6663d5fbe1418c8d683ec78bb1ba402a563ae42f47f66d1e3820c27e86cb" } as const;
  const commit = { nonceB64: "5psLgbY7G82e+dijTCIo2WmZuPYgakm4fHEsLdG4Me4=", counter: "2" };
  assert.deepEqual(signedFloorOf({ commit: { ...commit, slotFloor: FLOOR } } as never), { chain: "base", blockNumber: FLOOR.blockNumber, blockHash: FLOOR.blockHash, blockTimestamp: FLOOR.blockTimestamp, counter: null });
  assert.deepEqual(signedFloorOf({ commit: { ...commit, slotAnchor: ANCHOR } } as never), { chain: "ethereum", blockNumber: ANCHOR.blockNumber, blockHash: ANCHOR.blockHash, anchorCounter: ANCHOR.counter, counter: ANCHOR.counter });
  assert.equal(signedFloorOf({ commit } as never), null);
  assert.throws(() => signedFloorOf({ commit: { ...commit, slotFloor: FLOOR, slotAnchor: ANCHOR } } as never), /two floors/);
});
