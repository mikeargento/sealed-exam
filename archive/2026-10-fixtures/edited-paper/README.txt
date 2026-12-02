The sealed exam

Earlier design. Each proof in this folder signs a floor block on Base (base-floor/ beside it where carried), a design BitGraph no longer uses. The verifier checks those floors only from the headers in this folder, labels them "earlier design", and fetches nothing. The Base ceilings here (base-ceiling/) are the same earlier design: reported as present and not checked unless asked (exam verify --check-ceiling). Everything below is as recorded.

These exact questions could not have existed before BitGraph #117 began.
BitGraph #117 began after Base block 52276410.

Paper: BitGraph #117, https://bitgraph.ing/proof/yOD0G-geGhZ5FJAN1uBfOGbpI_csu1dC0cEPXsplOK0; not before Base block 52276410.
Answers: BitGraph #119, https://bitgraph.ing/proof/Prbag9S4RCqVPLJncdSl_EfDQndPZu-Ypm2StiuLyUA; not before Base block 52276421.

Proves: the exact question instances were derived from the position commitment, a value that did not exist until the enclave opened the paper's position, so the questions did not exist before that position; the position opened after its floor block, so they were not in any training set frozen before that block; the paper's digest spent that position; the answer sheet names the paper and sits at a later position on the same chain; where a unit's base-ceiling/ is in the folder, it existed by that Base block.

Does not prove: that the template families are unfamiliar to the model; that the model worked alone, without tools, or quickly; that the answers came from the model the sheet names.

What is here:
  bank/      bank.json (the public item bank, recorded once as a BitGraph: proof.json), generator.tar (its generator source)
  paper/     paper.json (the questions), new-file/paper.fused.json (the committed bytes: paper.json + a 48-byte trailer carrying the position commitment), proof.json, base-floor/ (the header of the Base block the proof signs as its floor), base-ceiling/ (its Base ceiling)
  answers/   answers.json (the model's answers, naming the fused paper by digest), proof.json, base-floor/ (the header of the Base block the proof signs as its floor), base-ceiling/ (its Base ceiling)
  raw/       one file per question: the request sent and the reply received, verbatim

To check it, offline: `node verifier/exam.mjs verify <this folder>` from the package this came in, or `exam verify <this folder>` from @mikeargento/exam-cli (the tarballs in packages/). Or drop the folder on bitgraph.ing.
Spec: @mikeargento/exam-core SPEC.md.
