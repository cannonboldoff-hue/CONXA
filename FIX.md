# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The steps for building the automatic bug fixer are written — 2026-12-24**
The owner agreed to the design, using a mailbox made only for testing. The building steps are now written down for review. Nothing is built yet.
— 2026-12-24

**A renamed choice now asks you, and a typed flight address opens the flight page — 2026-12-24**
When a form's answer was renamed, a run you were watching stopped without asking which answer to pick. Now it shows you the answers it sees and lets you choose one or stop. A flight search typed on the Google page used to start on a one-time sign-in address and asked for a secret nobody had; it now opens the address you typed. The check that refuses private links, such as an invitation, now looks at the page the workflow really starts on.
— 2026-12-24

**Two more safety checks after the review — 2026-12-24**

When a recording's first action happens inside a box embedded in a page, Conxa now also checks the address of the page around it, so a private invitation or reset link there still stops the build. When a run finds several equally likely choices in a row that depends on what the person typed, it no longer names the choice from the recording in its question, because that would be the wrong item for this run; it stops instead.

— 2026-12-24
