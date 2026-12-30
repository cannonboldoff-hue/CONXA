# Conxa docs

Start here. Everything outside `archive/` describes Conxa as it is today. If a doc and the code disagree, the code is right and the doc is a bug: fix it.

## What to read

| Question | Doc |
|---|---|
| What is Conxa, who pays, why? | [`PRD.md`](PRD.md) |
| How does a part work inside? | [`TRD.md`](TRD.md), index of [`trd/`](trd/) |
| What does a record, endpoint or namespace look like? | [`Backend-Schema.md`](Backend-Schema.md), index of [`schema/`](schema/) |
| What happens end to end for a person? | [`App-Flow.md`](App-Flow.md) |
| What is on a screen? | [`UI-UX-Brief.md`](UI-UX-Brief.md) |
| What does the model on the computer do? | [`Local-Model.md`](Local-Model.md) |
| How do sign-in and updates work? | [`Auth-and-Updater.md`](Auth-and-Updater.md) |
| What can the admin control, and what is recorded? | [`Audit-and-Control.md`](Audit-and-Control.md) |
| Which security gaps are open? | [`Security.md`](Security.md) |
| What do plans cost, and what do they cost us? | [`cost_model.md`](cost_model.md) |
| How do we test, and what is the pilot gate? | [`testing/`](testing/README.md) |
| Pitch deck, investor answers, lead research | [`business/`](business/) |
| Filming and editing plans for the videos | [`prompts/`](prompts/) |
| Artifacts still in use | [`artifacts/`](artifacts/) |
| Why something was decided, old plans, old reports | [`archive/`](archive/README.md) |

In the repository root: `TODO.md` (backlog), `Done.md` (finished items), `BUGS.md` (open bugs), `FIX.md` (what changed today, in plain words), `SHIP-GUIDE.md` (releases).

## Rules

1. **One subject, one place.** Before writing, find the section that covers it and change that. Link instead of repeating.
2. **Say what is true now.** No "added on", "was removed", "previously" or dated addenda. Git and `Done.md` keep the history.
3. **Removed from the product means removed from the docs**, in the same change.
4. **Section numbers in `trd/`, `schema/` and `Security.md` are fixed.** Code comments cite them.
5. **Plans, prompts, findings and reports are temporary.** When the work ends, move the file to `archive/`. A new one goes in `testing/` (tests) or `archive/plans/` (once finished), never in this folder.
6. **Keep a file under about 60 KB.** Split a longer one by section.
7. `PRD.md` changes only when the company's strategy changes.
