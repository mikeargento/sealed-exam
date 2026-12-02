# The sealed exam: derivation spec (`exam/2`, bank `exam-bank/1`)

Everything a verifier needs to re-derive a paper from a proof, in any language. Nothing here
depends on a library whose output could move, and nothing here reads a blockchain. Section 7
keeps `exam/1`, the derivation of the archived folders made before 2026-10-18 (an earlier design).

## 1. Inputs

- **nonce** (32 bytes): BitGraph A's `commit.nonceB64`, decoded. A is the bind of the sitting's
  request, which names the bank by digest (section 6): the enclave drew the nonce at count
  `commit.slotCounter` and bound the request's digest at `commit.counter` = `slotCounter + 1` in one
  atomic action (`commit.atomic: true`), so the nonce appears for the first time in A's proof.
- **bankDigest** (32 bytes): `bank.json`'s `bankDigestB64` decoded. Recomputed as
  SHA-256 of the canonical JSON of `bank.json` with the `bankDigestB64` member removed, where
  `generatorTarDigestB64` inside it is SHA-256 of the generator source archive (section 5).

Canonical JSON everywhere: object keys sorted lexicographically at every level, no whitespace,
UTF-8, `undefined` members dropped (the verify package's `canonicalize`).

## 2. Seed

```
seed = SHA-256( "exam/2" || 0x00 || nonce || 0x00 || bankDigest )
```
(`"exam/2"` is six ASCII bytes; 32 + 1 + 32 + 1 + 32 = 72 bytes of preimage after the label.)

Vector (nonce = `000102…1e1f`, the 32 bytes 0x00 through 0x1f; bankDigest =
`/VEJoBwdHB4yZlPWNOg1IPVAMJiTAO8l7qoUmGIdBpg=`, the shipped bank), checked against Python's `hashlib`:

```
seed                    = a37caf6c123b69041c8dd1e83ef553e69c06345e7fca28405c7c81c8ef8e4834
SHA-256(paper, base64)  = mSA9U+0PzhFmzO8/q/2z2309MKmsdF8qK+5EGjrn/nI=
```

## 3. DRBG

HMAC_DRBG with SHA-256, NIST SP 800-90A Rev. 1 section 10.1.2, `outlen` = 32:

- **Instantiate** with `seed_material = seed` (entropy input; no nonce, no personalization string):
  `Key = 0x00 × 32`, `V = 0x01 × 32`, then `Update(seed_material)`.
- **Update(data)**: `Key = HMAC(Key, V || 0x00 || data)`; `V = HMAC(Key, V)`; if `data` is
  non-empty: `Key = HMAC(Key, V || 0x01 || data)`; `V = HMAC(Key, V)`.
- **Generate(n)**, no additional input: `temp = ""`; while `len(temp) < n`: `V = HMAC(Key, V)`;
  `temp = temp || V`; return the leftmost `n` bytes of `temp`; then `Update()` with empty data.
- Never reseeded. The exam draws far fewer than 2^48 times.

Vectors (seed = `000102…1e1f`, the 32 bytes 0x00 through 0x1f), three successive Generate calls,
checked against an independent implementation (npm `hmac-drbg` 1.0.1):

```
Generate(32) = 3226437dd9f98b17591aad731383303213439f64d029a5764e84e36256ddeb79
Generate(4)  = 68ddf0df
Generate(48) = 8a3ac94197d7576989f911850eadca78d9f2542fbfd6d73f340260e38435315a86f2ed71db4a739f6c86a7c3ea4c9128
```

## 4. The draw

The bank's random interface is one function, `u32()`: **one `Generate(4)` call, read as a big-endian
unsigned 32-bit integer**. Everything else is built on it:

- `int(n)`: uniform in `[0, n)` by rejection: `limit = 2^32 − (2^32 mod n)`; draw `x = u32()`
  until `x < limit`; return `x mod n`.
- `between(lo, hi)` = `lo + int(hi − lo + 1)`.
- `pick(list)` = `list[int(len)]`.
- `shuffle(list)`: Fisher–Yates over a copy, `for i = len−1 down to 1: j = int(i+1); swap(i, j)`.
- `bigDigits(d)`: the first digit `between(1, 9)`, then `d − 1` digits `int(10)`, as a decimal integer.

Paper (`k` = 20, `perFamily` = 4, families in bank order `arith, logic, strings, spec, order`):

```
remaining[f] = perFamily for every family
for q = 1 .. k:
    candidates = families with remaining > 0, in bank order
    family     = candidates[ int(len(candidates)) ]
    remaining[family] -= 1
    (prompt, canonical) = family.generate(rng)      # the SAME stream, no reseeding between questions
    questions[q] = { id: q, family: family.id, prompt }
```

Each family's `generate` is the code in `src/families/*.ts` of `@mikeargento/exam-bank`, whose
bytes are in the generator archive the bank digest covers. The paper, `paper/paper.json`, is the
canonical JSON of

```json
{ "version": "exam-paper/2", "bankDigestB64": "...", "nonceB64": "<A's commit.nonceB64>", "k": 20,
  "questions": [ { "id": 1, "family": "arith", "prompt": "..." }, ... ] }
```

The canonical answers come out of the same draw and are not in the paper. Grading re-runs the draw.

## 5. The generator archive

A ustar archive of every `src/**/*.ts` file of `@mikeargento/exam-bank` except `src/__tests__/`,
entries sorted by path (byte order), each header with mode `0644`, uid `0`, gid `0`, mtime `0`,
typeflag `0`, magic `ustar\0` version `00`, no prefix, no PAX; content padded to 512 bytes; two
zero blocks at the end. `generatorTarDigestB64` = SHA-256 of the whole archive.

## 6. The two BitGraphs

Both are binds made through `POST /api/commit` (`{"digests":[{"digestB64","hashAlg":"sha256"}],
"chainId":"bitgraph:main"}`): the request carries the digest only. Both are checked with
`verifyAttested` from `@mikeargento/bitgraph-verify` against their bytes: the Ed25519 signature
over the signed body, the nonce record and its binding (`slotHashB64`), the atomic form
(`commit.atomic` is true and `counter = slotCounter + 1`; a proof without it is refused), the AWS
Nitro attestation (certificate chain to the AWS root at the document's own instant, `user_data` =
SHA-256 of the full signed body), and a PCR0 among BitGraph's published images.

- **A** binds `request/request.json`, the canonical JSON of

  ```json
  { "version": "exam-request/1", "bankDigestB64": "<the bank's bankDigestB64>", "sitting": "<a fresh UUID>",
    "asks": "Twenty questions from the named bank, derived from this BitGraph's nonce (exam/2) once it is bound." }
  ```

  `artifact.digestB64` = SHA-256 of those bytes; the sitting id makes them, and so A's digest, unique
  to the sitting. `bankDigestB64` must equal `bank/bank.json`'s. Its nonce is section 1's input.
- **B** binds `answers/answers.json`, the canonical JSON of

  ```json
  { "version": "exam-answers/2", "paperDigestB64": "<SHA-256 of paper/paper.json>",
    "a": { "proofHash": "<A's proof hash>", "epochId": "...", "counter": "..." },
    "model": { "provider": "...", "id": "...", "reportedVersion": "..." }, "raw": "carried",
    "answers": [ { "id": 1, "answer": "...", "rawDigestB64": "<SHA-256 of raw/q01.json>" }, ... ] }
  ```

  A's proof hash is `computeProofHash` (bitgraph-verify) over A's proof without the ledger's
  `proofHash` member; where A carries one, it must be equal.
- **Order**: A and B carry the same `commit.epochId` and `commit.chainId`, and B's
  `commit.slotCounter` (its nonce's count) is greater than A's `commit.counter`. Counts do not
  compare across epochs: a pair in two epochs is undetermined, not false.
- **Time**: no blockchain is involved. The time each BitGraph shows is the AWS-attested time in its
  attestation document, printed with that root ("by the AWS Nitro attestation's signed clock").
- **Earlier design: the Base ceiling.** Sittings up to 24 October 2026 bound B with `"ceiling": true`
  beside the digests, and carry `answers/base-ceiling/ceiling.json` (bitgraph-ceiling/1): a Base
  transaction carrying B's proof hash. It is not part of the claim. A verifier reports it as
  present and not checked, and the verdict does not depend on it. On request
  (`exam verify --check-ceiling`) it is checked offline with `verifyCeiling` from the file, and
  prints as "existed by Base block M (header time T)".

## 7. `exam/1`: the archived folders (before 2026-10-18, an earlier design)

The September and 7 October 2026 sittings derived the paper from a held position's commitment,
not from a nonce, and each proof signed a floor block on a blockchain. Everything above holds with
these differences. A verifier labels the floor checks below "earlier design" and reads them only
from the headers carried in the folder.

- **Input**: `commitment = SHA-256("bitgraph-fuse/1" || 0x00 || slotRecordHash || nonce)`, where
  `slotRecordHash` is SHA-256 of the canonical JSON of the paper proof's slot record without
  `signatureB64` and `nonce` is that record's `nonceB64` decoded (bitgraph-verify's
  `computeSlotCommitment`).
- **Seed**: `SHA-256("exam/1" || 0x00 || commitment || 0x00 || bankDigest)`.
- **Paper**: `exam-paper/1`, with `commitmentB64` in place of `nonceB64`. It was committed under
  placement `trailer/1`: the paper's canonical JSON followed by the 48-byte trailer
  `"BGFUSE01" || 0x00 × 8 || commitment`, whose SHA-256 is the paper proof's `artifact.digestB64`;
  `attribution` is `{ name: "bitgraph-fuse/1", title: "trailer/1", message: <SHA-256 of the paper JSON, base64> }`.
- **Answers**: `exam-answers/1`, with no `a` member; `paperDigestB64` names the trailered bytes.
  Its `commit.counter` exceeds the paper's on the same `epochId` and `chainId`.
- **Floors** (earlier design): each proof signs one floor, read with `signedFloorOf`. Base (from 2026-10-07):
  `commit.slotFloor { chain: "base", evmChainId: 8453, blockNumber, blockHash, blockTimestamp }`,
  checked against `base-floor/floor-header.json` (`bitgraph-floor-header/1`: keccak-256 of the header
  is `blockHash`, its number and time are the signed ones, the time is Base mainnet's schedule
  `1686789347 + 2 × blockNumber`, and it is stated only when not after the attestation's own time).
  Ethereum (enclave v7 to v9): `commit.slotAnchor { counter, blockNumber, blockHash }`, checked
  against `ethereum-anchors/anchor-before-witness.json`, whose header must keccak-256 to `blockHash`;
  the header's 12th RLP field is the block timestamp.
