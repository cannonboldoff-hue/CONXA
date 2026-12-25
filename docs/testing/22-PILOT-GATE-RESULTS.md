# Pilot Gate results

Cases and rules: `21-PILOT-GATE.md`. Every result below is a **dev rehearsal** (dev stack, not the released installer), never a gate PASS. Odoo cases are on hold.

| ID | Date | Build | Verdict | Evidence | Bug ID |
|---|---|---|---|---|---|
| S1 | 2026-12-25 | d6e2f8f3 (dev rehearsal) | **FAIL** | Test failed at "Click Complete NAV Report"; never approved or run; no file saved | PG-01, PG-02 |
| S1 | 2026-12-25 | b043afc0 (dev rehearsal, retest) | **PASS** (file), focus taken once | Saved file byte-identical to a direct AMFI download (1,542,579 bytes, sha256 `d330fbf2…`); no recovery or AI; mouse never moved | PG-03 |
| S1 | 2026-12-25 | 4f8b53d3 (dev rehearsal, PG-03 focus retest) | **NOT RUN**: run never pressed, PG-03 still not retested in the app | My workflows showed no list and no Search box for over 180 s after a fresh dev start; the script stopped there. The list was on screen a little later | PG-06 (slow list) |
| S1 | 2026-12-25 | 4f8b53d3 (dev rehearsal, PG-03 retest) | **PASS**, focus never taken | Other app stayed in front for the whole run (no focus line in its log; 2 mouse lines of 2 px in the first 4 s); saved file byte-identical to a direct download (1,542,567 bytes, sha256 `d6fcb9bb…`); list ready in 2 s; no recovery or AI | |
| S2 | 2026-12-25 | 4f8b53d3 (dev rehearsal) | **FAIL** (could not finish) | "Dates I give each time" was chosen; the chat then said no change could be prepared and both dates stayed fixed. Test "couldn't run". Never approved or run; no date range input, so the 3 inputs were not tried | PG-07 |
| S2 | 2026-12-25 | 4f8b53d3 (dev rehearsal, second batch) | **FAIL** (no download possible); search part right 3/3 | Test stops at the PDF's new tab (PG-08). With the PDF steps removed by chat: 3 runs (Reliance, Infosys, Asian Paints, 3 date ranges) each showed the right company and dates on BSE | PG-08, PG-09, PG-10 |

## S2: BSE announcements

Workflow `QA-PG-S2 BSE announcements 20261225054224` (draft 6, left in the dev app). Scripts `tools/pilot/S2.mjs` and `bse.mjs` (what BSE itself shows, for the byte compare).

Recorded: Reset (the deliberate wrong click), From and To days picked from the calendar, "Wipr0" corrected to "Wipro", the suggestion, Submit, the newest announcement's PDF. The recording saw the download.

**PG-07:** asked "The recording searched 1 to 20 December 2026. Which dates should it use each time?", answered "Dates I give each time". After the build the chat said: "The note about dates: no change could be prepared for it", and both date steps use fixed dates. The only input was the company. Ticking From date and To date under "Which of these are different every time?" did not change that. It then asked "Is ... always 24 days before today?" about the two fixed dates.

**Test:** "The test couldn't run", after 1 min 46 s: "The test browser isn't showing the page at its normal size". The window was on screen when looked at afterwards; why is not known. Not run again.

**Script's own share (not product faults):** the script answered "Always this one" for the company suggestion and the PDF, "Always picks the same suggestion", and "Always the date you picked". A person wanting other companies would answer differently, so the draft is not fit to run as it is. PG-07 had already happened before the last of these.

**Two earlier starts, both thrown away before building:** a wrong button name in the script; then typed dates, which the BSE page itself loses (clicking a date box moves focus into the calendar, and the next typing lands in "To date"; same in plain Chromium).

BSE's terms: a web search found no clause against automated use; the terms page itself was not read.

**PG-06 (seen once, dev app only):** after the stack started, My workflows took more than 3 minutes to show the list. This dev app holds over 200 test workflows; not measured on a small account. The page shows only grey bars meanwhile. In the same attempt, VS Code (not Conxa) took focus 3 s in and the mouse was moving, so someone was using the computer.

### Second batch (same build)

Workflow `QA-PG-S2 BSE announcements 20261225055511` (approved, not released). The date question was worded "Which dates should the search cover each time?" this time; "A range I give each time" gave From date and To date boxes, so **PG-07 did not recur** (it depends on the build's wording). Company and attachment were answered "Different every time".

- **PG-08:** the test stops at "Click the PDF link" / the new tab: "The test browser isn't showing the page at its normal size ... If Build Studio's window is minimized". The window was not minimized. Log: `fault_detected page_size`, `live [806,702,1.25]` at step 10 (`tab_open`), where 1280 wide is required; same in both S2 drafts. The tab holds a PDF. So a click that opens a PDF in a new tab cannot pass its test, and the message blames the wrong thing.
- **PG-09:** for the attachment the app offers no "the newest one each time". "Different every time" makes an "Announcement" input that wants the link's full label ("Download Historical Attachment PDF for Announcement under Regulation 30 (LODR)-R"), which a person cannot know in advance. Not run (PG-08).
- **PG-10:** after chat removed the PDF steps (plain request, Apply: worked), "Announcement" is still a required input ("Fill in announcement to run it"), though no step uses it; `x` was accepted. The title text still says "download one as a PDF".
- Seen: after "Different every time" for the company suggestion, the chat also said "I couldn't make 'Wipro Ltd ...' change each run, so it stays as you recorded", then asked about the suggestion again and added a "Security name" input that did work.

Runs by the Run card: each 'Done', and the run page showed the typed company, its security code and both dates (9, 6 and 7 announcements).

## S1: download the AMFI NAV file

Workflow `QA-PG-S1 AMFI NAV file 20261225020352` (left in the dev app, draft 2). Script `tools/pilot/S1.mjs`, one attempt.

Recorded: open AMFI's NAV download page, click Latest NAV (the deliberate wrong click), click Download NAV, click Complete NAV Report (opens a text file in a new tab). No text box, so no typo.

- Question asked: "How can we tell it worked?". Typed: `Scheme Code` (the heading of the file seen in the new tab).
- Test: failed after 2 min 13 s at "Click Complete NAV Report to get the full report": "The step ran, but the page didn't end up where it should have."
- The app's own explanation: the check looks for "Scheme Code" on the old page, but the file opened in a new tab. It proposed removing the check. Not applied (no second try).
- No file in `Downloads/Conxa`, so there was nothing to byte-compare.
- Mouse and focus: not measured. The run never started.

**PG-01:** the words typed under "How can we tell it worked?" were checked on the page that was clicked, although the click opens a new tab and the words are only there. A workflow of this shape cannot pass its test without editing.

**PG-02:** no file is saved. The link opens a plain text file in a tab, the recording noted no download, and the built workflow has no step that saves it, yet the chat said "You ... downloaded the Complete NAV Report". Removing the check (PG-01) would let the test pass with no file. Not proven by a run.

Also seen: the wrong click (Latest NAV, then Download NAV) was kept as two steps and offered as something the person "always" does.

### Fix, 2026-12-25 (uncommitted, not yet retested in the app)

**PG-01 cause:** a check always ran on the page the step clicked. The recording's last action opened the tab, and the tab steps after it cannot hold checks, so the words were put on the click and read on the old page, both at the step and at the end of the run.
**Plan and fix:** in the run engine, when the next step is a tab the site opened from this click, the person's required words are read in that tab first, then on the clicked page. This also works for workflows already built.

**PG-02 cause:** AMFI sends `NAVAll.txt` as `text/plain` with no "save this" header, so the browser shows it and never reports a download. The recorder only listens for downloads: the seven recorded events end with click, new tab. The chat sentence was the AI's own reading of the video and the button's name; nothing checked it.
**Plan and fix:**
- The recorder saves a file that opens in a tab and records the usual download step, marked as opened in a tab. A run saves it again from its own tab, through the usual download path, so it also reaches `Downloads/Conxa`.
- The build ties that download to the click across the new tab. The "How can we tell it worked?" question is then not asked, because the saved file is the proof.
- The AI is told to say "downloaded" only when a download was recorded. If it still does without one, code adds "No file was saved while you recorded, so this won't save one either."

**Second round, after the review found six faults:**
1. and 2. *Loops used the first row's tab* for the next row's file and words. Cause: a recorded tab was matched to a live tab once per run. Now each row forgets the earlier rows' tabs and uses only the tab its own click opened (or the same named tab, once it has loaded something new); otherwise the run stops.
3. and 4. *One-time links and posted forms saved the wrong file.* Cause: the file was asked for a second time. Now the site is never asked again: the saved bytes are the ones the browser already received. No exact copy means no file, and the run says so.
5. *A press that posts was called "can be undone"* because a file followed it. Now only a plain link or a search-type form gets that from a file in a tab. A posted one is judged by the model.
6. *A "preparing your report" page stopped the run at once.* Now it is waited on until the download time limit. A sign-in page in place of the file therefore takes the same time (two minutes) to stop.
Smaller: a sign-in page can no longer be saved through a redirect (no second request), and recovery and the check after a popup answer also look in the opened tab.

**Checked:** one test per fault; the engine tests for faults 1 to 4 and 6 and for recovery failed on the first-round code. In a bare Electron window: AMFI (1,542,580 bytes), a posted form's file and an 800 KB PDF were byte-identical; the last two, on a local site, were asked for once.
**Seen, not fixed:** of 8 live AMFI runs of the words check, 6 took about 5 seconds, one took 72 (68 of them in the second step, a click before the report link) and passed, and one was cut off by a 55-second limit with no result. It was not looked into.
**Not checked:** a new recording, build and run in the real app. PDFs while recording. The S1 workflow must be **recorded again**: its old recording holds no download.

**Limits:** a PDF shown in the viewer is saved only if the browser kept a full copy: one marked "do not store", or a large one (3 MB failed, 1 MB worked in Electron), is not saved. A link the person only wanted to look at is saved as well.

### Retest, 2026-12-25 (b043afc0, recorded again)

The old draft was deleted first. Workflow `QA-PG-S1 AMFI NAV file 20261225042804` (approved, not released, left in the dev app). Script `tools/pilot/S1.mjs`, one attempt.

- Recording: 8 actions, the last one "Downloaded a file". Same wrong click as before.
- PG-01 and PG-02: fixed here. "How can we tell it worked?" was not asked, the test passed first time, and the run saved the file in `Downloads/Conxa`.
- Byte compare: identical to a direct download of `NAVAll.txt` taken right after the run.

**PG-03 (fixed in code 2026-12-25, see below):** during the run the Conxa window took the foreground from the other app once, about 2 s after the engine started (as the first page load finished), and kept it. No mouse movement. Run 1 asks for focus never taken. Seen once; the cause was not looked into. The script presses Run through the app's debug port, which should not move focus.

**Time taken**

| Part | Time |
|---|---|
| Recording (by script) | 54 s |
| Finish to built draft (save 14 s, watching the video 32 s, build 23 s) | 70 s |
| Test, press to "It works" (47 s before the first step started, 9 s of steps) | 56 s |
| Run | 9 s |

The 47 s is test preparation and engine start: this dev app holds 223 test workflows, so a pilot computer may differ (not measured).

Still seen: the wrong click (Latest NAV, then Download NAV) is kept as two steps and listed as something the person "always" does.

### Fix for PG-03 and PG-04, 2026-12-25 (uncommitted, not yet retested in the app)

**PG-03 cause:** on Windows, giving the keyboard to a page inside Conxa brings the whole Conxa window forward. Measured with the real panel and a second window, on a separate hidden Windows desktop so nobody's focus was touched:

| Situation, with the person in another app | Before | Now |
|---|---|---|
| The run's first step, and each move to another shown tab (the engine asked for the tab "to the front") | took focus | stays |
| A link that opens a new tab (Chromium focuses the new tab itself) | took focus | stays |
| A hand-over: the run needs the person | took focus | taskbar flashes |
| A run starting while Conxa is minimized | took focus | window comes back, without the keyboard |
| Opening pages, clicking, typing, a page that focuses itself, scripted pop-up windows, the end of a run | did not | does not |

S1's steal fits the first row: the engine asks at its first step. A run pressed inside Conxa while Conxa stays in front loses nothing; the steal matters when the person moves to another app after pressing Run.
**Plan and fix:** the engine's "to the front" does nothing for pages in Conxa's window, in one place. The panel gives a page the keyboard only while Conxa is the window in use. A new tab stays hidden, at full size, until its page is there, because a hidden page cannot be focused.
**Checked:** the same run (open, click, new tab, back) through the real panel, control channel and engine took focus on the old code and not on the new. New tabs that were slow, redirected, reused by name or only a download took none either.
**Not covered:** scheduled runs use their own browser window, which turned out not to be minimized (TODO PG-05). File pickers and website dialogs while recording still come forward on purpose.

**PG-04 cause:** the click was made, but the wait for the page it opens was counted against the click's own 2.5 second limit.
**Plan and fix:** when the browser says the click is done and only the page is awaited, the page gets the normal page-load limit (60 seconds). Nothing is clicked again. Whether the click reached the right element is read while the old page is still there. The same fix covers a person's answer to a pop-up and the AI-driven step.
**Checked:** 3.5 and 8 second links, a slow Send that cannot be undone (sent once), a slow error page, an empty answer, a dropped connection, a slow file, a page that never answers (still fails, one click), and a click that lands on an advert in front (still fails).

The dev rehearsal does not cover Run 1's other conditions (clean machine, a non-developer, released installer).

Review of PG-03/PG-04 (2026-12-25): safe. Two small leftovers, not fixed: a page landing within a few ms of the 2.5 s click limit can wait 60 s and then report failure; after a hand-over while away, click the page once before typing.

**PG-12 (owner report, 2026-12-25, not fixed): discarding a recording is slow.** Likely cause from reading code: `cmd_cancel_recording` calls `sess.stop()`, the same teardown as Finish (drain, finish and write every tab's video, then wait for the thread), for files that are then thrown away. Not timed.

## PG-11: odoo.com does not open in Conxa's browser (fixed in code 2026-12-25, uncommitted, not yet retried in the app)

Reported as PG-08; that number was already taken by the PDF tab, so it is filed as PG-11.

**Seen:** `https://www.odoo.com/` ends with `ERR_CONNECTION_RESET` while recording. The person's own Chrome opens it.

**Cause:** the list of languages a browser sends with every request. Chrome sends the language and its fallbacks (`en-US,en;q=0.9`). Electron sends one bare language (`en-US`), and odoo.com drops the connection of a browser that does so. One thing changed at a time, a fresh session each, spaced loads, 2026-12-25:

| What was sent | odoo.com |
|---|---|
| Electron as it is | refused |
| Chrome's user agent only | refused |
| Chrome's user agent and `sec-ch-ua` headers | refused |
| **Only the languages, `en-US,en;q=0.9`** (user agent still says Electron) | **200**, twice |
| Only the languages, `en-IN,en-US;q=0.9,en;q=0.8` | 200 |
| Playwright's own Chromium window, `en-US` / `en-US,en;q=0.9` | timed out / 200 |

**Plan and fix:** every recording, sign-in, test and run page in Conxa's panel now names the app's language and its fallbacks, set in one place where a run's browser session is made. The engine's own sign-in window (used when the panel is not there) and its signed-out comparison page had the same fault, because one fixed language was forced on them; that is removed, so they send what their Chromium sends. Nothing else about the browser's identity changed: it still says it is Electron, because that was not the reason.

**Checked:** two new tests against a local server failed before and pass now (the real panel in real Electron, and the engine's sign-in window). Through the real panel, odoo.com answered 200 for a recording and for a test, and conxa.in answered 200 in a sign-in panel. Conxa's own calls do not go through these sessions and send what they sent before (in the test).

**Not checked:** the running app (it needs a restart to pick this up), signing in to Odoo, a real recording there.
**Left as it is:** the hidden check "is this app still signed in?" uses a headless browser, which odoo.com already answered with 403 for other reasons. It may report "could not check" for such a site.

**PG-13 (review of PG-11, 2026-12-25, not fixed): scheduled lists and the nightly check run headless with no locale**, so they send no language list (a site like odoo.com may still refuse them) and may show dates day-first while the recording showed month-first (`scheduled_list.py`, `scoreboard.py`, `attended=False`). Measured with a bare browser, not a real scheduled list. The `browser.js` comment about "the browser's own" language holds only for a visible window.
