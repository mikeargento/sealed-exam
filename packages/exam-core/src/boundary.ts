// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The exam's two BitGraphs, through the one route the site exposes for
 * making them (enclave v11 onward; Fuse and held positions are gone since v12):
 *
 *   bind     POST /api/commit    one atomic action inside the enclave: a fresh nonce at count N, the
 *                                digest at N+1, signed and attested together. The nonce (commit.nonceB64)
 *                                is revealed only in the proof, so nobody knew it before the BitGraph existed.
 *     A      the sitting's request (exam-request/1), naming the bank by digest. A's nonce seeds the paper (seed.ts, exam/2).
 *     B      the answer sheet, naming the paper's digest and A's proof hash.
 *
 * Every proof that comes back is checked with bitgraph-verify's verifyAttested
 * (signature, AWS Nitro attestation over the signed body, a published BitGraph
 * enclave image, the atomic form) before it is written anywhere.
 *
 * The read routes below (floor headers, Ethereum anchors, Base ceilings) belong
 * to earlier designs: the floors of the fused folders made before 2026-10-18,
 * and the Base ceiling the sittings up to 24 October 2026 carried. Nothing
 * in the exam calls them now; they stay for re-reading those folders' evidence.
 */
import { sha256 } from "@noble/hashes/sha256";
import { BASE_MAINNET_CHAIN_ID, BITGRAPH_CEILING_WRITER, checkFloorHeader, computeProofHash, evmHexToBytes, onBaseSchedule, signedFloorOf as verifySignedFloorOf, verifyAttested, verifyCeiling } from "@mikeargento/bitgraph-verify";
import type { BitGraphProof, CeilingSidecar, SignedFloor } from "@mikeargento/bitgraph-verify";
import { b64 } from "./paper.js";
import { blockTimeFromHeader, headerHash } from "./rlp.js";
import { ANCHOR_DIR, BASE_FLOOR_DIR, CEILING_DIR, CEILING_FILE, FLOOR_HEADER_FILE, remove, writeBytes } from "./folder.js";
import { join } from "node:path";

export const CHAIN = "bitgraph:main";
export const DEFAULT_BASE_URL = "https://bitgraph.ing";

export interface Transport {
  baseUrl?: string;
  apiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class BoundaryError extends Error {
  constructor(readonly code: "tee-restarting" | "refused" | "network" | "malformed", message: string, readonly status: number | null = null) {
    super(message);
    this.name = "BoundaryError";
  }
}

function bound(t: Transport): Required<Pick<Transport, "baseUrl" | "fetch" | "timeoutMs">> & Transport {
  return { baseUrl: t.baseUrl ?? process.env.EXAM_BASE_URL ?? DEFAULT_BASE_URL, fetch: t.fetch ?? fetch, timeoutMs: t.timeoutMs ?? 30_000, ...(t.apiKey ? { apiKey: t.apiKey } : {}) };
}

async function call(t: Transport, path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<{ status: number; json: unknown }> {
  const b = bound(t);
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (b.apiKey) headers["Authorization"] = `Bearer ${b.apiKey}`;
  let res: Response;
  try {
    res = await b.fetch(`${b.baseUrl}${path}`, { method: init.method, headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: AbortSignal.timeout(b.timeoutMs) });
  } catch (err) {
    throw new BoundaryError("network", `request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let json: unknown = null;
  try { json = text.length > 0 ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}

/** The witness for one anchor block, checked by keccak before it is believed. */
export async function fetchWitness(t: Transport, blockNumber: number, blockHash: string): Promise<Record<string, unknown> | null> {
  const r = await call(t, `/api/proofs/witness?block=${blockNumber}&hash=${encodeURIComponent(blockHash)}`, { method: "GET" });
  if (r.status !== 200 || r.json === null || typeof r.json !== "object") return null;
  const w = r.json as Record<string, unknown>;
  if (typeof w.headerRlpHex !== "string" || headerHash(w.headerRlpHex)?.toLowerCase() !== blockHash.toLowerCase()) return null;
  return w;
}

export interface Side {
  state: string;
  note: string;
  anchor: Record<string, unknown> | null;
  witness: Record<string, unknown> | null;
}

/** One side of a position from the ledger. A failed read is `unavailable`, never an absence. */
export async function askSide(t: Transport, epochId: string, counter: string, side: "before" | "after"): Promise<Side> {
  const q = `counter=${encodeURIComponent(counter)}&epoch=${encodeURIComponent(epochId)}${side === "before" ? "&before=1" : ""}`;
  let r: { status: number; json: unknown };
  try {
    r = await call(t, `/api/proofs/anchors?${q}`, { method: "GET" });
  } catch (err) {
    return { state: "unavailable", note: `This side was not fetched: ${err instanceof Error ? err.message : String(err)}.`, anchor: null, witness: null };
  }
  if (r.status !== 200) return { state: "unavailable", note: `This side was not fetched: the ledger answered ${r.status}.`, anchor: null, witness: null };
  const data = r.json as { anchors?: Array<Record<string, unknown>>; bound?: { state?: string; note?: string } } | null;
  const anchor = data?.anchors?.[0] ?? null;
  if (anchor) {
    const a = (anchor.commit as { anchor?: { blockNumber?: number; blockHash?: string } } | undefined)?.anchor;
    const witness = a && typeof a.blockNumber === "number" && typeof a.blockHash === "string" ? await fetchWitness(t, a.blockNumber, a.blockHash) : null;
    return { state: "anchored", note: data?.bound?.note ?? "An Ethereum anchor bounds this position on this side.", anchor, witness };
  }
  const state = data?.bound?.state;
  if (typeof state !== "string") return { state: "unavailable", note: "This side was not fetched: the ledger gave no reason for the absence.", anchor: null, witness: null };
  return { state, note: data?.bound?.note ?? "", anchor: null, witness: null };
}

/**
 * The floor a COMMITTED proof signs, whichever kind: a Base block
 * (commit.slotFloor, enclave v10) or an Ethereum anchor (commit.slotAnchor,
 * enclave v7 to v9), read through bitgraph-verify's signedFloorOf. `counter`
 * is the Ethereum anchor's position, null for a Base floor. Null when the
 * proof signs no floor; throws when it signs both (ambiguous, it floors nothing).
 */
export interface ExamSignedFloor extends SignedFloor {
  counter: string | null;
}

export function signedFloorOf(proof: BitGraphProof): ExamSignedFloor | null {
  const f = verifySignedFloorOf(proof);
  return f === null ? null : { ...f, counter: f.anchorCounter ?? null };
}

/** A proof as the ledger returns it: the bitgraph/1 body plus the proofHash the ledger adds. */
export type LedgerProof = BitGraphProof & { proofHash?: string };

export interface Bound {
  proof: LedgerProof;
  /** computeProofHash over the proof's frozen subset; equal to the ledger's proofHash when it carries one. */
  proofHash: string;
  /** commit.nonceB64 decoded: 32 bytes the enclave drew in the same action as the bind. */
  nonce: Uint8Array;
  /** The AWS Nitro attestation document's own time (ms), from verifyAttested. */
  attestedAtMs: number | null;
  /** The published enclave image the attestation names. */
  image: { version: string; since: string } | null;
}

/** The proof's hash as the ledger keys it: computeProofHash over the body, never trusting a carried field. */
export function proofHashOf(proof: LedgerProof): string {
  const { proofHash: _carried, ...body } = proof;
  return computeProofHash(body as BitGraphProof);
}

/**
 * Check a bind's proof in full against the bytes it names: verifyAttested
 * (signature, attestation, published PCR0) plus the atomic form, which is what
 * makes the nonce unknowable before the BitGraph existed. Throws on anything else.
 */
export async function checkBound(proof: LedgerProof, bytes: Uint8Array): Promise<Bound> {
  if (proof.commit?.atomic !== true) throw new BoundaryError("malformed", "the proof is not a bind (commit.atomic): its nonce was handed out before it was bound, so it seeds nothing");
  const r = await verifyAttested({ proof, bytes });
  if (!r.valid) throw new BoundaryError("malformed", `the returned proof does not verify: ${r.reason ?? "invalid"}`);
  const proofHash = proofHashOf(proof);
  if (proof.proofHash !== undefined && proof.proofHash !== proofHash) throw new BoundaryError("malformed", "the proof carries a proofHash that is not its own");
  const nonce = new Uint8Array(Buffer.from(proof.commit.nonceB64, "base64"));
  if (nonce.length !== 32) throw new BoundaryError("malformed", "the proof's nonce is not 32 bytes");
  return { proof, proofHash, nonce, attestedAtMs: r.attestedAtMs, image: r.image };
}

/**
 * Bind bytes as one BitGraph: only their SHA-256 leaves this machine. A lost
 * answer is never retried blindly: the enclave may have bound it. With
 * `readBack` (bytes unique to this sitting: the request, the sheet) the proof
 * is read back by digest instead. `ceiling` (an earlier design; the exam no
 * longer sets it) asked the host to queue the proof for a Base ceiling.
 */
export async function bind(t: Transport, bytes: Uint8Array, opts: { readBack?: boolean; ceiling?: boolean } = {}): Promise<Bound> {
  const digestB64 = b64(sha256(bytes));
  let r: { status: number; json: unknown } | null = null;
  let lost: string | null = null;
  try {
    r = await call(t, "/api/commit", { method: "POST", body: { digests: [{ digestB64, hashAlg: "sha256" }], chainId: CHAIN, ...(opts.ceiling ? { ceiling: true } : {}) } });
  } catch (err) {
    lost = err instanceof Error ? err.message : String(err);
  }
  if (r !== null) {
    const code = (r.json as { code?: unknown } | null)?.code;
    if (r.status === 503 && code === "tee-restarting") throw new BoundaryError("tee-restarting", "the enclave is restarting (a new epoch begins at 23:59 UTC); try again in a moment", 503);
    if (r.status === 200) {
      const j = r.json as { proofs?: unknown; proof?: unknown } | unknown[] | null;
      const list = (Array.isArray(j) ? j : Array.isArray((j as { proofs?: unknown })?.proofs) ? (j as { proofs: unknown[] }).proofs : [(j as { proof?: unknown })?.proof ?? j]) as LedgerProof[];
      const mine = list.find((p) => p !== null && typeof p === "object" && p.artifact?.digestB64 === digestB64);
      if (mine) return checkBound(mine, bytes);
      lost = "the commit response carries no proof of these bytes";
    } else if (!opts.readBack || r.status < 500) {
      // A 4xx is a refusal: nothing was bound. Only a 5xx or a lost answer may hide a bind.
      throw new BoundaryError("refused", (r.json as { error?: string } | null)?.error ?? `bind refused (${r.status})`, r.status);
    }
  }
  if (opts.readBack) {
    const back = await call(t, `/api/proofs/${digestB64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`, { method: "GET" }).catch(() => null);
    const proof = (back?.status === 200 ? (back.json as { proofs?: Array<{ proof?: LedgerProof }> } | null)?.proofs?.[0]?.proof : undefined) ?? null;
    if (proof && proof.artifact?.digestB64 === digestB64) return checkBound(proof, bytes);
  }
  throw new BoundaryError("network", `the bind's answer was lost (${lost ?? `status ${r?.status}`}); it may have been bound, so it was not sent again`);
}

export interface AnchorFiles {
  files: Array<{ name: string; text: string }>;
  before: Side;
  after: Side;
}

/**
 * Both sides of a committed position with an ETHEREUM floor (or none), as
 * the site writes them into ethereum-anchors/. A Base-floored proof has no
 * anchors; its evidence is floorEvidenceFor's base-floor/. The BEFORE side is the proof's own signed floor: the
 * anchor the enclave chose when the SLOT was allocated (commit.slotAnchor),
 * asked for by the slot counter, so the witness beside the proof is the
 * header of the floor block and not of some later anchor that landed
 * between the slot and the commit. If the ledger's answer is not that
 * anchor, only the floor's witness is written.
 */
export async function anchorFilesFor(t: Transport, proof: BitGraphProof, askedAt: Date = new Date()): Promise<AnchorFiles> {
  const epochId = proof.commit.epochId ?? "";
  const counter = proof.commit.counter ?? "";
  const floor = signedFloorOf(proof);
  const signed = floor?.chain === "ethereum" ? floor : null;
  const [before, after] = await Promise.all([askSide(t, epochId, proof.commit.slotCounter ?? counter, "before"), askSide(t, epochId, counter, "after")]);
  if (signed !== null) {
    const got = (before.anchor?.commit as { anchor?: { blockHash?: string } } | undefined)?.anchor?.blockHash?.toLowerCase();
    if (got !== signed.blockHash.toLowerCase()) {
      before.anchor = null;
      before.witness = await fetchWitness(t, signed.blockNumber, signed.blockHash);
      before.state = before.witness ? "anchored" : before.state;
    }
  }
  const files: Array<{ name: string; text: string }> = [];
  for (const [side, got] of [["before", before], ["after", after]] as const) {
    if (got.anchor) files.push({ name: `anchor-${side}.json`, text: `${JSON.stringify(got.anchor, null, 2)}\n` });
    if (got.witness) files.push({ name: `anchor-${side}-witness.json`, text: `${JSON.stringify(got.witness, null, 2)}\n` });
  }
  const settled = (s: string) => s === "anchored" || s === "closed" || s === "none";
  if (!settled(before.state) || !settled(after.state)) {
    files.push({
      name: "anchors-status.json",
      text: `${JSON.stringify({
        version: "bitgraph-anchor-status/1",
        position: { epochId, counter },
        before: { state: before.state, note: before.note, askedAt: askedAt.toISOString() },
        after: { state: after.state, note: after.note, askedAt: askedAt.toISOString() },
      }, null, 2)}\n`,
    });
  }
  return { files, before, after };
}

/** Write a position's anchor files into its ethereum-anchors/ directory, dropping a stale status file first. */
export async function writeAnchorFiles(dir: string, anchors: AnchorFiles): Promise<void> {
  await remove(join(dir, "anchors-status.json"));
  for (const f of anchors.files) await writeBytes(join(dir, f.name), f.text);
}

// ── Base floors (enclave v10) ───────────────────────────────────────────────

/** bitgraph-audit's floor header file format, as its carrier unpacker writes base-floor/floor-header.json. */
export const FLOOR_HEADER_VERSION = "bitgraph-floor-header/1";

export interface FloorHeaderFile {
  version: typeof FLOOR_HEADER_VERSION;
  chain: "base";
  evmChainId: 8453;
  blockNumber: number;
  blockHash: string;
  blockTimestamp: number;
  /** The block header's RLP as 0x hex. The only evidence here; the other fields are for readers. */
  header: string;
}

/**
 * The header of the Base block a proof signs as its floor, from the site's
 * copy (GET /api/proofs/floor-header), believed only after checkFloorHeader:
 * keccak-256 to the signed hash, the signed number, the signed time, Base
 * mainnet's schedule. A failed read or a failed check is a note, never a file.
 */
export async function fetchBaseFloorHeader(t: Transport, signed: SignedFloor): Promise<{ file: FloorHeaderFile | null; note: string | null }> {
  if (signed.chain !== "base" || signed.blockTimestamp === undefined) return { file: null, note: "the proof does not sign a Base floor" };
  if (!onBaseSchedule(signed.blockNumber, signed.blockTimestamp)) return { file: null, note: `the signed time of Base block ${signed.blockNumber} is not Base mainnet's schedule for that block` };
  let r: { status: number; json: unknown };
  try {
    r = await call(t, `/api/proofs/floor-header?chain=base&block=${signed.blockNumber}&hash=${encodeURIComponent(signed.blockHash)}`, { method: "GET" });
  } catch (err) {
    return { file: null, note: `the request failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (r.status !== 200) return { file: null, note: `the site answered ${r.status}` };
  const header = (r.json as { header?: unknown } | null)?.header;
  const raw = typeof header === "string" ? evmHexToBytes(header) : null;
  if (raw === null) return { file: null, note: "the site's answer carries no header" };
  const checked = checkFloorHeader(signed, raw, "base");
  if (!checked.ok) return { file: null, note: `the site's header does not check: ${checked.reason}` };
  return {
    file: {
      version: FLOOR_HEADER_VERSION,
      chain: "base",
      evmChainId: 8453,
      blockNumber: checked.header.number,
      blockHash: checked.header.hash,
      blockTimestamp: checked.header.timestamp,
      header: (header as string).toLowerCase().startsWith("0x") ? (header as string).toLowerCase() : `0x${(header as string).toLowerCase()}`,
    },
    note: null,
  };
}

export interface FloorEvidence {
  /** The floor the proof signs, or null when it signs none. */
  floor: ExamSignedFloor | null;
  /** The directory beside proof.json the evidence goes in. */
  dir: typeof BASE_FLOOR_DIR | typeof ANCHOR_DIR;
  files: Array<{ name: string; text: string }>;
  /** Unix seconds from a checked header, or null when none is in hand. */
  time: number | null;
  /** Why no header is in hand, when none is. */
  note: string | null;
  /** The Ethereum sides, for an Ethereum floor (or none). Null for a Base floor: it has no anchors. */
  anchors: AnchorFiles | null;
}

/**
 * The floor's evidence for a committed proof, by the floor it signs. Base:
 * base-floor/floor-header.json, no anchors, no anchors-status. Ethereum (and
 * a proof that signs none): ethereum-anchors/, exactly as before.
 */
export async function floorEvidenceFor(t: Transport, proof: BitGraphProof, askedAt: Date = new Date()): Promise<FloorEvidence> {
  const floor = signedFloorOf(proof);
  if (floor?.chain === "base") {
    const got = await fetchBaseFloorHeader(t, floor);
    return {
      floor,
      dir: BASE_FLOOR_DIR,
      files: got.file ? [{ name: FLOOR_HEADER_FILE, text: `${JSON.stringify(got.file, null, 2)}\n` }] : [],
      time: got.file ? got.file.blockTimestamp : null,
      note: got.note,
      anchors: null,
    };
  }
  const anchors = await anchorFilesFor(t, proof, askedAt);
  const w = anchors.before.witness;
  const time = floor !== null && w !== null && w.blockNumber === floor.blockNumber && typeof w.headerRlpHex === "string" ? blockTimeFromHeader(w.headerRlpHex) : null;
  return { floor, dir: ANCHOR_DIR, files: anchors.files, time, note: null, anchors };
}

/** Write a unit's floor evidence into <unitDir>/base-floor/ or <unitDir>/ethereum-anchors/. A Base header not in hand leaves any earlier one in place. */
export async function writeFloorEvidence(unitDir: string, ev: FloorEvidence): Promise<void> {
  if (ev.anchors !== null) { await writeAnchorFiles(join(unitDir, ANCHOR_DIR), ev.anchors); return; }
  for (const f of ev.files) await writeBytes(join(unitDir, ev.dir, f.name), f.text);
}

/**
 * The proof page of a BitGraph: bitgraph.ing/proof/<digest, base64url>. A link
 * for people to follow; nothing in the folder's verification reads it.
 */
export function proofPageUrl(proof: BitGraphProof, baseUrl: string = DEFAULT_BASE_URL): string {
  const digest = proof.artifact.digestB64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${baseUrl.replace(/\/+$/, "")}/proof/${digest}`;
}

export interface CeilingEvidence {
  /** The sidecar, already checked against the proof offline, or null when none is in hand. */
  sidecar: CeilingSidecar | null;
  /** Why none is in hand: not written yet, a failed read, or a file that does not check. */
  note: string | null;
}

/**
 * A committed proof's Base ceiling (bitgraph-ceiling/1) from the site's copy
 * (GET /api/ceilings/<proofHash>), kept only when verifyCeiling passes offline
 * against this proof and BitGraph's published writer. The writer posts it some
 * seconds after the commit, so a 404 soon after is expected: a note, not an error.
 */
export async function fetchCeiling(t: Transport, proof: BitGraphProof): Promise<CeilingEvidence> {
  const hash = (proof as { proofHash?: string }).proofHash;
  if (typeof hash !== "string" || hash.length === 0) return { sidecar: null, note: "the proof carries no proofHash" };
  let r: { status: number; json: unknown };
  try {
    r = await call(t, `/api/ceilings/${encodeURIComponent(hash)}`, { method: "GET" });
  } catch (err) {
    return { sidecar: null, note: `the request failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (r.status === 404) return { sidecar: null, note: "the ceiling has not been written yet" };
  if (r.status !== 200 || r.json === null || typeof r.json !== "object") return { sidecar: null, note: `the site answered ${r.status}` };
  const sidecar = r.json as CeilingSidecar;
  if (sidecar.status === "pending" || sidecar.anchor === null) return { sidecar: null, note: "the ceiling has not been written yet" };
  const checked = await verifyCeiling(proof, sidecar, { writerAddress: BITGRAPH_CEILING_WRITER, chainId: BASE_MAINNET_CHAIN_ID, proofAlreadyVerified: true });
  if (!checked.ok) return { sidecar: null, note: `the site's ceiling does not check: ${checked.reason ?? "invalid"}` };
  return { sidecar, note: null };
}

/** Write a unit's ceiling into <unitDir>/base-ceiling/ceiling.json. None in hand leaves any earlier one in place. */
export async function writeCeiling(unitDir: string, ev: CeilingEvidence): Promise<void> {
  if (ev.sidecar !== null) await writeBytes(join(unitDir, CEILING_DIR, CEILING_FILE), `${JSON.stringify(ev.sidecar, null, 2)}\n`);
}
