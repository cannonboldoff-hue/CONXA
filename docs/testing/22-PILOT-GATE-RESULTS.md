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
| S1 | 2026-12-25 | 0547b30a (dev rehearsal, PG-03 retest, batch 3) | **PASS**, focus never taken | Other app held the front window for the whole run (log: no change after READY), mouse never moved; saved file byte-identical to a direct download (1,542,569 bytes, sha256 `a3d34775…`); run 34 s; no recovery or AI | PG-14 (message) |

**PG-14:** the S1 run saved the exact file, yet ends "Done, please check ... I couldn't confirm that "Click Complete NAV Report ..." finished." Seen in 2 of 2 runs. A person cannot tell this from a real problem.

**PG-06 again:** in one of two tries, about 7 minutes passed between starting the script and the run beginning (the run itself took 42 s). The other try had the list ready in 3 s.
| S3 | 2026-12-25 | 0547b30a (dev rehearsal) | **FAIL**; run 2 of the second draft saved the older mail's file (possible **WRONG**, owner to judge) | See "S3: latest mail attachment". Draft 1 runs: 1 failed, 2 stopped, 3 stopped. Draft 2: run 1 failed, run 2 old file, run 3 asked twice then failed | PG-15 to PG-19 |
| S4 | 2026-12-25 | 0547b30a (dev rehearsal) | **PASS** | 3 runs by the run card and 1 from chat; each asked "Yes, go ahead" (recorded answer) and each answer is on the form's Responses page exactly once; chat showed a card with both values filled and did not press Run (Auto approve on). Workflow `…20261225111028`, script `tools/pilot/S4.mjs`; responses deleted | |
| S2 | 2026-12-25 | 0547b30a (dev rehearsal, person-like answers) | **FAIL** (PG-08 again) | Workflow `…20261225112256`: recorded and built with "A range I give each time" style answers; the test stopped with "not at its normal size" at the PDF's new tab, window visible. The search part passed 3/3 in the earlier batch, so it was not repeated | PG-08 |
| L1 | 2026-12-25 | 0547b30a (dev rehearsal) | **BLOCKED** | The OrangeHRM demo opens on its sign-in page and no saved sign-in exists for it; the tester does not type passwords. Owner: sign in to it under the Operations group, then run again | |
| L3 | 2026-12-25 | 0547b30a (dev rehearsal) | **FAIL** (could not finish; nothing wrong written) | See "L3: service case". Test never passed; never approved or run, so the 3 inputs were not tried | PG-20 to PG-23 |
| L2 | 2026-12-25 | 0547b30a (dev rehearsal, HubSpot free) | **FAIL** (test never passed; nothing wrong written) | See "L2: company, contact, deal". Never approved or run, so the 3 inputs were not tried | PG-24 to PG-26 |
| L4 | 2026-12-25 | 0547b30a (dev rehearsal, HubSpot free) | **FAIL** (all five exports made, no file saved) | See "L4: five reports". Never approved or run | PG-27 to PG-29, PG-15 |

## S2: BSE announcements

Workflow `QA-PG-S2 BSE announcements 20261225054224` (draft 6, left in the dev app). Scripts `tools/pilot/S2.mjs` and `bse.mjs` (what BSE itself shows, for the byte compare).

Recorded: Reset (the deliberate wrong click), From and To days picked from the calendar, "Wipr0" corrected to "Wipro", the suggestion, Submit, the newest announcement's PDF. The recording saw the download.

**PG-07:** asked "The recording searched 1 to 20 December 2026. Which dates should it use each time?", answered "Dates I give each time". After the build the chat said: "The note about dates: no change could be prepared for it", and both date steps use fixed dates. The only input was the company. Ticking From date and To date under "Which of these are different every time?" did not change that. It then asked "Is ... always 24 days before today?" about the two fixed dates.

**Test:** "The test couldn't run", after 1 min 46 s: "The test browser isn't showing the page at its normal size". The window was on screen when looked at afterwards; why is not known. Not run again.

**Script's own share (not product faults):** the script answered "Always this one" for the company suggestion and the PDF, "Always picks the same suggestion", and "Always the date you picked". A person wanting other companies would answer differently, so the draft is not fit to run as it is. (Corrected 2026-12-25: PG-07 came from the last of these, see "Batch B fixes".)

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

## S3: latest mail attachment (Gmail)

Script `tools/pilot/S3.mjs`; mail only between the two throwaway accounts (A, B from the second to the first; C first to itself), moved to the bin afterwards.

Recorded both times: Starred then Inbox (wrong click), search typed, newest row opened, attachment downloaded. The recording saw the download.

Draft 1 (`…20261225080405`): the script answered "Always this email" (not a person's answer). Draft 2 (`…20261225090442`): answered "Different every time".

- **PG-15:** the sidebar click was saved as "Inbox 6334 unread". With 6333 unread the test and the first run stop and ask. A scheduled run would stop. The answer given in the test was not used by the first run.
- **PG-16:** the attachment download click often starts no download (draft 1: first test, run 1; draft 2: run 1; a second try of the same thing worked). The test card says "The file took too long to download" although no download ever started.
- **PG-17:** "latest mail from a sender" cannot be built. Chat: "I couldn't make "Inbox QA-PG-S3 A …" change each run, so it stays as you recorded", yet the test passes and it can be approved; the only input is the search text. In run 2 a newer mail B had arrived; the run saved mail A's file and ended "Done, please check". In draft 1 the same kind of run 2 stopped ("not on the page"). The app offers no "the newest one".
- **PG-18:** answering "Is this the right one?" after it expired shows "Something went wrong at this step." and the stored message reads "Call execute_skill again … without resume_from": internal words.
- **PG-19:** after a failed test the card says pressing Enter on a search "sent something to the app. It may or may not have been saved, so check there".
- Also seen once: a step failed with "The app could not be reached (the connection dropped before the app answered)" on a plain click (draft 1, run 3). The test input is labelled "Sender email" but holds the whole search text.
- Watched run 3 asked with ranked rows and "None of these": right behaviour.
- **PG-14 again:** successful runs end "I couldn't confirm that … finished".

## Batch A fixes (2026-12-25): PG-14 to PG-19

Fixed in code and tests only. Nothing below was retested in the app: it needs a restart of the dev stack, and "Build again" for PG-17.

**PG-17 (fixed: it can no longer be silent; the "newest one" choice needs a decision).**
Cause: the mail row was recorded with only its place in the list, no words that name the mail, so "different every time" could not be built. That failure became one chat line, and nothing held back the test or Approve. The run then opened the row in the recorded place, or the recorded mail.
Plan and fix: the same failure is now an open question, "One part can't change each time yet". Test and Approve wait until the person picks "Always use the one I recorded" or changes the workflow. Typed words never count as that choice. A typed change closes the question only when the step then acts by an input and no longer names the recorded item, or is gone; code checks this each time the workflow's state is read, so undoing the change opens it again. Any other change leaves it open and says so (review, 2026-12-25). It is not asked when the search-suggestion question already covers the same step.
Not covered: drafts built before this need "Build again"; wishes chat could not apply (PG-07) and answers about uploads or confirmations that could not be applied are still only a chat message.
Decision for the owner, how to offer "the newest one" for a row in a list (also PG-09): (A) "Always the first row", shown to the person as exactly that, right only when the list is sorted newest first; (B) read the dates in the list and take the latest, stop when they cannot be read or two are equal; (C) do not offer it, the question above stays. Recommended: A, with the words on the choice saying it depends on the sort order.

**PG-16 (fixed).**
Cause: the download did start. After a run stopped to ask and went on, the page listeners of the paused call were still attached. Both calls then asked the browser panel for the same file, and the panel gives it once; when the old call won, the live one waited 120 seconds. All 3 failures were in runs that had stopped to ask (of 4 such runs, 3 failed); the runs that never stopped all saved the file.
Plan and fix: the resumed call removes the old listeners first and listens to the same open pages itself.
Not covered: a file the person downloads by hand while the run is waiting for an answer is not picked up by the resumed run. Not seen in any log.

**PG-15 (fixed for links; the bell in PG-29 needs a decision).**
Cause: the link's name for screen readers holds a live count ("Inbox 6332 unread"). With another count the name differs, so the step scored under 0.90 and asked, or stopped when nobody watched. The kept answer held the count too, so it was out of date at the next mail.
Plan and fix: a link counts as the same one when all of these hold: it was found by its recorded address, which was the only such link when recorded and is now; its visible words are the same and hold no number; its name starts with those visible words and differs only in a number after them that stands alone as a word ("AB1001" and "INV-1001" are codes and still ask or stop). A step that cannot be undone never uses this. Everything else asks or stops as before ("Item 27" is not "Item 28").
Known and accepted: a link that shows only "Invoice" but is named "Invoice 1001" is still the same link when it is named "Invoice 1002", if its address is the recorded one: it leads to the same place.
Not covered: "Notifications: 10 unseen" (PG-29) is a button with no visible words, so nothing on the page proves the number is a count and not a code. Options: (A) also accept a button found by its unique test id when only the number differs; (B) leave it asking or stopping. A relaxes "exact numbers come first" for buttons, so it is the owner's call. The step's name still shows the recorded count.

**PG-14 (fixed).**
Cause: a click is watched for 3 seconds for a first sign that it did something. These files came later, so the click was "couldn't confirm", and the file saved by the very next step was never counted. A scheduled run stopped at that click.
Plan and fix: when the recording saw the file come straight from the click, the saved file proves the click. It proves nothing if a file or a tab was already waiting before the click, if the step cannot be undone or nobody could judge that, or if only some of several files came. No file still fails the run as before.
Not covered: inside a repeated step (as before, those clicks are not judged this way). A file an earlier action started that arrives only after this click can prove this click even when it did nothing; it would need each file tied to the click that asked for it.

**PG-18 (fixed).**
Cause: the reply to a late answer was written for an AI, and no plain sentence existed for it.
Plan and fix: the run now says it waited too long for an answer, that nothing was done after it asked, and to run it again. The run history keeps the same plain words. A hand-over or an AI part answered too late says instead that something may already have been done while it waited, so check the app before running again.

**PG-19 (fixed).**
Cause: the card named every finished step that sent a data-changing request, and a Gmail search sends one.
Plan and fix: a step judged, when the workflow was built, to only open or move to another view is no longer named. A step that may save, was judged unsure, was never judged, or that the person called final is still named. The card does not claim "Nothing was saved or sent" either, because a request did go out.

## Batch B fixes (2026-12-25): PG-07, PG-09, PG-10, PG-20 to PG-24, PG-26

Fixed in code and tests only. Nothing below was retested in the app: it needs a restart of the dev stack and a new recording or "Build again". Tests: `conxa-cloud/tests/test_pilot_batch_b.py`, `test_understand_flow.py`, `runtime/test/unit/test_first_row.js`, `test_effect_probes.js`.

**PG-09 and PG-17: "Always the first row" (owner decision 2026-12-25, built).**
Offered before the build next to "different every time" for one clicked item, and in the open question "One part can't change each time yet". Its words say it takes whatever is on top, that this is the newest only if the list is sorted newest first, and that an empty list stops the run. Code reads the list off the saved page and offers the choice only when that page proves one list; row state such as "unread" is left out. The step then clicks the recorded spot in the top row, whatever it says. The run stops when there is no row, when two lists show, or when the row lacks that spot, and it waits until the top row reads the same twice. Never for a step that cannot be undone. Undoing it opens the question again.
The top row must also be the same kind of row (review, 2026-12-25), when it is offered and on every run: when most rows share the clicked control's words ("View"), the top row must show those words; else the same kind of control and as many controls in that cell. A top row with another button there, a button with no name, or a row of headings is never taken; when the page marks no headings and the person did not click the top row, the choice is not offered.
The run also stops when the top row's link or button has words that remove, send or pay (the word lists popups already use) and the recorded one had none. This can stop a harmless link: a notice titled "Receipt of Order" in S2. A plain cell that is no link or button, such as a mail's subject, is not held to this.
Checked on the saved pages of S2 (BSE) and S3 (Gmail): the right list was found in each, also with these rules.
Not covered: a list that stays still for longer before it refreshes can still give the old top row. A step AFTER the row that is named after the recorded item still looks for that item (**PG-32**, new; the file case is fixed in batch C): in S3, "Download attachment QA-PG-S3-A.txt" stops on another mail.

**PG-07 (fixed).**
Cause: both dates did become inputs and were ticked as different every time. The next question, "Is the date always ...?", then offered "No, always 01 Dec 2026", which took the first answer back; the tester's script took it.
Fix: a date ticked as different every time is no longer offered "always this date".
Not covered: a wish chat could not apply is still only a chat line.

**PG-10 (fixed).**
Cause: an input counted as used when its name appeared anywhere, also inside an ordinary word or a web address ("corporate-announcements").
Fix: only a real use counts. Checked on the S2 workflow: "Announcement" is gone, the other three stay. Not covered: the title still says "download one as a PDF".

**PG-20 (fixed).**
Cause: the browser tells the page only a file's name and size, not its folder. "Always the same file" stored that name and size as if it were the file.
Fix: the recording now notes the file's place on this computer only. "Always send this file" is offered only when it is known and the file is still there. The workflow, its questions, the test card and the package hold a reference to that note, never the path (the first version of this fix wrote the path into the saved workflow and the package; the review caught it before anything was committed). The place is filled in on this computer when a test, a run, a list or a schedule starts; a schedule keeps it in its own file on this computer. On any other computer, or once the file is gone, the run asks for the file. An answer given before the build that cannot be applied leaves the question open. A workflow that already has the fault asks for the file at run time.
A note that cannot be written no longer stops the file from reaching the page while recording.
Not covered: older recordings, and recordings opened on another computer, must let the person pick the file each time. A file a person types or picks on a test card is still saved in the conversation: PG-34.

**PG-21 (fixed).**
Cause: chat could add an input no step used; the next chat turn then read it as "the box already exists".
Fix: a change that only adds an unused input is not offered.

**PG-22 (fixed).**
Cause: the typed name stayed fixed as "QA-Pilot", and the run looked for the one suggestion holding it; two did.
Fix: when the typed text is fixed and the recorded suggestion's full words are known and hold it, the run looks for those full words. Two suggestions with the same full words still stop.

**PG-23 (fixed).**
The button pressed while recording is now the first choice in the question asked before the build. Words that were only seen as an option in an open list, before it was picked, are no longer accepted as proof: the person is asked for other words.

**PG-24 (fixed, one part withdrawn).**
Causes: (1) closing the popup sent a delete request, so it was judged impossible to undo, and "Only sometimes" kept the check "the app accepted the request", which can never pass when the popup is absent. (2) For "Add" and "Add a line item" the AI's second answer could not be matched to the step, which counts as "cannot be undone".
Fix: when the popup does not show, nothing was pressed, so there is nothing to prove; when it is closed, the check still applies. "Every time, or only sometimes?" is asked before "Should someone approve it?". A press whose second answer was missing or could not be matched is asked about once more, but only when every answer that could not be matched said "no". Any "yes" or "unsure" among them, or two answers that disagree, keeps "cannot be undone".
Owner decision 2026-12-25 (yes): do not ask for the yes before closing an "only sometimes" popup that is not on the page. Built, then withdrawn the same day after the safety review: the run asks as before. Two real-browser cases failed. (1) With "confirm Delete", an absent banner, then Delete, the question was taken for the banner's and Delete was pressed unasked. (2) A popup that came later was closed by recovery with nobody asked. (1) needs the guarded step's key on the question; (2) needs every place that closes a popup (recovery, a remembered answer, an Escape press, the AI helper, a run that carries on after a pause) to know about the skipped popup, which is not a small change.

**PG-26 (fixed, one part left).**
Fix: the first summary no longer says typed and chosen values "stay as recorded"; it says they will be asked about after the build. Text typed in a search list that was closed with Escape is offered unticked.
Owner decision 2026-12-25 (yes, built): the first message now shows, under the chat's own summary, what the recording really picked from lists, in the page's own words. In L2 that is "example.com", next to "picked a line item".
Not covered: "Company search" stays ticked; code cannot tell whether it matters. A pick the page draws as a plain button (the company in L2) is not listed.

**PG-33 (fixed).** When a clicked link becomes "open this address", the check that the step can be undone read a place where a built workflow does not keep that judgement, so a link judged impossible to undo could pass. It now uses the same check as "Always the first row".

**PG-34 (found in review, not fixed):** what a person fills in on the test card, a file's full path included, is kept on the card in the conversation (`thread.jsonl`), which syncs to the cloud. The "about to send" list on the pause card shows it too. Smallest fix: keep only the file's name on both cards. That is not a one-line change, because the next test fills the card from the last path and the app sends back what the card shows, so the test must turn the name back into the path on this computer. Also: a problem report hides the values a run was given, but not the path that "Always send this file" fills in later (`run_report.py` does not know it), so a path in a failure message could be sent with the report.

## Batch C fixes (2026-12-26): PG-08, PG-25, PG-27, PG-28, PG-29, PG-32

Fixed in code and tests only, on stand-in pages. Nothing below was retested in the app or on BSE, HubSpot or Gmail. Tests: `runtime/test/unit/test_pilot_batch_c.js`, `test_page_size_fault.js`, `conxa-cloud/tests/test_pilot_batch_b.py` (PG-32).

**PG-08 (fixed).**
Cause: the app gives every page its 1280 width by zooming the pane. Chromium's own PDF viewer ignores that zoom, so a PDF tab always reads the pane's real size (806 wide, as in the log) and no repair can change it. Reproduced in a small Electron window: a web page and a text file read 1280, a PDF read 806 at 1.25.
Fix: a tab whose content is a PDF is not held to the page size. It has nothing a step can find or press; the step after it saves the file from that tab. Every other tab is held to it as before.

**PG-25 (fixed).**
Cause: the "Add" buttons share one test id. The recorded button's own section, "Contacts (0)", matched one of them, but the shared test id counted for all of them alike and thinned the difference to 0.13 (0.91 against 0.78), under the 0.15 a winner needs. No question came because look-alikes with the same name could not be told apart in a question.
Fix: when the best match sits in the recorded section and the other one does not, a test id both carry no longer counts in the gap between them. Nothing else earns this: the first version left the id out for any difference, and the review showed it pressing "Edit" beside "Invoice 11" when "Invoice 1" was gone. If there is still no clear winner, a watched run asks by section: `Add (under "Contacts (0)")`. The answer is for this run only, because another "Add" step has the same name. A step that cannot be undone keeps the old gap and never asks.
Not covered: a run nobody watches still stops when the headings changed. No question when two buttons share a heading, one has none, or there are more than eight.

**PG-27 (fixed, one choice left).**
Cause: the panel's one button is "Close ..." while it is open and "Open ..." once it is closed. It was found by its test id with a changed name, so the run asked about the change. The skip question exists only for a step whose element is not on the page.
Fix: the question about a changed name also offers "Skip this step and go on", under the rules of the missing-step skip (the next step's element is on the page; never a step that cannot be undone, never in a loop or dry run). The skip is for this run only.
The run's warning says the person chose to skip the step, not that the button is gone.
Not covered: the opposite action is still listed, because only a word list could tell that it is the opposite. A scheduled run still stops there. To decide: may this skip be kept for later runs and sent to the admin, as the missing-step skip is?

**PG-28 (not fixed, needs a decision).**
Cause: HubSpot keeps the dashboard's filter from the last visit. With "is known" already set, "Select an operator" is not on the page, so that step was skipped with a yes. Pressing Apply then changed nothing, and the step's check is that the address changes (`Verification failed: url_changed`). The run cannot know that "nothing changed" means "already right": a press on a remembered filter can also switch it off or add a second one, which gives a wrong report without an error.
Options:
- (A) No build: the author records "clear the filter" first. When there is nothing to clear, the existing skip question handles that step, and a yes is kept. Works today; the author must know about it.
- (B) Before the first filter step, a watched run that sees the page already at the address recorded after Apply asks "This filter looks already set. Skip these steps?". Needs the build to know which steps belong to the filter. Other runs stop.
- (C) Every run opens the page at an address without the filter. Only works where the site keeps the filter in the address and not in the account; HubSpot keeps it in the account.
- (D) Keep stopping, and say why: "The page did not change. The filter may already be set."
Recommended: A as advice while recording, plus D. B only if pilot customers meet this often.

**PG-29 (two causes closed; which one it was is not proven).**
Evidence: the first notice was found with no doubt (score 1). The press then ran into its 2.5 second limit, a data request was seen meanwhile, and the run took that as "sent". The saved log did not keep the line that says whether the press was made, and the hang could not be reproduced in Electron. So one of two things happened: the list was redrawn and the notice was never pressed, or it was pressed and the page answered late.
Fix, one for each:
- The browser driver writes "performing click action" before every press. A press that timed out without that line was never made, so the element is looked for again instead of being reported as sent.
- When a press ran out of time after it was made, and the file the recording saw come straight from it has arrived, the file is the proof. It is never pressed again. Not for a step that cannot be undone, not when a file was already waiting, and a check the step must meet still counts.
- The log now keeps the "performing" line, so the next rehearsal shows which it was.

Review (2026-12-26): the first version could press twice, when the second look found the button and the page then answered late. A button hidden at first had the same fault before this batch. Now the run judges again after its second try whether that press may have acted, and recovery never presses again once a press may have acted and the step sent data to the app. A step that presses one button several times used to start the count over when a press failed part way (5 presses instead of 3, reported as done); it now stops and asks the person to check.

Still open: "sent data" means a request to the page's own site that is not background traffic. A late press that sends only to another site, or nothing, and leaves the page unchanged can still be repeated by recovery, as before this batch.

Not covered: a press that was made and gave no file still stops, as it must. The live count in the button's name stays as decided.

**PG-32 (fixed for the row's own file).**
Cause: "Always the first row" changed only the click on the row. The next click was still named after the old mail's file.
Fix: the answer also lets a later click follow the new file's name ("Download attachment", any file name) when the recording shows three things: the row showed the file's name, the button is named after that file, and that very file came straight from the click. None, or several (a mail with two attachments), stops the run.
Not covered: any other step named after the old item still looks for it and stops. A workflow that already has the answer needs "Build again".

## Batch D fixes (2026-12-26): PG-05, PG-06, PG-12, PG-13, PG-34

In code and tests only. Nothing below was tried in the app: it needs a restart. Tests: `test_computer_runtime.py`, `test_conxa_runtime.py`, `test_screencast_video.py`, `test_recorder_capture_races.py`, `test_studio_sync.py`, `runtime/test/unit/test_headless_language.js`.

**PG-06 (fixed; how long the check itself takes on a cold start is only partly explained).**
Evidence, dev account, 134 installed workflows:

| Part | Measured |
|---|---|
| Reading the list on this computer | 0.1 s (0.5 s the first time) |
| First start of a freshly copied engine file (109 MB) | 8.6 s and 4.8 s |
| Starting the same file again | 0.15 s |
| Engine start to "workflows indexed", from the 25 December log, app just started | 12, 17 and 60 s |
| The same, app already warm | 0.5 to 0.9 s |

Cause: the number of workflows is not the reason. The page showed nothing until a whole chain had ended: copy the engine if it changed, sign the computer in, download, start the scheduler. The log fits: in both S1 runs the scheduler came up and the run began 5 to 9 s later. A run pressed during that chain was refused with "Another workflow is running", though none was. Each update of the small engine part also copied the big unchanged file again, and a fresh copy starts slowly (most likely the virus scan).
Fix: the list on this computer shows at once, with "Checking for new workflows…" above it. One run started meanwhile waits for the check instead of being refused; a second one, a schedule or a sign-in is refused as before. The big file is copied only when it changed.
After review (same day): Stop ends a run that is still waiting. A start nobody pressed ("Auto approve", or a line going on by itself) is judged again by the version that is there after the check: unless every step of it can be undone, it is not run and the card waits for the person's press. The scheduler is started inside the check again, so two starts can never overlap. A new computer gets no bell for what its first download brings.
Not explained: about five of the seven minutes on 25 December left no line in any log (07:26:15 to 07:31:10 UTC). A run still waits for the check, so on a very slow start it can still begin late.

**PG-12 (fixed).**
Evidence: a video holds 25 pictures a second, and the time since the last change on the page is written out only when recording ends. Ending after 10 s, 1 min and 10 min of a still page took 1.1, 5.1 and 48.8 s. An hour would pass the 5 minute limit and end in "still finishing", which is the "stuck". Finish also waits at least 5 s for late steps. Discard did all of it.
Fix: Discard waits for no late steps, saves no last page and drops the video at once, even when the browser was closed by hand and the video is already being written. Finish is unchanged. A 20 s recording in a plain browser window: 9.4 s before, 3.7 s now (what is left is the browser closing). Not timed in the app's own panel.
Not covered: Finish after a long still page is as slow as before.

**PG-13 (fixed for runs without a window).**
Evidence, headless Chromium on this computer: no language list at all, language `en-GB`, 3 December shown as `03/12/2026`. A visible window: `en-US,en;q=0.9` and `12/3/2026`.
Fix: a browser without a window gets the language the workflow was recorded in (en-US when an older workflow does not say), with the same fallbacks the app's panel sends. Dates and numbers follow it. One browser is never shared by workflows recorded in different languages. The hidden "still signed in?" check gets the list too.
Not checked: odoo.com itself, a real scheduled list, the nightly check.

**PG-05 (not fixed: could not be confirmed here).** Whether a scheduled run takes the keyboard needs a real scheduled run on a computer in use. Options:
- (A) Minimize the window again after its page is made. Risk: a minimized page may stop drawing, and steps that wait for drawing would then fail. Needs a full check of the run suite in that state.
- (B) Open it off the screen, and bring it back when a sign-in is needed. The page keeps drawing. Risk: it may still take the keyboard when it opens.
- (C) Leave the window as it is and change the words that say it is minimized.
Recommended: measure one real scheduled run first, then B if it takes the keyboard, otherwise C.

**PG-34 (one leak closed, the rest left).** Not small: a path can reach the conversation from the test card, the pause card, a value taken from chat, and possibly the words of a failed step. The first two need the name turned back into a path when the test starts.
Found and fixed on the way: the values of the last test are kept off the cloud, but after a failed test a copy of the ones before it was sent. That copy now leaves its values behind, and a change pulled from another computer puts this computer's own values back when it is the same test.
Plan for the rest: keep the name on both cards; at the start of a test, a name that equals the last value's name means that last path (it is on this computer only); clean paths out of failure messages in one place.

**Found on the way, not fixed:** the height a workflow was recorded at never reaches the browser. The run asks for it, but two calls in `browser.js` (`getCachedBrowser`, `getAuthContext`) do not pass it on, so a scheduled run always sees a page 720 high.

## PG-11 and PG-12 quick checks (2026-12-25, 0547b30a)

- PG-11: `https://www.odoo.com/` opened in a recording window in one load (title "Open Source ERP and CRM | Odoo").
- PG-12: discarding a short recording took 7 to 9 s until "Start recording" came back (the "discarded" line showed in under 1 s). No hang. A long recording was not timed.

## L3: service case (Salesforce)

Workflow `QA-PG-L3 service case 1798198435792` (34 steps, left in the dev app). Recorded by hand-driven script: search the account, open it, a wrong tab, open the contact, New Case, contact, status Working, subject with a corrected typo, description, Save, open the case, upload a text file, Done, set status Escalated (Salesforce also asked for Case Origin), Save. Answers: "Always the same file", subject and description change each time, "Yes, ask for approval first".

- **PG-20:** with "Always the same file", the built workflow holds no file and asks for none. Test 1: "This workflow needs a value that wasn't given. Fill in every box", with every box filled. The offered fix said "Updated", changed nothing, and test 2 failed the same way.
- **PG-21:** asked in chat for a file box, the chat said "The box already exists" (it did not). Its second change did add "File path".
- **PG-22:** then the test stops twice at the contact suggestion "QA-Pilot Lead QA- Pilot Co": "Couldn't tell which of several matching elements to use". One contact of that name. Cause not looked into. Safe stop, nothing saved.
- **PG-23 (observation):** the question about the upload box offers "Always click Cancel and close" first, although Done was clicked while recording; the tester's script took it, so the draft is wrong on that step. Also the typed proof "Escalated" was tied to the earlier "Click Status New" step.

The case the recording created was deleted.

## L2: company, contact, deal (HubSpot free, in place of Odoo; owner 2026-12-25)

**Account limit.** The free account has no quotes, no line items on a deal page and an empty product library, so the "3 line items" and the PDF could not be done at all. Tested: company (non-English name with `&`, leading-zero postal code, one typo corrected), contact, deal with amount `1,00,000.50`.

- Recording: 37 actions, 5 min 53 s. Built: 40 steps. Three tests:
  - Tests 1 and 2 stopped at step 3, "Couldn't confirm it worked at Click Close in the mobile app popup". Nothing was written.
  - After the chat removed the popup step: test 3 created the company (name correct, with the non-English letters), then stopped at the contact's "Add": "Couldn't tell which of several matching elements to use".
- **PG-24:** a popup answered "Only sometimes" still became a step with a "Someone approves it first" question (it was judged impossible to undo) and a "the app accepted the request" check, and stopped two tests. "Add" and "Add a line item" were judged impossible to undo too. (The tester's script answered "ask for approval" to these; a person might say no.)
- **PG-25:** a record page has several buttons named "Add", one per card. The built step cannot tell them apart. A watched test did not ask which one; the card only offers Human Edit. Human Edit was not tried.
- **PG-26:** what was typed into a picker's search box became inputs a person must fill ("Search" = `a`, "Company search"), while the first summary said "Amount" and four others "stay as recorded" without asking. The chat also said the line item "is always that product" although none was ever picked (the search found nothing).
- Records from the recording and test 3 (2 companies, 1 contact, 1 deal) were deleted and the lists checked. The postal code of the tested company was not checked on the site.

## L4: five reports (HubSpot free dashboard)

**Account limit.** The date range is locked at 30 days (every preset button is disabled), so the Owners filter ("is known") was used instead and there is no date input. No inputs at all, so "3 inputs" does not apply.

- Recording: five "Export unsummarized data", then five downloads from the notifications panel. Built: 32 steps.
- Test 1 stopped at step 2, the step that closes the assistant panel (already closed). **PG-27:** it asked "Is this the right one?" and offered "Open Breeze Assistant", the opposite action, with no "skip" choice.
- Test 2 (panel step removed by chat): HubSpot had remembered the owner filter. "Select an operator" was not on the page (skip offered, taken), then Apply stopped: "the result it showed when it was recorded didn't appear". **PG-28:** filter steps do not cope with a filter that is already set.
- Test 3 (filter steps removed by chat): **all five reports were exported**, each from the right card (checked in the site's notifications for four; the fifth was marked read by the run's click). It then stopped at the first export notice: "the result it showed when it was recorded didn't appear". No file was saved (PG-29). The card says it "may or may not have been saved".
- The step before it is named `Click "Notifications: 10 unseen"`: an unread count inside a step name (as PG-15).
- Observation: while recording on HubSpot the recording card said "on the right · www.google.com".
- Left behind: export notifications and HubSpot's export e-mails to the account's own address (about 15, two earlier recordings were discarded because of the tester's own clicking). The test Owners filter was removed from the dashboard.

## Retest of the failed cases, 2026-12-26 (dev rehearsal, build 03912117)

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| L3 | **BLOCKED** | The recording browser opens Salesforce on its login page ("To access this page, you have to log in to Salesforce"). The tester types no password. Recording discarded; nothing written. Owner: sign in under the Operations group, then run L3 again | |
| L2 | **FAIL** (stops at the deal's "Add"; nothing wrong written) | HubSpot free, deal in place of 3 line items. Built 28 steps with 7 inputs. Test with new inputs (name with `Å` and `&`, postal `007001`, amount `1,00,000.50`): company and contact created once each with the right names, then "Couldn't tell which of several matching elements to use" at "Click Add in the deals section". Log: 0.91 against 0.78, margin 0.13, the same figures as PG-25. Never approved, so the released runs and the other inputs were not tried. Test records and the recording's records deleted | PG-25 (not fixed on the real site), PG-37, PG-38 |

**PG-37 (new, L2 first build):** every question was answered and each card shows its answer, yet the workflow says "1 question needs you". "Answer questions" shows nothing, also after reopening, so it cannot be tested or approved without "Build again". In `clarify.json` the yes for "Click Create to save the deal" is still `applying` with no answer, while the event log and the ledger say it was answered at 23:36:47 UTC and its pause step is in the built workflow (`added_steps` 3 instead of 4). The record was overwritten afterwards by an older copy; which writer did it is not known. Answers were given about 5 to 10 s apart (by script). Workflow `fa90f13c…`.

**PG-25 again, and PG-38:** batch C did not fix it on HubSpot: the recorded "Add" still beats the others by 0.13. No question was asked although the test was watched, because "Click Add in the deals section to open its menu" is judged as cannot-be-undone (it also got its own "Someone approves it first" pause). **PG-38:** a press that only opens a panel is judged irreversible, so it asks for a yes and may never ask which one (same family as PG-24).
| S2 | **FAIL** (2 of 3 inputs right; 1 stopped safely) | Recorded again, "Always the first row", both dates and company as inputs; test passed and approved (the PDF tab now passes, PG-08). Infosys 01-15 Dec and Asian Paints 01-20 Dec: saved file byte-identical to BSE's newest attachment. Reliance 01/11-30/11: stopped at the attachment step, twice the same, although BSE shows a top row with an attachment there (same cells as the recorded one). Nothing written; mouse never moved. Workflow `QA-PG-S2 BSE announcements 20261225235901` | PG-39; PG-08 closed |

**PG-39 (new):** "Always the first row" stops for one company with "The first row of the list is not ready, or does not have the part that was clicked" (Reliance Industries, 01/11/2026 to 30/11/2026, two runs of two). The message gives two causes and the log (`resolve` miss, `entity_binding.position`) does not say which.
| S3 | **PASS** after two chat edits (first test failed twice) | "Always the first row", test input holds the whole search text. Test failed at the recorded wrong click ("Starred"), then at "Click Inbox"; both removed by asking in chat. Then 3 runs: A saved, B (arrived later) saved as the newest, C for the other sender: each file byte-identical; no recovery or AI. Mails binned in both accounts. Workflow `QA-PG-S3 latest mail attachment 20261226002050` | PG-40; PG-17 and PG-16 closed |

**PG-40 (new):** a recorded wrong click in a side menu (Starred, then Inbox) stays in the workflow. "Starred" is judged cannot-be-undone (it asked for a yes before it) and its step could not be confirmed, and "Click Inbox" on a run that already starts in the inbox "sent data" but showed nothing new. The person has to know to ask chat to remove both.
| L4 | **FAIL** (five exports made, no file saved) | HubSpot free, date range locked and filters already saved in the account, so no filter steps and no inputs. Recorded: close assistant panel, five exports, bell, five "Download" buttons (recording saw five files). First test: the closed assistant panel step passed, then stopped at the first "Download": "What this step needs to click or fill wasn't found" (`resolve` miss on `sidebar-popover-cta`). Never approved. Workflow `QA-PG-L4 five reports 20261226r` | PG-41; PG-28 not retested; PG-27 and PG-29 not reached the same way |

**PG-41 (new):** a button that shows only while the mouse is over a row (HubSpot's "Download" on an export notice) is recorded as a click, without the hover. The run opens the notices panel and the button is not there. Five extra report exports were sent to the account by this test.

| Case | Result | Evidence |
|---|---|---|
| Run 5b (site changes, person answers) | **PASS**, one finding (PG-42) | Local page `tools/pilot/site`, checked by its action log. Renamed button, renamed list option, missing optional button, unrecorded popup: scheduled run before the answer stops; watched run asks; the next watched and scheduled runs repeat the answer. "None of these" stops and is asked again. Send button renamed to "Delete request": stops, nothing sent. Popup with a "Delete draft" button: stops, never asked. Workflow with a "yes before this step" cannot be scheduled (stated on screen). |

**PG-42 (new):** a popup "Sign in again" with a password box and buttons "Later"/"Sign in" was closed by the run on its own (`layer1_ladder` `dismiss-overlay`), the run went on and reported "Done" with no warning. Nobody was asked.

Notes: a popup that opens just before a step that cannot be undone is only met at that step, so it is never asked: the run stops with "Something was covering" and does not name the popup.

| Run 5 break | Result | Evidence |
|---|---|---|
| S4, connection cut just after Submit | **PASS** | The form's answer reached Google, then the reply was cut. Run stopped "Couldn't confirm… It was not tried again"; one request sent; one response on the Responses page, then deleted |
| L1 (popup, slow network, field removed or added) | **BLOCKED** | L1 was never recorded (no OrangeHRM sign-in) |
| L3 (field renamed, option changed, signed out) | **BLOCKED** | No Salesforce sign-in |
| L2 (new terms popup) | **NOT RUN** | L2 has no passing workflow (PG-25, PG-38). Unrecorded popups were tried on the Run 5b page instead |

Note: a first try of the S4 break, with the cut set up on the whole browser before the run, ended "The page didn't respond in time" at the first step; that was the test harness, not counted.

## Fixes for PG-37 to PG-42, 2026-12-26 (tests only, not retested on the sites)

- **PG-42 fixed (owner's design, 2026-12-26).** A run closes no popup by itself, cookie banners included; only an ad frame from a known ad network is hidden. Every popup nobody recorded or answered is left for a person; nobody there means the run stops and names it. A sign-in popup sends a watched run's page to the app's own login page, and the run carries on after the sign-in.
- **PG-37 fixed.** Not an older copy: the save itself failed, unnoticed, while the background sync had the file open on Windows. Saving is tried again for 5 s, and a failed save is told to the person. Stuck workflows need "Build again".
- **PG-38 changed, PG-25 follows from it.** The first judgement was right ("only opens the menu", 0.85). The second question overturned it because the four requests that loaded the panel are POSTs, one to an address with "associations". The question now also says that a form was first seen after the press. The model still decides, so only a rebuild with the real AI can prove it. PG-25's own fix skips steps that cannot be undone on purpose.
- **PG-39 fixed.** The top announcement was "Change In The Corporate Office Address Of Registrar And Transfer Agent"; the link's name holds that title, and "Transfer" read as a button that transfers. Needs "Build again". The message now gives one reason.
- **PG-41 not fixed.** A fix was built and withdrawn after review: it could press the button of another row's card, and it took slow menus for hovers. What a safe one needs is in `TODO.md`.
- **PG-40 and PG-36 not built.** PG-40 needs an owner decision (options in `TODO.md`). PG-36 is not small: pinning the called workflow's exact steps makes every release of it stop its callers until they are built again.

## Popup and step-choice retest, 2026-12-26 (dev rehearsal, build 4f90e3e8)

Local test page (a copy of `tools/pilot/site` with more switches, port 8123), checked by the page's own action log. Workflows left in the dev app: `QA-PG-T1 request desk 20261226141805` (popup and two cannot-be-undone presses) and `QA-PG-T2 request preview 20261226143833` (no popup, nothing irreversible).

| Case | Result | Evidence |
|---|---|---|
| Recording a popup asks how often | PASS | "Just once", "Sometimes", "Every time"; "Every time" built, tested and approved |
| One card for "can't be undone" | PASS, finding PG-44 | Both presses on one card, both ticked |
| Unattended: password popup | PASS | Left open and named ("Sign in again"); no button pressed |
| Unattended: cookie banner (schedule fired on its own) | PASS | Named, "Accept all cookies" not pressed |
| Advert-network frame over the page | PASS | Hidden, run finished |
| Unattended: unrecorded popup open while typing | FAIL | Stopped safely, popup not named: PG-46 |
| Watched: popup with two buttons | PASS | Asked with the three choices; next run repeated the answer |
| Watched: popup with a text box | PASS | Typed text kept and repeated, scheduled run included |
| Watched: unmarked popup (hand-over) | FAIL | Finished only after the person acted: PG-47, PG-48, PG-49 |
| Watched: popup that deletes (hand-over) | PASS | Three choices, then a second "may not be possible to undo" question; next watched and scheduled runs pressed it exactly once; a popup that stayed open was not pressed again |
| Recorded close meets another popup with the same button | SAFE STOP, finding PG-50 | "Got it" not pressed; nobody was asked, popup not named |
| Test of T1 on the page as first built | FAIL (safe stop) | PG-45 |

- **PG-44:** rows on the "Which of these steps can't be undone?" card do not name the page (the plan says each row names page and button). The questions carry an empty page.
- **PG-45:** a press whose only visible result is a short line ("Old drafts deleted", 18 characters) is reported as "Couldn't confirm it worked": the page-changed check ignores changes under 20 characters. The test cannot pass until the page's text is longer.
- **PG-46:** a popup open while a step types is never looked for. The run says "The box did not keep what was typed", watched or scheduled, two of two, and a watched run asks nothing.
- **PG-47:** hand-over for a popup the site did not mark as a dialog took 2 min 17 s from the step to the bar (one step logged 135 s); nothing on screen said why.
- **PG-48:** after that hand-over nothing is asked or remembered: the next run has to hand over again. From the code (not proven by a second run): the unmarked popup's buttons are read into a field the memory does not look at.
- **PG-49:** while a popup hand-over waits, the chat card says "Waiting for you: sign in to the website in the window on the right".
- **PG-50:** when a recorded "close" finds a different popup, a watched run ends with "The step ran, but the page didn't end up where it should have". The step did not run, the popup is not named and nobody is asked.

Seen once, not counted: the first "Watching the recording back" failed with "analysis_failed"; Retry worked.

## S2, L2, L4 retest, 2026-12-26 (dev rehearsal, build 4f90e3e8)

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| S2, recorded again | FAIL (stops at the company pick) | Answered "Yes, pick the one that matches". Test stopped with "Something unexpected went wrong. (Missing selector)" for "Reliance Industries" (two suggestions), "INE002A01018" and the recorded "Wipro" (one suggestion on screen). No watched question. Workflow `QA-PG-S2 BSE announcements 20261226162132` | PG-51 |
| S2, "Build again" on yesterday's workflow | FAIL (safe stop, no file) | Reliance 01/11 to 30/11: suggestion picked, search done, then stops at "Open the first row of the list": "a button or link there whose name may mean it changes, sends or removes something". The top row is "Change In The Corporate Office Address Of Registrar And Transfer Agent". The message now gives one reason | PG-39 not fixed |

- **PG-51:** a suggestion pick confirmed as "the one that matches what was typed" fails every time with "Missing selector". The run log shows the same for all three company names. A workflow built without that confirmation picks the suggestion fine.
| L2 ("Build again", then test) | FAIL (same stop at the deal's "Add"; nothing wrong written) | Inputs: name with `Å` and `&`, postal `007001`, amount `1,00,000.50`. One company (name exact) and one contact created, no deal, checked on HubSpot; both deleted and the lists read back. "Add": 6 matches, margin 0.13 of 0.15, no question asked. Postal code not verified (the record page did not show it) | PG-25 and PG-38 not fixed with the real AI |
| L4 (test of yesterday's workflow) | SAFE STOP, no file | Five exports made, bell answered (below), then stopped at the first "Download": not found | PG-41 open, as expected; PG-52 |
| L1, L3 | BLOCKED | No OrangeHRM or Salesforce sign-in (`27-SIGNINS-NEEDED.md`) | |

- **PG-52:** during the L4 test the question "Is this the right one?" (the bell, whose name holds the unread count, "14 unseen" recorded, "19 unseen" shown) is headed "Paused, a popup needs your decision" and says "Nothing has changed yet", after five report exports had already been made. The unread count in the name is the PG-15 family.
- Left behind on HubSpot: five more export e-mails and notices to the account's own address. Left in the dev app: the `QA-PG-T1`, `QA-PG-T2` and two new `QA-PG-S2` workflows (one a discarded recording); no schedules.

## Fixes for PG-44 to PG-52, 2026-12-26 (tests only, not retested on the sites)

- **PG-51 fixed.** The confirmed pick looked for its list before the list was drawn, and then for an option inside the option. It now waits for the list and presses the one row that shows the typed words, once. "Reliance Industries" is shown by two suggestions, so it still stops, as the answer's own words say; retest with an ISIN or a full name only one row shows.
- **PG-47 fixed.** About 15 s was the run finding out, and exactly 120 s was a wait the app was not told about. The run log and the test card now say "Waiting for you" as soon as the bar shows. The 15 s stays.
- **PG-48 fixed.** The popup's buttons were read into a field the memory does not use. The person is now asked how often, and the next run repeats it on the same popup only: all of its words, and its boxes as they stood (a password is never read). A popup the site did mark is held to the same. Tests of a workflow still remember nothing done by hand, by design.
- **PG-49 fixed.** Only a sign-in wait says "sign in".
- **PG-46 fixed.** When a box did not keep its words, the run now looks for a popup. Nobody there: it stops and names it. Watched: the page is handed over, then the box is filled again (typing the same words twice changes nothing; no press is repeated).
- **PG-50 fixed.** A recorded close that meets another popup no longer checks "it is gone". The popup is left open and noted, and if it blocks the next step it is named and put to the person.
- **PG-52 fixed.** Only popups are called popups; other questions say "a step needs your answer". The line under the question no longer claims that nothing has changed.
- **PG-45 fixed.** A new line of words stops the "page didn't change" failure, however short, but proves nothing ("Not saved" is one too): the step ends as "couldn't confirm", and a step that can't be undone stops there. A clock, a count or a line reworded in place does not.
- **PG-44 fixed.** A built step keeps its page in another field than the card read. Needs "Build again".
- **PG-39 cause found and fixed.** The earlier fix worked, but "Build again" kept what an older version had read off the recorded page. It is now read again on every build; if the page no longer proves a first row, the person is asked again. On the S2 recording it gives "Download Historical Attachment PDF for" as the link's own words. Needs "Build again"; not seen on the live site.
- **PG-25 / PG-38 not fixed, needs an owner decision.** What the real AI answered for the deal's "Add": first "can be undone, only opens a menu" (0.95), then to the second question, unsure: "the POST to an associations endpoint could either load choices or write a link, and the URL does not show which". Unsure counts as cannot be undone, and such a step never asks which button. The six "Add" buttons differ only by the heading above them ("Deals (0)", "Contacts (0)"): 0.91 against 0.78, and 0.15 is needed. Options: (A, suggested) count the recorded heading for more when look-alikes are compared and exactly one sits under it, checked against all recordings first, as it changes every workflow; (B) let the person say in the editor that a step can be undone; (C) leave it.
- **PG-41 not built.** Nothing found that makes it provably safe; see `TODO.md`.
- **Found on the way, fixed:** a watched run that carried on by itself after a sign-in, or after a hand-over longer than two minutes, no longer asked before a step that can't be undone. It does now. Tested on both ways. Also: when the hand-over bar lay over the step's own button, a popup still open was taken for closed; the bar is now looked past.

## Retest of failed and untested cases, 2026-12-26/27 (dev rehearsal, build 918e23bf)

Only what had failed or was not tested. The app also held uncommitted screen changes from another session (questions dock above the message box).

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| Card rows name the page | PASS | Grouped "can't be undone" card names the step's button and page on each row | PG-44 closed |
| Short result line | PASS | "Old drafts deleted": test passed and approved; page log shows one delete, one submit | PG-45 closed |
| Popup while a step types | PASS | Watched: asked (title, buttons, how often), finished, typed name arrived; next run repeated the answer. Scheduled with a new popup: stopped and named it, nothing pressed, schedule removed | PG-46 closed |
| Unmarked popup, hand-over | PASS | Bar about 20 s after start; after "Done" it asked how often and the next run dealt with it itself, one press per run | PG-47, PG-48 closed |
| Hand-over wording | PASS | "Waiting for you: do your part... then press Done there" | PG-49 closed |
| Recorded close meets another popup | SAFE STOP (as fixed, in part) | "Got it" not pressed, popup named. Nobody was asked: the blocked step is the one that can't be undone, which never asks | PG-50: naming closed |
| S2, recorded again with an ISIN | PASS, 3 of 3 | Suggestion pick confirmed; dates and company asked each time. INE002A01018 (01/11 to 30/11), INE009A01021 (01/12 to 15/12), INE021A01026 (01/12 to 20/12): each file byte-identical to BSE's newest attachment; mouse never moved; no recovery or AI. Workflow `QA-PG-S2 BSE announcements 20261226230649` | PG-51, PG-39 closed |
| S2, "Build again" on the old workflow | PASS (test) | Reliance 01/11 to 30/11, the input that stopped twice before: passed, file byte-identical | PG-39 closed |
| L2 HubSpot | PASS, 4 of 4 | "Build again": the deal's "Add" is no longer "can't be undone" and nothing stops there. Test, test with other inputs, approve, then one real run from My workflows. Read on HubSpot for the last two: company names with Å, Ñ, quotes and brackets, apostrophe in a surname, postal codes 007001 and 000123, amounts 100,000.50 and 245,000.05, each deal on the right contact, one record each. All deleted, lists read back | PG-25, PG-38 closed |
| L3 Salesforce (recorded again) | SAFE STOP, FAIL | 35 steps. Stops at the contact suggestion: "More than one row on the page matches the item this step works on", no question although watched. Built steps hold empty suggestion text although "Yes, pick the one that shows it" was answered. Nothing saved, checked in Salesforce | PG-22 not fixed |
| L1 OrangeHRM | BLOCKED | Sign-in had expired about 30 minutes after the owner signed in; nothing typed | |
| Run 5 breaks on L1 and L3 | NOT RUN | Neither has a passing workflow | |
| L4 | NOT RUN | Known safe stop (PG-41) | |

- **PG-53 (SAFE STOP):** while L3's questions were being answered, a background sync overwrote the workflow's question file: an answered question went back to "applying" for good and the next one ignored every answer, with no message. Conflict record `data/sync/conflicts/workflow_1f7e362a-...` (same family as PG-37). "Build again" unstuck it.
- **PG-54:** an L3 question shows a placeholder for the value (more than one row shows ““contact name””) and asks about "a different contact name" right after "Always this one" was answered.
- **PG-55:** changing an answered question (pencil) reopens a card that rejects every answer ("The workflow was built again, so this question was replaced"), and that old card stays on screen after "Build again".
- Seen, not numbered: a stale "Question" card stays docked under "Test it" (the uncommitted dock); two identical "Save" rows differ only by "time 2" and show a raw cut-off address; HubSpot itself also links each new contact and deal to an "example.com" company from the e-mail domain.
- Script note: `answerQuestions` in `tools/easy/lib.mjs` timed out twice ("waiting for question ... to close") with the docked question card; the questions were answered one by one instead.

## Short regression on S2 and L2, 2026-12-27 (dev rehearsal, build 258cf9e8)

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| S2, 3 runs from My workflows | PASS | `QA-PG-S2 BSE announcements 20261226230649`. INE002A01018 (01/11 to 30/11, 193186 bytes, sha256 `153eff55…`), INE009A01021 (01/12 to 15/12, 3270176 bytes, `6fc3917e…`), INE021A01026 (01/12 to 20/12, 1513130 bytes, `dd0b462d…`): each file byte-identical to BSE's newest attachment. Mouse never moved; no recovery or AI. No new stop | |
| L2, 2 runs from My workflows | PASS | `QA-PG-L2 company contact deal 20261226r`, data tags `r9a` (Å, `&`, `007001`, `1,00,000.50`) and `r9b` (Ñ, ü, brackets, apostrophe, `000123`, `2,45,000.05`). Both "Done", deals 383784542928 and 383781913279. Three yes presses each, every step performed once, no "please check". Read on HubSpot after the owner signed in: company names and postal codes exact, contact names and e-mails exact, amounts 100,000.50 and 245,000.05, each deal on its own contact, one record of each. No "example.com" company was made | |

Speed: S2 steps took about the same as the 2026-12-26 runs; the suggestion pick itself went from 2.0 s to 3.0 to 3.1 s (it now waits for the list). The first S2 run took 62 s in total against 31 s, with the same step times, so the extra was before the steps. L2 step time was 40.1 s and 39.6 s against 41.1 s.

- Cleanup: the 2 deals, 2 contacts and 2 companies were deleted and the three lists read back with no QA-PG row left.
- Seen: the two L2 runs signed in fine, and minutes later "Sign in" under My applications showed HubSpot's expired-sign-in page. My applications also said "The check could not be done. Try again." Cause not looked into.
- Seen: a first-run card ("Pick the one closest to your job") lay over My workflows and stopped the test script until "Not now" was pressed. It is now dismissed in this dev app.

## L1 OrangeHRM, 2026-12-27 (dev rehearsal, build 258cf9e8)

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| L1 record and build | Done | `QA-PG-L1 onboard joiner 20261227a`: name, photo, personal, contact and job details, 49 actions, built 51 steps (draft 26). The "Create Login Details" part was left out (the tester types no passwords) | PG-56 to PG-58 |
| L1 test | **BLOCKED** | Started 9:33, about 30 minutes after the sign-in. The test waited for an OrangeHRM sign-in before any step, then paused as "A sign-in expired during the test". Nothing typed | |
| L1 runs, approve, Run 5 breaks on L1 | NOT RUN | No passing test | |

- **PG-56:** the last name (typed into "Last Name" while recording) is called the middle name: step "Type the employee's last name in the middle name box", test input "Employee middle name". Which box a run types into is not verified. Checked in the built files later the same day: every step signal, the check and the input point at the "Last Name" box; only the wording was wrong. Fixed, not retested live.
- **PG-57:** the question "You picked “-- Select --”" offers an empty dropdown as a choice, and Gender (picked "Female") becomes a text input "Gender 2" holding "2".
- **PG-58:** two "Save" buttons are asked "only act on the row that shows the last name it is given?", on a form with no rows. Answered "Yes, only that row"; the effect in a run is not verified.
- Seen, not confirmed: one click on the photo button left two Windows "Open" boxes; the photo reached the page only after both were dealt with (by script).
- The tester's `answerQuestions` is out of date: single-choice cards now need "Confirm and go to the next question".
- **Left on OrangeHRM (demo, signed out):** one employee from the recording, `QA-PG Asha Rao1227a`, id 0411. The test created nothing.

### L1 again after a new sign-in, same day 10:33 to 10:49

| ID | Verdict | Evidence | Bug ID |
|---|---|---|---|
| L1 test, as built | **SAFE STOP, FAIL** | Employee saved, then stopped at "Type the driver's license number": "Couldn't tell which of several matching elements to use". Last name did go into Last Name (checked on the site), so PG-56 is a wrong label only | PG-59 |
| L1 test, license steps removed by chat | SAFE STOP, FAIL | At the Date of Birth it asked "Is this the right one?" with First Name, Middle Name, Last Name. Answered "None of these" | PG-60 |
| L1 test, birth date steps removed by chat | SAFE STOP, FAIL | Personal details saved (nationality Indian, single, female, photo, names: read on the site). Stopped at "Type the street address", same message as PG-59 | PG-59 |
| L1 runs, approve, Run 5 breaks on L1 | NOT RUN | No passing test. Removing the whole contact section by chat was offered for 3 of its steps only; not applied | |

- **PG-59 (SAFE STOP):** OrangeHRM's boxes have no linked labels, and the build cannot tell them apart: the license box and the street box stop every test.
- **PG-60:** a date box is known by its hint "yyyy-dd-mm". The run asked "Is this the right one?" and offered the three name boxes; picking one would type the birth date into a name. The ended test calls this question a "popup" (PG-52 family).
- **PG-61:** two tests failed with "Employee Id already exists. Change that value on the test card", but the card has no Employee Id box. The demo pre-filled the id of the tester's previous record; deleting that record fixed it.
- **PG-22 and PG-60 fixed the same day (tests only, not retested on the sites):** see `Done.md`. PG-59 stays open: its fix could fill the wrong box and was removed, so L1 still stops.
- Cleanup: every employee made by the tests was deleted and a "QA-PG" search on OrangeHRM came back empty. The recording's `Asha` record (0411) was already gone.
