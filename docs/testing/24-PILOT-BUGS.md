# Pilot bugs

One entry per bug, newest first. Steps: `23-PILOT-BUG-FIXING.md`. Copy the blank entry. Never write a customer's name or data here.

## Blank entry

### PB-000: one line in plain words
- **Reported:** date, by which role, how (report email, channel, audit)
- **Versions:** workflow, app, engine
- **Where it broke:** their site / run engine / app, recorder or compiler / cloud
- **Damage:** what was wrong on their site; what was rolled back or paused, and when
- **Saved test:** file and test name; seen failing on
- **Cause and fix:**
- **Reviewed by:**
- **All checks:** result of `python scripts/check_all.py`
- **Shipped:** version, and result of `python scripts/check_live.py`
- **Confirmed by the pilot:** date
- **Status:** open / shipped / closed

### PB-001: the guide did not show on the first open
- **Reported:** 2026-12-27, by an app user, report a bug (Submitted 2026-12-27T10:19:04Z)
- **Versions:** app not given; 1.2.31 was published 8 minutes before the report (10:11Z), 1.2.30 shows no welcome to someone whose company already has groups
- **Where it broke:** app
- **Damage:** none; nothing to roll back or pause
- **Saved test:** `conxa-builder/electron/test/tour.test.mjs`, "who is welcomed"; seen failing on 2026-12-27
- **Cause and fix:** the welcome was hidden on any computer that had run Conxa before. Owner: offer the tour after an update too. That rule is removed
- **Reviewed by:** not done
- **All checks:** `check_all.py` not run; welcome test, type check and lint only
- **Shipped:** not shipped
- **Confirmed by the pilot:** no
- **Status:** open

### PB-002: practice test failed at the product list, then the guide froze; attach opened the install folder
- **Reported:** 2026-12-27, two screenshots from a second computer
- **Versions:** not given
- **Where it broke:** app
- **Damage:** none (practice site)
- **Saved test:** `test/tour.test.mjs`, "a failed test never leaves the guide stuck", seen failing. None for the other two
- **Cause and fix:** frozen guide: it waited only for Approve; it now offers to leave. Attach window: no start folder was set; now Downloads. **Failed step: cause not found, not fixed.** Seen: the recorder names a list inside its label with all its option words; a stand-in page still passes. Needs the card's Technical details
- **Reviewed by:** not done
- **All checks:** `check_all.py` not run
- **Shipped:** not shipped
- **Confirmed by the pilot:** no
- **Status:** open

## Practice run, 2026-12-25

### PB-000: the site renamed a button (made up)
- **Reported:** practice; no email was sent
- **Where it broke:** their site changed
- **Damage:** none. The run stops and never presses the button now in its place
- **Saved test:** `runtime/test/unit/test_pilot_bugs.js`, "PB-000", on `fixtures/pilot/PB-000-renamed-button.html`
- **Cause and fix:** "Submit return" became "File this return"; the step is pointed at the new name
- **Reviewed by:** not done (practice)
- **All checks:** every suite passed on 2026-12-25, over two runs of `check_all.py` parts (the typing tests failed on a busy computer and now get their own turn); not yet one ALL PASS from a single run
- **Shipped:** not shipped (practice). `check_live.py` could not finish: the live cloud did not answer
- **Confirmed by the pilot:** not done (practice)
- **Status:** practice only
