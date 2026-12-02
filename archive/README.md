# archive/

Earlier sittings and their fixtures, kept as they were recorded. Nothing in a sitting's proofs,
answers or papers has been changed; each folder's README.txt carries one added paragraph that labels
its chain parts "earlier design".

BitGraph uses no blockchain. A receipt is checked offline against its AWS Nitro attestation and the
published enclave measurement, and the time it shows is the AWS-attested time in that attestation.
The parts of these folders that point at a chain belong to earlier designs:

| Folder | Form | Chain parts (earlier design) |
|---|---|---|
| `2026-09-sittings/`, `2026-09-fixtures/` | fused (`exam/1`) | Ethereum floor blocks: `ethereum-anchors/` beside each proof |
| `2026-10-sittings/`, `2026-10-fixtures/` | fused (`exam/1`) | Base floor blocks (`base-floor/`) and Base ceilings (`base-ceiling/`) |
| `2026-10-19-sitting/` | two BitGraphs (`exam/2`) | B's Base ceiling: `answers/base-ceiling/` |

The `bank/` of each fused sitting also carries `ethereum-anchors/`, the Ethereum anchor evidence of
the bank's own BitGraph from September 2026. Nothing reads it.

How the verifier treats them:

- **Floor blocks** of the fused form are what those sittings' claims were made on, so they are
  still checked, only from the block headers carried in the folder, with each line labeled
  "earlier design". Nothing is fetched.
- **Base ceilings** are not part of any claim. By default they are reported as present and not
  checked, and no verdict depends on them. `exam verify <folder> --check-ceiling` checks them
  offline from the file.

## The archive suite

`tests/` and `test-fixtures/` hold the tests of these earlier designs. They are not part of the
default `npm test`, which reads no chain. Run them from the repository root:

```bash
npm run test:archive
```

The suite checks every fused fixture against its `FIXTURE.txt`, every archived sitting against the
verdict and score its `.console.txt` recorded (with and without its ceilings checked), the floor
step on both chains, and the Base ceilings of the current demo and its fixtures. Every chain fact
it uses is read from a file; the network is shut for the process.
