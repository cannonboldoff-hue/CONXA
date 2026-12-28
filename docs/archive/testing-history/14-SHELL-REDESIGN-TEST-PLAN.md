# Shell redesign: test plan and suspected breakages

Built 2026-12-06 on branch `local-first`, uncommitted. Spec: `docs/archive/design/Conxa-Shell-Redesign-Spec.md`.
Built by two tracks (UI/UX in the renderer, technical in Python/cloud). **Nobody has launched the app.** Only typecheck, lint, unit tests and the full `pytest -q tests` (exit 0) have run.

How to use this file: run a case, write the result in the Result column (PASS / FAIL + bug id), fix, retest only failed cases. Never re-run passed cases (see memory: local-first dev test loop). Log each failure in a new `15-SHELL-REDESIGN-BUGS.md` as `SR-001`, `SR-002`…

Run from `conxa-builder/electron`: `npm run dev`. Automated gate before each manual round: `npm run typecheck && npm run lint && npm test`, and from `conxa-cloud`: `pytest -q tests`.

Test accounts needed: **A** admin, **B** builder only, **R** runner only, **BR** builder+runner, **N** no role, **X** revoked. Also one machine offline (network off).

---

## 0. What was built / not built

Built (test these):
- Access flags `can_chat`, `can_build`, `build_group_ids` on `/me`
- Two sidebar tabs (Chat, Builder) with mode gating
- My workflows list + workflow page (Run, Run from a list, Schedule)
- Schedule page + New schedule
- New workflow form (name, group, start address, name check)
- Footer sync line + Sync now + auto background sync
- Chat tab: new wording, run-mode chats, title, Pin/Rename/Archive, skill suggestion card
- Builder rows: Pin/Rename/Archive (Delete moved)
- Run log + browser slide-in + Done
- Publish removed; Approve = sign-off + submit
- Settings → Archived
- Notification bell
- Chat history no longer synced

Also built since (2026-12-06, build phases 0-4, 7; test these):
- Audit events from the computer to `POST /api/v1/events`; audit page shows the new kinds
- Drafts private to author + admin until first approval; "Saved" status and Versions list near the title
- Approve refused by the cloud (`409 test_required`) unless the newest test of this exact build passed
- Quiet "Restart and update" banner; blocking screen only below the cloud `min_app` floor; no update during a run, recording or test
- Schedule: Pause / Resume, Run now, "Run when a new list arrives", missing folder stops with a notice
- Google row first in every group, one Google sign-in shared by all groups on this computer; group app list pulled and pushed at sync
- Name check also on rename

NOT built (do not test; confirm they are absent, no dead buttons): the separate Builder/Chat sign-in buckets and full checklist screen (Google is a normal first row of the existing sign-in list), sign-in-expired park and carry-on mid-run (a mid-run expiry still stops or restarts as before), waiting-for-you rows for unattended runs (they still stop), person-side cloud notices in the bell. Admin bell is built by a separate track.

---

## 1. Access and mode gating

| ID | Case | Expected | Result |
|---|---|---|---|
| T1.1 | Sign in as A | Both tabs shown, opens on Chat | |
| T1.2 | Sign in as B | Only Builder reachable, no tab control, opens `/new` | |
| T1.3 | Sign in as R | Only Chat reachable, no tab control | |
| T1.4 | Sign in as BR | Both tabs | |
| T1.5 | Sign in as N | Blocker "Ask your admin for access", Sign out works | |
| T1.6 | Sign in as X (revoked) | "Access removed" blocker, no flash of the shell | |
| T1.7 | R types `/new`, `/w/x`, `/app-maps` in URL/navigates | Redirected to `/chat` | |
| T1.8 | B navigates to `/chat`, `/my-workflows`, `/schedule` | Redirected to `/new` | |
| T1.9 | Last-used tab is remembered after restart | Reopens on same tab if still allowed | |
| T1.10 | Admin removes role while app open, then sync/refresh | Tab disappears, current page redirects | |
| T1.11 | Offline start (query fails, not revoked) | Person let through, both tabs | |
| T1.12 | `/publish` old link | Redirects to `/new` | |
| T1.13 | `/me` JSON | `can_chat`, `can_build`, `build_group_ids` correct for A, B, R, BR, X | |

## 2. Sidebar

| ID | Case | Expected | Result |
|---|---|---|---|
| T2.1 | Click each tab | Switches, returns to last page of that tab | |
| T2.2 | Arrow keys on tab control | Moves focus, Enter/Space activates, focus ring visible | |
| T2.3 | Narrator/NVDA on tabs | "Mode, tab list, Chat, selected, 1 of 2" | |
| T2.4 | Narrow window / browser open (rail mode) | Both icons with tooltips | |
| T2.5 | Footer in both tabs | Identical (account, sync line, credits) | |
| T2.6 | Ctrl N in Chat / in Builder | New chat / New workflow | |
| T2.7 | Ctrl K | Search opens | |
| T2.8 | No "New group" button, no Groups header with +, group name is plain text | Confirmed | |
| T2.9 | Pinned section appears only when something is pinned | Confirmed | |
| T2.10 | Empty chat list text | "Your chats appear here." | |

## 3. Chat tab

| ID | Case | Expected | Result |
|---|---|---|---|
| T3.1 | New chat empty state | "What do you need done?" and the four starters, sentence-case heading | |
| T3.2 | "Run Download GST returns for April" | Suggestion card with Run and Schedule it, form prefilled | |
| T3.3 | Card Run | Starts run, nothing runs without the button | |
| T3.4 | Card Schedule it | Opens `/schedule/new` prefilled | |
| T3.5 | First reply | Chat gets a 3–6 word title; sidebar updates live | |
| T3.6 | Rename then send more | Title stays the renamed one | |
| T3.7 | Pin / Unpin | Moves between Pinned and Chats | |
| T3.8 | Archive | Leaves sidebar, toast with Undo; Undo restores | |
| T3.9 | No Delete on chat row | Confirmed | |
| T3.10 | Chat after restart | History is there (local) | |
| T3.11 | Old pre-redesign chat | Opens as old planning chat, readable | |
| T3.12 | Company-AI workspace | Title call goes to company AI or titles stay fallback; never Conxa's AI (409 `company_ai_required`) | |
| T3.13 | Local-model mode | Title stays first-words fallback, no error | |
| T3.14 | Chat sees only names/inputs/run finished flags | Inspect payload sent: no run output, no typed values | |
| T3.15 | Runner R asks to build a workflow | No draft cards offered | |

## 4. My workflows and running

| ID | Case | Expected | Result |
|---|---|---|---|
| T4.1 | List page | Rows with name + one-line description; search filters; refresh works | |
| T4.2 | Empty / no match / loading / problem states | Texts per plan | |
| T4.3 | Open workflow | Form, Run disabled until required inputs filled | |
| T4.4 | Password input | Stays hidden | |
| T4.5 | Run | Browser slides in on right, page shown after slide, never wrong size | |
| T4.6 | Live log lines tick; no typed values, ids, selectors in default view | Confirmed | |
| T4.7 | Details toggle | Shows phase codes and ms only | |
| T4.8 | Needs-you question mid-run | Amber box, all choices outline (none pre-selected), Stop this run visible | |
| T4.9 | Finish | Result sentence, saved files, warnings; **Done** appears only after end | |
| T4.10 | Done | Browser closes, form returns with values kept | |
| T4.11 | Run again | Re-runs with same values | |
| T4.12 | Navigate away mid-run and return | Log intact | |
| T4.13 | Stop this run | Run stops, log shows it | |
| T4.14 | Start second run while first log is open | Run disabled with "Finish with X first" | |
| T4.15 | Run from a list (3 rows) | "Row 2 of 3 · …", Done only after row 3, journal rules hold (no row twice) | |
| T4.16 | Stop after this row | Stops cleanly | |
| T4.17 | Workflow unshared while page open | "isn't shared with you any more" | |
| T4.18 | Settings open during run | Browser hidden, then restored same | |
| T4.19 | Windows animations off | No slide, still works | |
| T4.20 | Close (X) on run browser | Hides only, does not free | |

## 5. Schedule

| ID | Case | Expected | Result |
|---|---|---|---|
| T5.1 | Empty page | "Nothing runs by itself yet…" | |
| T5.2 | New schedule, daily time | Saves, toast, appears in list with when | |
| T5.3 | Weekdays only | Cron `m h * * 1-5` | |
| T5.4 | Last result glyphs | Finished / Didn't finish / Not run yet | |
| T5.5 | Remove | Confirm dialog, then gone | |
| T5.6 | Keyboard only | Whole form doable | |
| T5.7 | Scheduled run fires with app open / closed | Runs via daemon, notice raised | |
| T5.8 | Long run holding the lock | Schedule page waits up to 30 s, does not hang forever | |
| T5.9 | No Pause / Run now / folder trigger buttons | Confirmed absent | |

## 6. Builder tab

| ID | Case | Expected | Result |
|---|---|---|---|
| T6.1 | New workflow form field order | Name, Group, Start address | |
| T6.2 | Group list | Only groups B may build in (`build_group_ids`) | |
| T6.3 | No buildable group | "You can't build in any group yet…" | |
| T6.4 | Name check, free | No message | |
| T6.5 | Name check, taken (cloud and local) | Amber ▲ message, aria-invalid, Start recording disabled | |
| T6.6 | Taken with different case / Unicode / extra spaces | Still taken | |
| T6.7 | Name check offline | "Can't check offline", button stays enabled | |
| T6.8 | Create when cloud returns 409 `name_taken` | Same amber message | |
| T6.9 | Start recording | Browser opens on start address, recording starts | |
| T6.10 | Workflow row menu | Pin, Rename, Archive; no Delete | |
| T6.11 | Archive workflow + Undo | Leaves/returns to sidebar | |
| T6.12 | Rename to a taken name | Refused | |
| T6.13 | Approve | Sign-off then submit; "sending to your admin" then "waiting for release" | |
| T6.14 | Approve with unanswered question | Still blocked | |
| T6.15 | Approve a practice demo | Never submits | |
| T6.16 | Approve offline / submit fails | Approval kept, retried after next sync | |
| T6.17 | Approve, restart app before retry | Known: flag lost; author must Approve again (confirm and decide) | |
| T6.18 | Approve twice (version taken) | Bumps once, no duplicate version | |
| T6.19 | No Publish nav, page, action, count anywhere | Confirmed | |
| T6.20 | Admin sees the approved workflow in dashboard "waiting for release" | Appears | |
| T6.21 | Approved workflow appears in Chat tab only after admin releases | Confirmed | |

## 7. Footer, sync, bell, settings

| ID | Case | Expected | Result |
|---|---|---|---|
| T7.1 | After sync | "Up to date · just now", then "N min ago" | |
| T7.2 | Offline | "Couldn't reach the cloud. Using what's on this computer." | |
| T7.3 | Reconnect + Sync now | Back to up to date | |
| T7.4 | Conflict | Conflict dialog still reachable | |
| T7.5 | Background auto-sync | Fires ~2 s after change; **not** after every chat message (suspected, see §9) | |
| T7.6 | Focus after 15 min | Re-sync | |
| T7.7 | Bell badge | Neutral pill, count, "9+" | |
| T7.8 | Bell popover opens with browser showing | Browser hidden, restored exactly on close | |
| T7.9 | Click a notice | Marks read, navigates to route, closes | |
| T7.10 | Mark all as read | Count 0 | |
| T7.11 | Notice raised on run end / run needs you / sync failed | Plain words, workflow name only, no run output | |
| T7.12 | Notice for workspace id with capitals | Route falls back to `/chat` (known), decide if acceptable | |
| T7.13 | Settings → Archived: Chats / Workflows | Lists, Unarchive works | |
| T7.14 | Delete for good | Only for builders, confirm first | |
| T7.15 | Settings → Account has Sign out | Present (removed from My workflows page) | |

## 8. Chat history privacy and sync

| ID | Case | Expected | Result |
|---|---|---|---|
| T8.1 | Studio sync upload | No `chats/*`, no `shell/*` leave the computer | |
| T8.2 | Server bundle containing `chats/*` downloaded | Writes nothing | |
| T8.3 | Older app version sends `chats/*` | `file_not_allowed` on the private bundle (known) | |
| T8.4 | Pins, archives, bell stay local | Confirmed on second computer | |
| T8.5 | Run audit line | Only who/what/when/outcome reaches cloud | |
| T8.6 | Typed value never in plain log or notices | Fill step with a literal, grep log + notices | |
| T8.7 | CLAUDE.md invariants added by technical agent | Read and approve wording | |

## 9. Things I expect to break (test first)

Ranked by likelihood. Each is a hypothesis, not a confirmed bug.

1. **Tour.** The practice tour now makes its own Practice group, pre-fills New workflow, and has a sign-in step after Start recording that was never run. Run `npm run test:tour` then the tour by hand end to end. (T9.1)
2. **Run log live events.** UI was written against the planned `run_log` / `run_detail` payload, never against real events. Check lines actually appear, states change, `needs_you` shows. (T9.2)
3. **Slide-in timing.** A 280 ms timer ends the slide instead of a transition event; slow machine may show the page at the wrong size or leave the view hidden. `checkGeometry` should end the run on a wrong-width host page. (T9.3)
4. **Old chats open wrong.** Chats made before the tabs have no `mode`; verify they open as planning chat and do not break the new Chat tab list. (T9.4)
5. **Background sync fires on every `thread_item`.** Chatty sync, possible lock contention with `_SYNC_LOCK`, can flash the footer. (T9.5)
6. **Approve is slow.** Package build + upload takes tens of seconds; button state, double-click, quitting mid-submit. (T9.6)
7. **`submit_pending` lost on restart.** Approved but never submitted; nothing tells the author. (T9.7)
8. **Name check blind to old bundles.** Duplicate name possible until each old workflow syncs once. (T9.8)
9. **Notice route with capitals** goes to `/chat`. (T9.9)
10. **Bell not hiding the browser** if the popover lacks `role="dialog"` / `data-state="open"`. (T9.10)
11. **Chat title race.** Background title thread vs rename vs second message; title overwritten after rename. (T9.11)
12. **Rail mode with browser open** differs from spec diagram (deliberate); confirm middle column ≥ 320 px at 1440 px. (T9.12)
13. **`cmd_count_publishable` dead code** left behind; renderer may still call it. grep. (T9.13)
14. **`lib/shellCmd.ts` wrappers** duplicate `api/*` wrappers; field-name drift between them. Compare payloads. (T9.14)
15. **Runner-only run on a group never signed in.** No sign-in checklist exists; the run may fail with an unhelpful message. This is the biggest functional gap. (T9.15)
16. **Group-wide co-edit unchanged (Q-B).** Other builders in the group still see drafts; spec says no. Decide. (T9.16)
17. **Run lock.** `my_workflow_run` holds `_LOCK` for the whole run; Chat run + Schedule page contend. (T9.17)
18. **Mac.** Everything above untested on Mac. Skip unless a Mac is available.

Mark each T9.x PASS (not broken) or FAIL + bug id.

## 10. Open owner decisions that affect testing

Defaults were used; confirm or change.
- Q-A purge old chat copies from cloud: not done.
- Q-B drafts visible to group builders: kept as today.
- Q-C Chat access from `runner` role only.
- Q-D old planning chat: kept readable.
- U1 same thread system for Chat tab; U2 sidebar folds to rail while browser open; U3 tour makes own practice group; U4 `/groups/:id` page kept; U5 Ctrl N = new in current tab; U6 weekdays-only schedule.
- Spec O-2…O-12 not answered by this build.

## 11. Order to run

1. Automated gate (typecheck, lint, `npm test`, `pytest -q tests`).
2. §1 access (every role).
3. §9 items 1, 2, 3, 15 (highest risk).
4. §4 run flow, §3 chat, §6 builder.
5. §5, §7, §8.
6. Fix, retest failed only, then commit one logical group at a time **when the owner says so**.
