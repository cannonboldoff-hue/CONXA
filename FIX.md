# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The coding assistant asks for a second opinion only on hard jobs — 2026-12-20**

The assistant that builds Conxa was asking a stronger reviewer about almost every request, which is slow and costs more. It now does that only when a job is difficult. Nothing changes in the app you use.
— 2026-12-20

**Signing in while recording now teaches Conxa what signed in looks like — 2026-12-20**

When you signed in during a recording, Conxa only studied the site’s sign-in page, not the page you reached afterwards. On sites like HubSpot it learned nothing, so a later run could sit waiting even after you had signed in. It now studies the first page you reach after signing in, one for each website, so two sign-ins in one recording both count. It also does this for sites you had already connected, so recording again is enough and there is no extra button to press.
— 2026-12-20

**“No, just go ahead” now means it — 2026-12-20**

You could tell Conxa not to ask before a step that can’t be undone, and it still asked whenever you were watching the run. Now it goes ahead on that step, for everyone who runs the workflow. Rebuild and approve a workflow once for this to apply.
— 2026-12-20

**A run now asks you to sign in instead of failing — 2026-12-20**

Conxa could think you were signed in to a site for running because you had signed in while building, then fail halfway on the site's sign-in page. Now it asks you to sign in first, and it recognises the sign-in page even when the site moves you to a slightly different web address. Rebuild a workflow once to get the second part.
— 2026-12-20

**One website no longer shows up as two sign-ins — 2026-12-20**

Some sites, like HubSpot, send you to a second web address while you sign in, and Conxa listed each address as a separate app to sign in to. Now one website is one entry. Sign-in lists are shorter and you are not asked twice.
— 2026-12-20

**Signing in while building no longer signs you in for running — 2026-12-20**

Approving a workflow quietly copied every sign-in you had used while building into the place your runs use. Now the two stay apart, so your first run asks you to sign in once. Sign-ins you made only for running are no longer at risk of being replaced.
— 2026-12-20

**A hint under a box is no longer taken for the app saying no — 2026-12-20**

A test that failed on a form with a small hint such as “Must be 10 characters” was reported as the website rejecting your value. Now only a real message from the website about that value counts. The button to fix the step by hand also stays on that card.

— 2026-12-20

**One AI model for everything — 2026-12-20**

Conxa still carried settings for a separate text-only AI and a separate picture-reading AI, although it uses one AI that does both. Those leftovers are gone, and a company connecting its own AI now enters just one model name. This makes setup simpler and means screenshots always reach an AI that can see them.
— 2026-12-20
