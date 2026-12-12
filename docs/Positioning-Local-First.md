# Conxa Positioning: Local Automation You Teach by Showing

2026-12-05 · Status: the owner's direction, plus Claude's suggestions. `PRD.md` was rewritten from it on 2026-12-06; its §16 tracks which decisions are made and which are open.

**How to read this.** Each section starts with what the owner has **decided**. Then come **suggestions**: how to build it, and where it clashes with how Conxa works today. Suggestions are advice, not agreed. Open questions are collected in section 19.

**In one paragraph.** Conxa is one app. A person teaches it a browser task by doing it once. AI helps while teaching; running uses no AI, happens entirely on the employee's computer, and keeps the company's data there. Reliability comes from rules written for every small situation that trips automation up, not from a smarter AI. When a run fails, Conxa stops and asks. The admin chooses whose AI is used, for building and for running, and can keep it all inside the company.

---

## 1. The position

**Decided.** Conxa lets people teach the computer a browser task by doing it once, then run it as often as they like. Teaching may use AI. Running does not: every run happens on the employee's own computer, and the company's data stays there.

**Why we do not try to do everything.** The biggest AI companies already sell browser agents that try to do any task you describe; Claude in Chrome, from a company worth around a trillion dollars, is one. Even these agents do not succeed every time. A real example: on the NSE website you open the sidebar, pick from a drop-down, pick one of the options that appear, and download a file from the new page. If the site changes, so the sidebar is gone and the drop-down moves to a separate page, even the best agent can fail. If companies with that much money cannot reach near-perfect "do anything", a small team cannot win that race. We will not run it.

**What we do instead.** Many companies have simple, repetitive browser work they want automated, and they do not want their data to leave. Our market is any regulated small or mid-size office doing repetitive browser work that cannot hand its data to an AI company: accounting and tax firms, stockbrokers, banks, insurers, healthcare billing, logistics paperwork, HR and payroll portals. That market is global and large, and it is ours. Indian accounting firms and stockbrokers are where we start (section 18), not the limit.

**Our promises:**

1. **Easy and medium workflows that succeed,** built on rules, not guesses (section 7).
2. **Every failure becomes a rule,** so the same kind of failure does not break a workflow twice (section 10).
3. **Ask, don't guess.** When Conxa is not sure, it asks instead of doing the wrong thing (section 12).
4. **Chat is core.** People ask for work in plain words, using the AI the admin chose (sections 4 and 13).
5. **Light and out of the way.** Built for a normal 8 GB laptop. Conxa never takes the screen, mouse or keyboard, or slows the computer (section 15).
6. **When a run fails, the person chooses how to fix it** (section 11).

**Suggested: why this can work.** An AI browser agent works out every task from scratch on every run, so every run is a new chance to be wrong. Conxa uses AI once, while building, and a person checks what it learned (Human Review). After that every run follows the same checked steps, helped by fixed rules. Conxa can be more reliable than a giant agent not because its AI is smarter, but because it uses no AI at run time. The agent is a clever temp who has never seen your office. Conxa is a trained clerk with a rulebook for small surprises.

Suggested line: **"Show it once. It runs on your computer, the same way, every time."**

Two cautions for marketing: never name a competitor's product in public material (compare against "AI browser agents" as a category), and never claim 100% (claim what you measure, section 9).

---

## 2. Building, preparing and running

**Decided.**

| | Building a workflow | Running a workflow |
|---|---|---|
| Who does it | The author, once | Anyone, many times, or a schedule or a trigger |
| Uses AI? | Yes, to understand the recording and ask good questions | No. Fixed steps, fully local |
| Where data goes | The recording may go to the Building AI | Nowhere. It stays on the computer |

AI is a tool for building. The finished workflow is a fixed set of steps, which makes it private, cheap to run and the same every time.

AI may also help **prepare a run**: read an uploaded list, a request typed in words, or messy values (section 14). It never **drives** the run. What it works out once, such as which column of a file goes into which input, is confirmed by the person and saved, so the next time needs no AI.

The one exception is a failed run, where the person may choose to let an AI finish it (section 11).

---

## 3. One app

**Decided.** There is a single app, called Conxa, where a person both builds and runs workflows.

- No separate Conxa Execute app.
- No installer built for each company. Everyone downloads the same app and signs in. What they see depends on who they are and which groups the admin put them in.
- No connection to Claude Desktop or other AI agents. Conxa brings its own AI (section 4).

**Suggested.** Today Conxa is four pieces: Build Studio, Conxa Execute, the runtime (which also serves AI agents over MCP), and a per-company installer.

- **Build Studio becomes "Conxa".** It already runs workflows locally for tests. It gains Execute's run screens and chat.
- **Show each person only what they need.** Someone who only runs workflows sees their list and a Run button. Building sits one click away for those allowed to build.
- **One download for everyone.** Today's installer carries the company's sync token and is built by Conxa's own build system. With one app, the sign-in says which company the person belongs to, which is simpler and safer.
- **Remove the agent connection.** The runtime stops being an MCP server and stops editing agents' settings files. That removes a whole class of setup and support problems ("Conxa is not showing up in Claude").
- **One thing to update,** so fixes reach people faster.
- **Watch memory.** Running a workflow must not load the building tools (section 15).

Several rules in `CLAUDE.md` describe the installer and the separate runtime. They change once this is confirmed.

---

## 4. Whose AI does the work

**Decided.** The admin chooses the AI for the whole company, in Conxa Cloud. Employees never choose. There are **two separate settings**:

| Setting | Jobs it covers |
|---|---|
| **Building AI** | Understanding a recording (text, screenshots and video); the understanding check, second opinion and questions; the 1-click fix |
| **Running AI** | Chat (section 13); preparing a run: reading an uploaded list, messy values, a request in words (section 14); fixing a failed run, only after the person says yes (section 11) |

Each setting is one of three choices:

- **Conxa's AI** (the default for both, until the admin changes it),
- **the company's own provider keys**, or
- **the company's own local model**, on its own server or on each computer.

The two settings are independent. A common choice: a strong cloud model for building, where authors record with test data, and a local model for running, so day-to-day work never leaves the company. The workflow steps themselves never use AI, whichever is set.

**Decided: setup installs a local model on computers with at least 12 GB of memory.** When Conxa is installed and set up on a computer, setup also installs a local model of about 1 billion parameters, so chat runs on that computer. This needs **at least 12 GB of memory**. On a computer with less, setup does not install it, and chat uses Conxa's AI or the company's provider keys instead.

**Suggested.** Enterprise plans can already bring their own key, but it only replaces the main text model. Extend it to every job in both settings.

- **Why two settings.** Building is occasional and needs a strong model that reads video and screenshots. Running jobs are frequent, small and closer to real data: chat routing suits a small model. Separate settings let the admin pay for strength where it matters and keep data in where it matters.
- **Simple by default.** The dashboard shows the two settings, each with one choice. Choosing a different AI per job inside a setting sits behind an "advanced" link.
- **Never fall back quietly.** Once the admin switches a setting, no job in it goes back to Conxa's AI on its own, even if the company's AI is down. The job waits, or fails with a plain message ("Your company's AI is not answering"). A silent fallback breaks the trust the product sells.
- **Jobs the company's AI cannot do.** Many models cannot read video, and a small model cannot fix a failed run (that needs screenshots and tool calls). The dashboard says so when the admin saves the setting. For each such job the admin chooses: skip it (building works from page structure and still frames, with more questions; a failed run is recorded again), or allow Conxa's AI for that one job. Never decide this for them.
- **Call the company's AI straight from the computer,** not through Conxa's cloud as model calls go today. Then the company's data never passes through Conxa's servers, and a model on a private network works at all.
- **Protect the keys.** Store them encrypted, send them only to the company's own computers, never show them to employees, never write them in logs or the audit trail, and let the admin replace them at any time. Where possible, let the company point Conxa at its own AI gateway, so no key leaves its network.
- **Test before saving.** A "Test this model" button on each setting checks which of its jobs the model can do (text, screenshots, video, tool calls). Keep a list of models Conxa has tested.
- **Be honest about quality.** Conxa's instructions are tuned for Conxa's model, and a weaker model builds worse workflows. Run the test set (section 9) on common models and tell admins which work well.
- **Billing.** A company on its own AI costs Conxa nothing for AI, which could mean a lower price or a different allowance.
- **Record it.** The audit trail notes which AI did each job, and when either setting changed.

**Suggested: the local model on each computer.**

- **Check memory once, during setup,** and say plainly what was chosen: "This computer has 8 GB of memory, so chat uses [Conxa's AI / your company's AI]." Show it again in settings.
- **The admin picks the fallback** for smaller computers: Conxa's AI or the company's provider keys. A company that wants no data in the cloud points smaller computers at a model on its own server instead.
- **A setup choice, never a quiet switch.** If the local model later stops answering, chat says so plainly; it does not move to a cloud model on its own.
- **Why 12 GB.** A 1 billion parameter model itself needs only about 1 to 2 GB. On an 8 GB laptop that would break the memory budget (section 15); from 12 GB up there is room for it beside the person's own work.
- **Download it in the background** after setup, so installing stays quick. Until it is ready, chat uses the fallback and says so.
- **Which model.** Chat only routes requests, so a small model is enough (roughly 0.3 to 2 billion parameters). Test candidates and tell admins which work well: FunctionGemma, Qwen3 0.6B and 1.7B, Gemma 3 1B, Llama 3.2 1B, run with llama.cpp or Ollama. This is also a natural first home for Conxa's own model (section 16).

---

## 5. How a workflow moves through the company

**Decided.** Each company has at least one admin (an admin can invite or promote more, owner 2026-12-12; any admin may remove another, never the last), who gives permissions, decides who gets which workflows, and sees the audit trail: who built what, who ran what, when, and whether it worked.

1. An employee builds a workflow. It is saved in their own space in the cloud. Only they can see it.
2. They submit it to the admin's company space.
3. The admin approves it and releases it to one or more groups, such as Sales or Accounts.
4. Everyone in that group gets it on their computer automatically.

When a new employee joins, the admin gives them access and picks their group. Every workflow of that group then appears on their computer. Nobody installs anything workflow by workflow.

**Suggested.** Groups, admin approval, release to a group and group sync were built in late November 2026, and roles already come from the server, never from what the app claims. Check what still needs finishing rather than rebuilding it.

- **What the cloud stores:** the workflows (steps, web addresses, button names) and the audit trail. Never the data a run types or reads, never screenshots or videos of runs, never saved sign-ins or passwords.
- **What the audit trail records:** who built, changed, approved, released and ran each workflow, when, on which computer, and whether it worked or which step failed. Never the values. Nobody, including the admin, can edit or delete an entry.
- **Drafts are private** and cannot be run by anyone else. Only an approved version reaches a group.
- **When someone leaves,** the admin removes them and their computer empties on its next sync. A revoked sign-in already behaves this way.
- **Regulated customers** may want the company space on their own server. Keep that possible; build it only when a customer asks.

---

## 6. What stays local, and what does not

**Suggested.** Put this table on the website:

| | Stays on the computer | Leaves the computer |
|---|---|---|
| Running a workflow | Everything the run types, reads, sees and downloads | Only the audit entry: who ran what, when, and whether it worked |
| Building a workflow | Saved sign-ins and passwords | The finished workflow, to the cloud. While building, the recording goes to the Building AI |
| Running from a list | Every row, and the results file | The headers and a few sample rows, to the Running AI, when there is no saved match yet |
| Chatting | Run results, and values typed into the form. With a local model, the whole chat | With Conxa's AI or provider keys: what the person types in chat, plus workflow names, input names and run status |

With the company's own local model in a setting, everything that setting covers stays inside the company.

**Be upfront that building may send data out.** Today that is TwelveLabs for video and models through OpenRouter for understanding. Tell authors to record with test data where they can, so the AI sees the shape of the task, not real records. Once the admin sets the Building AI to the company's own keys or model, the recording goes only there.

**What must change so running is fully local:**

| Today | Change |
|---|---|
| Tier B recovery calls a cloud model automatically when a step fails | Never automatic. It becomes the "let an AI fix it" choice, after the person says yes (section 11) |
| Execute chat uses a cloud model, and running often goes through chat | Chat uses the Running AI, and never receives run results (section 13) |
| Usage reporting sends run events to the cloud | Audit entries and failure types only. Never page content |
| Workflows sync from the cloud | Unchanged: a workflow is built output, not run data |

Tier A recovery already uses no AI and stays as it is.

---

## 7. Reliability comes from rules

**Decided.** Reliability on easy and medium tasks comes from writing a clear rule (an algorithm) for every small situation that trips a run up, the way software was built before AI. Example: the input says "QR", the drop-down has no "QR" but has "QR Recent", a 60 to 80% match, so Conxa picks "QR Recent" on its own. We write rules like this for picking options, finding rows, waiting for pages, closing popups and recovering from failed steps, one situation at a time.

These rules govern what happens **during a run**. Preparing a run from a list is the AI's job, not a rule's (section 14).

**Suggested: a safety pattern for every near-match rule.** A rule that picks the wrong option is worse than no rule. Two rules already work safely: the page resolver picks an element only if it beats the runner-up by a clear margin (0.15), and a list option picked right after typing must be the one option containing what was typed (none or several fail). Build new rules the same way:

1. **Score in order of trust.** Exact match, then "starts with", then "contains all the words", then spelling similarity last.
2. **Pick only a clear winner.** If "QR Recent" and "QR Old" match "QR" equally well, ask the person.
3. **Codes and numbers match exactly.** Account numbers, IDs, amounts, dates and short codes: "1234" never picks "12345".
4. **Be stricter before a step that cannot be undone,** such as Submit, Pay or Delete.
5. **Show the choice** in plain words: "You asked for 'QR'. I picked 'QR Recent' (closest match)."
6. **Learn the answer.** A confirmed or corrected pick is saved for that workflow, so next time it is an exact match.

A percentage alone is not a safe test: "QR" and "QA" are 50% alike by spelling and mean different things. Use the trust order and the clear-winner test, and tune numbers on real examples.

**Rules worth writing first** (led by what the test set fails on most): option picks (drop-downs, suggestion lists, radio buttons, tabs); dates and numbers in the site's format; finding a table row by its content, across pages; knowing a page has finished loading; closing cookie banners, notices and chat bubbles; confirming a download arrived; noticing an expired sign-in; recovering when an element moved, was renamed slightly, sits in a collapsed menu or moved to page 2. Each rule gets its own fixture tests, so a later change cannot quietly break it.

---

## 8. The difficulty ladder

**Decided.** We climb one rung at a time, and move up only when the rung below is solid: Easy, Medium-easy, Medium-medium, Medium-high, High-easy.

**Suggested contents.** Move up when the rung below hits its target on the test set (section 9).

| Rung | What it adds | Example |
|---|---|---|
| Easy | One site, same path, up to about 15 steps: typing, clicking, a simple drop-down, one download or upload, saved sign-in | Log in, open a report, download it |
| Medium-easy | Near-match picks, linked drop-downs, date pickers, popups that sometimes appear, sidebar menus | The NSE task |
| Medium-medium | Several tabs or pages, finding a table row, repeating for each row of a list, pages inside pages, results over several pages | For each client in a sheet, update a field in their record |
| Medium-high | Simple "if this is on screen, do that", slow sites, two sites in one workflow, reading a value and using it later | Download a statement from one portal, upload it to another |
| High-easy | Small site changes handled by rules, with no AI: a slightly renamed button, a moved menu item, a collapsed menu | The same task still works after a minor redesign |

Not on the ladder yet: CAPTCHAs, tasks that need judgement ("does this invoice look wrong?"), sites that redesign every week, and large redesigns. Large redesigns are what the failure choice in section 11 is for.

---

## 9. Honest self-healing, and how to measure it

**Decided.** Any automation is reliable only until the thing underneath changes. Self-healing fixes some breaks, never all: our rules heal the kinds of change we wrote rules for, and AI heals more but not everything. We never promise "self-heals everything". We say how much we heal, measure it and grow it. Whatever cannot heal, the person fixes quickly with AI help or by recording again.

**Suggested: five numbers per workflow and per rung.**

1. **Success rate while the site has not changed.** Measure a baseline first. A reasonable aim: 99%+ for easy, 95%+ for medium.
2. **Wrong-action rate.** Must be zero. A run that did the wrong thing is far worse than one that stopped.
3. **Time to fix after a site change.** Minutes, by the company's own person, not a Conxa engineer.
4. **AI-fix success,** and how often the fix held on the next local run.
5. **Self-heal rate by kind of change:** healed by rules, healed by AI, needed a person. Never one number for all changes. "Heals 90% of renamed buttons, 20% of moved menus" is honest; "heals 90% of breaks" is not.

How to say it: "Most small website changes heal on their own. For the rest, Conxa tells you in plain words and you fix it in minutes." Back it with the numbers.

Build a fixed test set of about 50 real workflows on real public sites, especially the Indian finance and government portals customers use, spread across the rungs. Run it nightly and keep a scoreboard. Include a real 8 GB laptop (section 15).

---

## 10. Every failure becomes a rule

**Decided.** Engineers study what went wrong, find the pattern and write an algorithm for it.

**Suggested: the antivirus model.**

1. Every failure gets a type: element moved, popup appeared, page slow, sign-in expired, layout changed, wrong tab, file did not download.
2. A known type is handled by its rule, locally, with no AI.
3. A new type is reported, with the company's permission, as the failure type and the page's shape, never its values. An engineer writes a rule and a test.
4. The rule ships to every customer in the normal app update.

AI fixes (section 11) are the best source: when the same kind of AI fix keeps happening, turn it into a rule and it stops needing AI. Track the share of failures that are a known type. It should rise every week.

---

## 11. When a run fails

**Decided.** A failed run never quietly calls an AI. Conxa stops and asks:

> "This step didn't work. The website may have changed. Do you want to let an AI finish this run and fix the workflow? It will see this page."

- **Yes:** the Running AI (section 4) looks at the page and finishes the run. What it did becomes a fix to the workflow, the fix goes to the cloud, and every computer using that workflow gets it, so the next run is fully local again.
- **No:** the person records the broken workflow again and sends out the new version, which reaches every computer that uses it.

Either way the workflow is fixed once, for everyone.

**Suggested: making the AI path safe.** This is the most valuable and riskiest feature: the one moment AI touches a live run.

- **Which AI.** The Running AI. If it cannot read screenshots and call tools, the "let an AI fix it" choice is not offered, and the person records again.
- **Before saying yes,** the person sees in plain words which AI, what it will see, and that a wrong click could happen.
- **How the AI drives.** Reuse the `agent_span` design: the AI picks numbered actions, never writes selectors, and any click that cannot be undone needs the person's confirmation.
- **The fix becomes fixed steps.** Save what the AI actually did as normal steps, built by Conxa's own code from the elements it clicked, never "let the AI do this part". Otherwise the next run needs AI again.
- **The fix goes through the admin.** An automatic update to every computer would skip the person in charge. The fix arrives in the company space as a new version showing which steps changed. The admin approves it in one click, or turns on auto-approve for a workflow they trust. The person who hit the failure still gets their run finished at once. The audit trail records that the fix came from an AI, who allowed it and who approved it.
- **Nobody there to say yes.** Scheduled and triggered runs stop cleanly and alert a person, who can run again with the AI option.
- **The website itself is broken** (offline, server error, rejected form): AI cannot fix that. Today's rule already ends those runs before any recovery. Keep it, and say "the website is having a problem, try again later".

**Suggested: making "record again" fast.** Goal: a non-technical person fixes a broken step in under five minutes.

- Say which step failed and what it expected, with a picture of the screen kept on the computer.
- "Show me this step again": re-record only from the broken step. Check how much Human Edit and the 1-click fix already cover.
- One button sends out the new version, through the same approval and sync.
- Keep the previous version, with a one-click way back.

---

## 12. Asking during a run

**Decided.** Ask, don't guess.

**Suggested.** Today's rule is that a run never stops to ask anyone unless its author asked for it. The new plan asks in two places: a near-match with no clear winner (section 7), and a failed run (section 11). Recommended: **ask when someone is watching, stop when nobody is.** A run a person started asks them. A scheduled or triggered run stops cleanly and alerts a person (email, WhatsApp or a desktop message). This changes "nothing pauses by default" in `CLAUDE.md`, so it needs the owner's decision.

---

## 13. Chat

**Decided.** Chat is a core part of Conxa, not an extra. People ask for work in plain words. Chat uses the Running AI the admin chose (section 4): Conxa's AI, the company's provider keys, or a local model, which setup installs on computers with at least 12 GB of memory.

**Suggested.** Chat only turns a request into an action: "run the GST filing for Sharma Traders" becomes "run this workflow with these inputs". People type real values into chat (client names, tax numbers, amounts), so three rules:

1. **Chat sees as little as possible:** workflow names, input names, run status ("failed at step 4") and what the person typed. Run results, such as a balance read off a page, are shown in the app and never sent to the chat model.
2. **Say plainly where messages go.** A line under the chat box: "Chat messages go to [Conxa's AI / your company's AI / the AI on this computer]. Workflows still run on this computer."
3. **A company that wants no data in the cloud uses a local model:** on each computer with enough memory, and on its own server for the rest. Then chat, like running, stays inside the company.

The Run button and form stay alongside chat. Both reach the same result, and a person who prefers a form never has to type a request.

**Make the model's job easy,** so even a small local model can do it: a small fixed menu of tools (list my workflows, run one, show status, create a schedule), short tool descriptions, and a forced output format so it can only produce a valid tool call. Code checks every value, and Confirm cards still guard anything with a side effect. Chat only routes: it does not run workflows and does not fix them.

---

## 14. Running from a list

**Decided.** A person with a CSV of 48 clients does not type 48 forms. They upload the file, Conxa matches its columns to the workflow's inputs and shows the match, and after one click runs the workflow once per row, on the computer. They get a results file: done, or failed and why, for every row.

**Decided: the AI reads the list, not a matching algorithm.** Understanding the file (which column goes into which input, and what messy values mean) is done by the Running AI (section 4), not by name-matching rules. Real files are too varied for rules: "Party", "Amt" and "Col1" carry no names a rule can trust. Running the rows stays fixed steps, with no AI.

**Suggested.**

1. An "Upload a list" button (CSV or Excel) sits next to the single-record fields.
2. The AI reads the headers and a few sample rows. It proposes which column goes into each input, and how to read each one (dates, amounts, "Rs 4,85,000" as 485000).
3. Show the match and ask once: "Column 'Client Name' goes into Client name. 48 rows. 2 rows have no Amount." The person can change any line.
4. Save the confirmed match for that workflow. Next month's file with the same columns runs with no questions and no new AI call. If the columns change, the AI reads the file again.
5. Code applies the confirmed match to every row, on the computer. The AI never fills rows one by one.
6. Run one row at a time. A failed row is marked and the next runs, unless the failure would hit every row (sign-in expired, site down); then the batch stops.
7. Return the same rows with a status column, plus columns for values read during the run (a filing number, a balance).

**What the AI sees:**

| Job | What AI does | What AI sees |
|---|---|---|
| Matching columns to inputs | Proposes the match and how to read each column; the person confirms; it is saved | The headers and a few sample rows |
| Values the saved reading cannot convert | Converts only those | Only those values |
| A request in words ("only clients due this week") | Turns it into a filter; code applies it locally | The request and the column names |
| Inputs that are not a table (a PDF invoice, an email) | Reads out the inputs | The document. Medium-high rung or above |

The AI reads the shape of the file, not every row. If it read every row, data would leave the computer on every batch, a 10,000-row file would cost money every month, and the AI could slip on row 7,412. A saved, confirmed match is private, free and the same every time.

**If the company's AI cannot read the file,** say so plainly and let the person match the columns by hand. Never fall back to Conxa's AI quietly (section 4).

**Batch safety:**

- Check every row for missing or invalid values before the first run.
- For a workflow that submits, pays or deletes, show a summary ("This will submit 48 filings") and ask once for the whole batch.
- Never run a row twice when a stopped batch restarts.
- Scheduled batches pick up a file from a set folder, use the saved match and ask nothing. A file whose columns no longer match stops and alerts a person (section 12).

---

## 15. Light enough to share the computer: the 8 GB rule

**Decided.** Everything is designed for a normal 8 GB laptop. People keep doing their own work while a workflow runs.

**Suggested.** Treat this as a design rule for every feature, not a final check. On 8 GB, Windows takes about 2.5 to 3 GB and the person's work (many browser tabs, Excel, Teams or WhatsApp) another 2 to 3 GB, leaving Conxa about 2 GB at its busiest. Targets, to confirm by measuring:

| Conxa is... | Target memory |
|---|---|
| Waiting in the background | Under about 300 MB |
| Running a workflow | Under about 1 GB (app plus one browser page) |
| Building a workflow | More is fine: building is occasional and the author is present |

The local chat model is not counted here: setup installs it only on computers with at least 12 GB (section 4).

While a run is going:

- **Use Conxa's own browser,** never the person's. A run's page already behaves the same whether on screen or hidden.
- **Never take the mouse, keyboard or focus.** No window jumps to the front. The person's clicks never reach Conxa's page, and Conxa's clicks never reach the person's apps.
- **Never use the clipboard,** which would overwrite what the person copied.
- **Run at low priority,** so the person's apps stay smooth.
- **One run at a time by default;** others queue.
- **Let go of memory when idle:** close the run's browser afterwards, and keep building tools unloaded.
- **Interrupt quietly:** a small notification, never a pop-up mid-work.

Test on a real 8 GB laptop in the nightly set, with a script copying office use (20 browser tabs, Excel, a video call). A feature that breaks the budget is not finished.

---

## 16. Later: Horizons 2 and 3

**Decided.** Both are set aside until this plan is built and working.

- **Horizon 2, our own model.** Real use produces high-quality data on how browser work is done and how it fails. That data can train a model to compete with Claude and the Chinese open models. India is likely to support a homegrown model, and Conxa can win the Indian market by helping companies run AI locally, on trust.
- **Horizon 3, operational intelligence.** Conxa already has scheduling and triggers. Connect our own model and Conxa both does the work and understands it.

**Suggested.**

- **"Your data stays local" and "we train on your data" pull against each other.** Training data must be opt-in per company in a written agreement, cleaned to the shape of the work (never values), and topped up from sources with no customer risk: our own recordings on public sites, paid contributors, generated examples. AI fixes (a failure plus the steps that solved it) are exactly what a browser-fixing model needs, so ask consent to keep them, cleaned, from day one.
- **Beating Claude at everything is not winnable on a startup budget.** The better target is a small specialist model that fixes broken browser steps, fine-tuned from an open model whose licence allows commercial use. Conxa could ship it as a ready-made option for the Running AI, on the company's own server, so even fixes stay local.
- **India.** The IndiaAI Mission funds compute for Indian-built models, and the DPDP Act, 2023 pushes companies to keep data in-house. "Sovereign, local AI" sells to government bodies, public-sector banks and regulated firms. Check current scheme terms before planning around them.
- **Horizon 3 starts with the audit trail.** It already shows which tasks run, how often, how long they take and where they fail. A dashboard on it needs no model; our own model later adds "explain this" and "what should we automate next". `docs/artifacts/horizon-3-operational-intelligence.md` fits this direction: captured data stays in the company's own storage.

---

## 17. What to stop leading with

- **"AI agent does any task."** That is the race we chose not to run. The `agent_span` machinery stays, but its main job becomes the AI-fix path (section 11).
- **Any part of running that needs the cloud.** Each one is a reason a regulated customer says no.
- **Per-company installers, a separate Execute app, and the link to outside AI agents.** All go under the one-app plan (section 3).

---

## 18. Suggested order for the next 90 days

1. **Make running fully local** (section 6): no automatic Tier B, no run results to chat, audit entries only.
2. **Merge into one app** (section 3), with a run-only view for non-builders, and the local chat model in setup (section 4).
3. **Finish the admin flow and audit trail** (section 5) on what exists.
4. **Build the 50-workflow test set** with a nightly scoreboard (sections 8 and 9).
5. **Write the first rules** (section 7), led by the test set's most common failures, and climb the ladder.
6. **Build the failure choice:** "let an AI fix it" and "record again" (section 11).
7. **Sign 5 design-partner customers in one industry.** A strong candidate in India: CA and accounting firms and stockbrokers, who work daily on GST, Income Tax, MCA, TRACES, NSE and BSE portals. The work is repetitive and high-volume, the data is sensitive, and the portals change rarely. Confirm with customer conversations before committing.

---

## 19. Decisions needed from the owner

1. **One app** (section 3): confirm Conxa Execute, the per-company installer and the outside AI-agent connection are all retired, and what happens to customers already using them.
2. **Company AI settings** (section 4): confirm nothing ever falls back to Conxa's AI without the admin's say, and whether the two settings are on every plan or only higher ones.
3. **Local model** (section 4): which model ships first, and whether the admin or Conxa picks the fallback for computers under 12 GB.
4. **Near-match picks** (section 7): confirm the safety pattern, especially "ask when there is no clear winner" and "codes and numbers match exactly".
5. **Approving AI fixes** (section 11): admin approval for every fix, or auto-approve allowed per workflow?
6. **Asking during a run** (section 12): ask when watched, stop and alert when not. This changes "nothing pauses by default".
7. **Chat** (section 13): confirm run results are never sent to it.
8. **Lists** (section 14): confirm a confirmed column match is saved and reused, rather than the AI reading every file afresh.
9. **The first industry** (section 18).
10. **Data consent policy** for keeping AI fixes and any future model training (section 16).

Once decided, update `PRD.md`: this is a company-level strategy change, which is exactly when that document changes.
