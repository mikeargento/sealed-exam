// Copyright (c) Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * Archive suite (an earlier design): the parts of exam-core that spoke of a
 * chain. Not part of the default `npm test`; run `npm run test:archive`.
 * Nothing here reaches the network: the site is a mock.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bind, signedFloorOf } from "@mikeargento/exam-core";

const HONEST = fileURLToPath(new URL("../../packages/exam-cli/fixtures/honest/", import.meta.url));
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("bind's ceiling option (no longer set by the exam) still sends ceiling: true with the digest", async () => {
  const sheet = new Uint8Array(await readFile(join(HONEST, "answers/answers.json")));
  const B = JSON.parse(await readFile(join(HONEST, "answers/proof.json"), "utf8"));
  let sent = null;
  const fetch = async (_url, init) => { sent = JSON.parse(String(init?.body)); return json(200, [B]); };
  await bind({ baseUrl: "https://example.invalid", fetch }, sheet, { readBack: true, ceiling: true });
  assert.equal(sent?.ceiling, true);
});

test("signedFloorOf (fused folders) names the chain: Base for slotFloor, Ethereum for slotAnchor, and refuses both", () => {
  const FLOOR = { chain: "base", evmChainId: 8453, blockNumber: 52271417, blockHash: "0x71d926aeae9847fcc15fad2d4de8871923f56862d42db7a7463e95a838f8f9b0", blockTimestamp: 1791332181 };
  const ANCHOR = { counter: "8592", blockNumber: 25962579, blockHash: "0xd00e6663d5fbe1418c8d683ec78bb1ba402a563ae42f47f66d1e3820c27e86cb" };
  const commit = { nonceB64: "5psLgbY7G82e+dijTCIo2WmZuPYgakm4fHEsLdG4Me4=", counter: "2" };
  assert.deepEqual(signedFloorOf({ commit: { ...commit, slotFloor: FLOOR } }), { chain: "base", blockNumber: FLOOR.blockNumber, blockHash: FLOOR.blockHash, blockTimestamp: FLOOR.blockTimestamp, counter: null });
  assert.deepEqual(signedFloorOf({ commit: { ...commit, slotAnchor: ANCHOR } }), { chain: "ethereum", blockNumber: ANCHOR.blockNumber, blockHash: ANCHOR.blockHash, anchorCounter: ANCHOR.counter, counter: ANCHOR.counter });
  assert.equal(signedFloorOf({ commit }), null);
  assert.throws(() => signedFloorOf({ commit: { ...commit, slotFloor: FLOOR, slotAnchor: ANCHOR } }), /two floors/);
});
