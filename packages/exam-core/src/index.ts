// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * @mikeargento/exam-core: the seed, the DRBG, the paper, and the two
 * BitGraphs. SPEC.md restates the derivation with vectors so anyone can
 * re-instantiate it in any language.
 */
export { HmacDrbg } from "./drbg.js";
export { EXAM_DOMAIN, EXAM_DOMAIN_2, deriveSeed, DrbgRng, type ExamDomain } from "./seed.js";
export { PAPER_VERSION, PAPER_VERSION_2, derivePaper, derivePaperFromNonce, familiesOf, isPaper, isPaper2, b64, fromB64, REQUEST_VERSION, makeRequest, isRequest, type ExamRequest, type Paper, type Paper2, type PaperQuestion, type DerivedPaper } from "./paper.js";
export { blockTimeFromHeader, headerHash, hexToBytes, bytesToHex0x, formatUtc } from "./rlp.js";
export { FOLDER_SUFFIX, ANCHOR_DIR, BASE_FLOOR_DIR, FLOOR_HEADER_FILE, CEILING_DIR, CEILING_FILE, paths, writeBytes, writeJson, readBytes, readJson, remove } from "./folder.js";
export {
  CHAIN, DEFAULT_BASE_URL, BoundaryError, bind, checkBound, proofHashOf,
  fetchWitness, askSide, signedFloorOf, anchorFilesFor, writeAnchorFiles,
  FLOOR_HEADER_VERSION, fetchBaseFloorHeader, floorEvidenceFor, writeFloorEvidence, proofPageUrl, fetchCeiling, writeCeiling,
  type Transport, type Side, type AnchorFiles, type Bound, type LedgerProof,
  type ExamSignedFloor, type FloorHeaderFile, type FloorEvidence, type CeilingEvidence,
} from "./boundary.js";
export { CLAIM, CLAIM_2, CLAIM_PARAGRAPH, bitgraphName, blockName, type FloorChain } from "./claim.js";
