The sealed exam

Earlier design. answers/base-ceiling/ in this folder is a Base ceiling, from a design BitGraph no longer uses. It is not part of the claim: the verifier reports it as present and not checked, and the verdict does not depend on it (exam verify --check-ceiling checks it offline from the file). No blockchain is needed to check this folder. Everything below is as recorded.

These exact questions could not have existed before BitGraph #102 was bound.

A, the request (its nonce made the paper): BitGraph #102, https://bitgraph.ing/proof/G_pjZcvmt1vFvpnryeLOz1oU-oh4YbtidaJZetxDaqk
B, the answers: BitGraph #104, https://bitgraph.ing/proof/DMtRKRoPudd_-dUuNwlLichD7_rTjN2ydXsGsjAthpI

Proves: every question is derived from BitGraph A's nonce, which the enclave drew and bound in one atomic action and nobody could see before A existed, so the exact questions did not exist before A, and no training set frozen before A was bound contains them; A's request named the bank, so the bank was fixed before that nonce; BitGraph B bound the answer sheet, which names the paper and A, at a later count in the same epoch; both proofs carry an AWS Nitro attestation of a published BitGraph enclave image; where answers/base-ceiling/ is in the folder, the answers existed by that Base block.

Does not prove: that the template families are unfamiliar to the model; that the model worked alone, without tools, or quickly; that the answers came from the model the sheet names.

What is here:
  request/   request.json (this sitting's request, naming the bank by digest: BitGraph A's bytes), proof.json (A)
  bank/      bank.json (the public item bank), generator.tar (its generator source)
  paper/     paper.json (the 20 questions, derived from A's nonce and the bank; anyone re-derives it, so it is not bound itself)
  answers/   answers.json (the model's answers, naming the paper's digest and A's proof hash: BitGraph B's bytes), proof.json (B), base-ceiling/ (B's Base ceiling)
  raw/       one file per question: the request sent and the reply received, verbatim

To check it, offline: `node verifier/exam.mjs verify <this folder>` from the package this came in, or `exam verify <this folder>` from @mikeargento/exam-cli. Or drop the folder on bitgraph.ing.
Spec: @mikeargento/exam-core SPEC.md.
