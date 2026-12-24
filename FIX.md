# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Conxa no longer mixes up which step its "can this be undone" answers belong to — 2026-12-24**
While building a workflow, the AI is asked which steps can be undone. It sometimes numbered the steps wrongly, so its answers landed on the wrong ones, and a harmless "Done" button on a calendar blocked approval. Now each answer must clearly belong to its own step, and Conxa asks once more when one is missing. An answer that cannot be matched counts as "cannot be undone", so a real send or delete is never treated as harmless by mistake. Workflows blocked by this need to be built again.
— 2026-12-24

**The flight search retest found one more block — 2026-12-24**
The two earlier wrong stops did not come back and the test passed. Approving was then blocked, because Conxa wrongly thought closing the calendar could not be undone and asked for proof. This is logged to be fixed; nothing changed in the product yet.
— 2026-12-24

**Two wrong stops in the flight search are fixed — 2026-12-24**
The flight search stopped after "Search" because Conxa had learned a harmless "Page loaded." notice as an error message. It now ignores such notices when the recorded step simply opened the next page. It also gave up on the calendar's "Done" button when a slow page had not yet shown the chosen date on it; now it waits up to 20 seconds and still presses only when the right date is there. The flight search must be built again before it is tested.
— 2026-12-24

**Finding an old email and a renamed form answer both passed their tests — 2026-12-24**
Conxa found one message among a hundred and saved its attached file correctly three times. When a form answer was renamed, it asked a watching person and stopped safely when nobody was watching. One customer-records test still waits because the site signed us out.
— 2026-12-24

**The steps for building the automatic bug fixer are written — 2026-12-24**
The owner agreed to the design, using a mailbox made only for testing. The building steps are now written down for review. Nothing is built yet.
— 2026-12-24

**A renamed choice now asks you, and a typed flight address opens the flight page — 2026-12-24**
When a form's answer was renamed, a run you were watching stopped without asking which answer to pick. Now it shows you the answers it sees and lets you choose one or stop. A flight search typed on the Google page used to start on a one-time sign-in address and asked for a secret nobody had; it now opens the address you typed. The check that refuses private links, such as an invitation, now looks at the page the workflow really starts on.
— 2026-12-24

**Two more safety checks after the review — 2026-12-24**

When a recording's first action happens inside a box embedded in a page, Conxa now also checks the address of the page around it, so a private invitation or reset link there still stops the build. When a run finds several equally likely choices in a row that depends on what the person typed, it no longer names the choice from the recording in its question, because that would be the wrong item for this run; it stops instead.

— 2026-12-24
