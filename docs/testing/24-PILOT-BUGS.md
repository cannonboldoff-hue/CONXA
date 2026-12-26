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
