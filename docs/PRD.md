# Conxa — Product Requirements Document

**Version:** 4.0 (plain-language business edition, 2026-12-06)
**Owner:** Conxa
**Based on:** [`Positioning-Local-First.md`](Positioning-Local-First.md), the owner's decisions of 2026-12-05.
**Technical version:** [`docs/archive/PRD-2026-12-06-v3.1.md`](archive/PRD-2026-12-06-v3.1.md). It has the exact rules, mechanisms and build status. Engineers should read that one and `TRD.md`.

This document says what Conxa is, who pays for it, and why. It is written for anyone in the company,
not only engineers.

**Labels used in this document:**
- **Ready** — customers can use it today.
- **Being built** — decided, but not finished.
- **Open questions** are only in section 16.

---

## 1. Conxa in one minute

**What it is:** an app that learns a computer task by watching a person do it once. After that, it
does the task itself, as often as needed, on that person's computer.

**The promise:** *"Show it once. It runs on your computer, the same way, every time."*

**Why a company buys it:**
- **Hours back.** Repetitive browser work (downloading reports, filing on government portals, updating
  client records) stops eating the team's week.
- **No data risk.** The work happens on the company's own computers. Client data does not go to Conxa
  or to any AI company while a task runs.
- **No IT project.** No coding, no integration, nothing to ask the websites for. If an employee can do
  it in a browser, Conxa can learn it.
- **Predictable cost.** A fixed monthly price per computer. Running a task 10 times or 10,000 times
  costs the same.
- **Control.** One admin decides who gets which tasks, approves every change, and sees a full record of
  who did what.

---

## 2. The problem we solve

### The hidden cost of small tasks

Every office has tasks that people do the same way every day or week:
- Download this month's statements from a bank portal.
- File returns on the GST or Income Tax website.
- Update a field for each client in the CRM.
- Copy figures from one system into another.

Each task takes minutes. Across a team and a year, they add up to thousands of hours of skilled
people's time.

This cost never shows up as one line in the budget. It shows up as:
- staff who are always busy,
- work that waits,
- two people who are the only ones who know how a task is done.

### Why nobody fixes it

| Today's option | Why it does not work for these tasks |
|---|---|
| **Build an integration** | Too expensive for a small task. Most of these websites offer no way to connect anyway. |
| **Traditional automation software (RPA)** | Needs specialist developers, costs a licence per robot, and breaks when a website changes. |
| **AI assistants that use the browser** | Work out the task from scratch every time, so they get it wrong some of the time. Every run costs money. Every page they see goes to an AI company. |
| **Hire or outsource** | Adds cost and still depends on people. |

### What companies are asking for

Companies want this work automated, **and** they want their data to stay inside the company. For
regulated offices (accounting firms, stockbrokers, banks, insurers, healthcare billing, government
bodies), keeping data in-house is often a legal or client requirement. No affordable product does both
today. That gap is our market, and it exists in every country.

---

## 3. Our answer, and what we choose not to do

### We do not try to do everything

The largest AI companies already sell assistants that try to do any task you describe. They have far
more money than we do, and they still fail on ordinary tasks. A real example:
1. On the NSE website, you open the side menu.
2. You pick from a list, then pick one of the options that appear.
3. You download a file from the new page.

If the website moves that list to another page, even the best assistant can fail.

A small company cannot win the "do anything" race, so we do not enter it.

### What we do instead

We make **simple and medium everyday tasks work reliably**, on the company's own computers, and we get
better every week.

### Why this is more reliable than an AI assistant

- **An AI assistant** works the task out fresh on every run. Every run is a new chance to make a
  mistake.
- **Conxa** uses AI only once, while learning the task. A person checks what it learned. After that,
  it does exactly the same checked steps every time.

Think of the AI assistant as a clever temp who has never seen your office. Conxa is a trained clerk
with a rulebook.

### Our six promises to customers

1. **Simple and medium tasks just work.** We build for success on these, not for demos of everything.
2. **A problem is fixed once, for good.** Every new kind of failure we see becomes a permanent fix for
   all customers.
3. **It asks instead of guessing.** When Conxa is not sure, it asks a person rather than do the wrong
   thing.
4. **Ask in plain words.** People can type a request in chat, such as "file GST for Sharma Traders",
   instead of filling forms.
5. **It stays out of the way.** Works on a normal office laptop, never takes over the mouse or
   keyboard, never slows down the person's own work.
6. **When something breaks, the person decides how to fix it.**

---

## 4. Who we sell to

### Our market

**Any regulated small or mid-size office doing repetitive browser work that cannot hand its data to an
AI company.** Examples: accounting and tax firms, stockbrokers, banks, insurers, healthcare billing,
logistics paperwork, HR and payroll portals. This market is global and large. Nothing in the product is
specific to one country or one industry.

We do not try to reach all of it at once. We start in one place, win there, and widen.

### Where we start: accounting firms and stockbrokers in India

This is our starting point, not the limit of the market. These are our first customers because:
- **The work is repetitive and high-volume.** They use the GST, Income Tax, MCA, TRACES, NSE and BSE
  websites every day.
- **The data is sensitive.** Client tax and financial records cannot be handed to outside AI companies.
- **The websites change rarely**, so automated tasks keep working.
- **Many staff do the same tasks**, so one taught task saves time across the whole office.

**Goal:** 5 design-partner customers in this industry by early March 2027 (90 days from 2026-12-05).

### Where we grow next

The same product, sold to the rest of the market above: banks, insurers, healthcare billing, logistics
and HR and payroll teams, in India and abroad. For them, "your data never leaves your computers" is
often what gets a product through their security review.

### A good customer has all of these

1. The task is done in a web browser.
2. It happens at least once a week.
3. It is a simple or medium task (section 8 explains the levels).
4. The company cares about keeping its data in-house.
5. Logging in to the website does not ask for a new one-time code every single time.
6. The office uses Windows computers. (Mac is being built and is not yet tested on a real Mac.)

### Who we do not sell to

| Not a fit | Why |
|---|---|
| One-off tasks, or tasks that need human judgement | No repetition means no payback. An AI assistant fits better. |
| Websites that change every week, or that block automation (CAPTCHAs, a new code at every login) | The task will not run reliably, and we never try to get around a website's protections. |
| Software that is not in a browser (desktop programs, mainframes) | Conxa works in web browsers only. |
| Collecting data from other companies' websites at large scale | Conxa does work an employee is already allowed to do. Nothing else. |

---

## 5. Who uses Conxa inside a customer

| Person | What they do | What they get |
|---|---|---|
| **Admin** (one per company, often the owner or IT lead) | Decides who gets which tasks, approves every new or changed task, chooses which AI the company uses, sees the full record | Control and peace of mind, without technical work |
| **Author** (anyone the admin allows) | Teaches Conxa a task by doing it once, answers its questions, tests it, sends it to the admin | Their own tedious work goes away, and the whole team benefits |
| **Staff** | See the tasks for their team, press Run, fill a short form, upload a spreadsheet, or ask in chat | Hours back every week, with no training needed |

**Everything works without technical knowledge.** Detail is always one click away for people who want
it, and never in the way of people who do not.

---

## 6. What the customer gets

These are our selling points. Each one is a business result.

| # | What the customer gets | Why it matters to the business | Status |
|---|---|---|---|
| 1 | **The same result every time** | Tasks are done the checked way on run 1 and on run 1,000. No surprises, nothing to supervise. | Ready |
| 2 | **Client data stays on the company's computers** | Meets client and legal expectations (including India's DPDP Act, 2023). Makes security reviews short. | Ready |
| 3 | **The company chooses its own AI** | A company can use Conxa's AI, its own AI account, or an AI on its own computers. Conxa never switches to its own AI without the admin's say. | Ready |
| 4 | **Anyone can teach a task** | No developers, no consultants, no IT project. The person who does the work today automates it today. | Ready |
| 5 | **It asks instead of making mistakes** | A wrong filing or payment costs far more than a pause. Conxa stops and asks when unsure. | Partly ready. Asking on every kind of doubt is being built. |
| 6 | **It copes with small website changes on its own** | A renamed button or moved menu does not stop the work or need a call to support. | Ready for many changes. The list grows every week. |
| 7 | **A fix is made once and reaches everyone** | When a website changes, one person fixes the task and every computer gets the fix after the admin approves it. | Ready by re-teaching. Fixing with AI help is being built. |
| 8 | **Easy roll-out to the whole office** | One download for everyone. New staff get their team's tasks automatically. People who leave lose access automatically. | Ready |
| 9 | **A full record of who did what** | Who taught, approved and ran each task, when, and whether it worked. Nobody can change the record. Useful for audits and clients. | Ready |
| 10 | **Works alongside the person** | Runs on a normal 8 GB office laptop while the person keeps working. Never takes over the screen. | Mostly ready. Not yet measured on a real 8 GB laptop. |
| 11 | **Hundreds of rows from one spreadsheet** | Upload a list of 48 clients and the task runs once for each, with a results sheet at the end. No row is ever done twice. | Ready. Scheduled lists are being built. |
| 12 | **Unlimited runs at a fixed price** | Using it more never costs more, so teams automate freely instead of rationing. | Pricing proposed (section 12) |

### Why competitors cannot easily copy this

- **AI assistant companies** earn money from the AI they run on every task. Offering "no AI while the
  task runs" and "your data never comes to us" would undo their business model.
- **Our rulebook grows with every customer.** Every new problem we fix makes every customer's tasks
  more reliable. A newcomer starts from zero.
- **Approval and control are built in.** Tools designed to "do anything" are not designed around an
  admin approving every change.

**The sentence for a sales meeting:** *"Anyone can record a task. Ours still works the same way six
months later, on your computer, with nothing leaving it."*

**Honest note:** the growing rulebook is a real advantage only once we have many customers. Until then,
we sell the design, not years of experience.

---

## 7. How it works, in plain words

### Teaching a task

1. **Show it.** The author does the task once inside Conxa.
2. **Answer a few questions.** Conxa asks about anything it is unsure of. Examples: "Is the client name
   different each time?" "Is this the final Submit that cannot be undone?" Every question must be
   answered before the task can be used.
3. **Check it.** The author reviews the steps in plain words and tests the task on their own computer.
4. **Send it to the admin.**

### Sharing it with the team

1. The admin approves the task.
2. The admin releases it to one or more teams, such as Accounts or Sales.
3. Every computer in those teams gets it automatically.

**Rules that protect the company:**
- Nothing reaches staff without the admin's approval.
- An author's drafts are private.
- New staff get their team's tasks automatically.
- Staff who leave are removed by the admin, and their computer loses every task.

### Running a task

Staff can start a task in five ways:
- press **Run**,
- fill a short **form**,
- upload a **spreadsheet** (one run per row),
- ask in **chat**,
- or set a **schedule**.

The task runs in Conxa's own browser window, so the person keeps using their own browser, mouse and
keyboard. Only one task runs at a time; others wait their turn.

---

## 8. Reliability: what we promise and how we prove it

### Task levels

We grow one level at a time. We sell a level only after it meets its target (below).

| Level | What a task at this level looks like | Example |
|---|---|---|
| **Easy** | One website, the same path every time, up to 15 steps | Log in, open a report, download it |
| **Medium-easy** | Lists to pick from, dates, pop-ups that sometimes appear, side menus | The NSE download task |
| **Medium** | Several pages or tabs, finding a row in a table, one run per row of a spreadsheet | Update a field for each client in a list |
| **Medium-hard** | "If this appears, do that", slow websites, two websites in one task | Download a statement from one portal, upload it to another |
| **Hard-easy** | Small website redesigns handled on their own | The same task still works after a minor redesign |

**Not yet offered:** tasks that need judgement, websites with CAPTCHAs, websites redesigned every week.

### Targets

We measure these on a fixed set of 50 real tasks on real websites, every night, on an ordinary 8 GB
laptop.

| What we measure | Target |
|---|---|
| Easy tasks that finish correctly, when the website has not changed | 99 in 100 |
| Medium tasks that finish correctly, when the website has not changed | 95 in 100 |
| Tasks that did something wrong | **Zero.** Stopping is acceptable; doing the wrong thing is not. |
| Time for a non-technical person to fix a task after a website change | 5 minutes or less |
| Share of problems Conxa already knows how to handle | Rises every week |

A level counts as reached once it meets its target for 14 nights in a row.

### How we talk about it

**We never say:**
- "100% reliable",
- "fixes itself every time".

**We say:** "Most small website changes are handled on their own. For the rest, Conxa tells you in
plain words, and you fix it in minutes." We always back this with the measured numbers.

---

## 9. When something goes wrong

### If someone is watching, Conxa asks. If nobody is, it stops safely.

| Situation | A person started the task | The task was scheduled |
|---|---|---|
| A pop-up asks a question Conxa was not taught | Asks the person | Stops and shows a notice on that computer |
| Two options look equally right | Asks the person (being built) | Stops and shows a notice |
| A step no longer works because the website changed | Offers the two choices below (being built) | Stops and shows a notice |
| The website itself is down or showing errors | Stops: "The website is having a problem. Try again later." | Same |

**Conxa never answers an important question on anyone's behalf.** Examples: "Confirm payment?"
"Overwrite existing record?"

### The two ways to fix a broken task (being built)

When a step fails because the website changed, Conxa asks the person:

> "This step didn't work. The website may have changed. Do you want to let an AI finish this run and
> fix the task? It will see this page."

**Option 1, let AI fix it:**
1. The AI finishes today's run, so the person's work gets done.
2. What the AI did is saved as normal steps, so future runs need no AI.
3. The fix goes to the admin. The admin approves it, or has chosen to approve fixes for that task
   automatically.
4. Every computer gets the fix.
5. The record shows that an AI made the fix, who allowed it, and who approved it.

**Option 2, re-teach it:** the person shows Conxa the broken part again. This takes 5 minutes or less.
The new version goes through the same approval.

**Either way, the task is fixed once, for everyone.**

---

## 10. Data and AI: what stays inside the company

### What leaves the computer

| Activity | Stays on the computer | Leaves the computer |
|---|---|---|
| Running a task | Everything: what was typed, read, seen and downloaded | Only a record line: who ran what, when, and whether it worked |
| Teaching a task | Saved passwords and logins | The recording goes to the AI that helps understand it. The finished task goes to the company's Conxa account. |
| Running from a spreadsheet | Every row and the results | Column names and 3 sample rows, only if the person asks the AI to suggest the matching |
| Chat | Task results | The person's message and task names, if chat uses an online AI. Nothing, if it uses the AI on the computer. |

**Advice to customers:** teach tasks using test data where possible.

### The company chooses its AI

The admin makes two separate choices:
- one AI for **teaching tasks**,
- one AI for **everyday help**: chat, reading spreadsheets, and fixing broken runs.

Each choice can be:
- **Conxa's AI** (the default),
- **the company's own AI account**, or
- **an AI on the company's own computers or server**, so nothing goes outside at all.

**Common setup:** a strong online AI for teaching (authors use test data), and an in-house AI for
everyday help, so daily work never leaves the company.

**The tasks themselves never use AI,** whichever AI the admin chooses.

### Rules we keep

- **No quiet switching.** If the company's own AI is down, Conxa says so. It never switches to
  Conxa's AI without the admin's permission.
- **Chat runs on the computer itself** on computers with 12 GB of memory or more. On smaller
  computers, the admin chooses what chat uses.
- **The company's AI keys** can stay inside its own network, so computers never hold them.

---

## 11. Competitor comparison

**For internal use only.** In public, we compare against types of product ("AI assistants",
"automation software"), never named products. The ratings below are our reading of what each company
says publicly as of December 2026. Check them before any customer sees this table.

| What the customer cares about | **Conxa** | **AI browser assistants** (Claude in Chrome, ChatGPT agent, Perplexity Comet) | **Enterprise automation** (UiPath, Automation Anywhere) | **Microsoft Power Automate Desktop** | **Browser recorder tools** (Axiom.ai, Bardeen) | **Custom scripts** (written by developers) | **App connectors** (Zapier, Make, n8n) |
|---|---|---|---|---|---|---|---|
| Staff can set it up without developers | **Yes** | Yes | No | Partly | Yes | No | Yes, but only for apps that offer connections |
| Same result every time | **Yes** | No | Yes | Yes | Partly | Yes | Yes |
| Client data stays in the company | **Yes** | No | Partly | Partly | Partly | Yes | No |
| Company can use its own AI | **Yes** | No | Partly | Partly | No | Not applicable | Partly |
| Copes with small website changes | **Yes, and measured** | Sometimes | Partly | Partly | Partly | No | Not applicable |
| Asks instead of making mistakes | **Yes** | Partly | No | No | No | No | Not applicable |
| Person can keep working while it runs | **Yes** | Partly | No | No | No | Yes | Yes |
| Admin approval and full record for the whole office | **Yes** | No | Yes | Yes | Partly | No | Partly |
| Cost of each run | **None** | AI charges on every run | Licence per robot | Free for basic use; paid for unattended use | Plan credits | Developer time | Per task |
| Affordable for a 15-person office | **Yes** | Yes | No | Yes | Yes | No | Yes |

### Where each one wins, and what we say

| Competitor | Where they are better | What we say |
|---|---|---|
| **AI browser assistants** | One-off tasks and new tasks never done before | "Use an assistant to explore. Use Conxa for work you do every week: the same result, nothing leaves your office, nothing to pay per run." |
| **Enterprise automation** | Desktop programs, large company-wide programmes | "Conxa is for browser work, and your own staff can set it up. No developers or robot licences needed." |
| **Power Automate Desktop** | Free on Windows, works closely with Microsoft Office | "Conxa never takes over your screen, asks instead of guessing, and copes with website changes on its own." |
| **Browser recorder tools** | Quick personal tasks | "Conxa is built for a whole office: approval, teams and a full record." |
| **Custom scripts** | Full control | "Only worth it if you have spare developers and one task that never changes." |
| **App connectors** | Apps that offer ready connections | "Use connectors where they exist. Conxa covers the websites that have none." |

---

## 12. How we make money

### Pricing approach

- **Sold to the whole office,** priced per computer, paid monthly or yearly.
- **Runs are unlimited.** A run costs Conxa nothing, so we never charge for it.
- **We charge for two things:**
  - **teaching tasks**, which uses AI and costs us money,
  - **AI help**: chat, spreadsheet reading and AI fixes.
- **A company that uses its own AI** uses none of our AI allowance.

### Proposed plans

Not yet decided. Prices are in INR, before GST.

| | Trial | Office | Company | Business | Enterprise |
|---|---|---|---|---|---|
| Best for | Trying it | A small firm or one team | A small company | Several departments | Large or regulated companies |
| Price per month | Free for 14 days | ₹5,999 | ₹19,999 | ₹49,999 | From ₹99,999 |
| Computers | 5 | 15 | 50 | 150 | 500 |
| New tasks taught per month | 15 in the trial | 50 | 200 | 500 | 1,000 |
| Runs | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |
| Data never used to improve Conxa's AI | No | ₹9,999 a month extra | ₹9,999 a month extra | Included | Included |
| Use the company's own AI | No | No | No | Yes | Yes |

**When the monthly AI allowance runs out:** AI help pauses until next month. The Run button, forms and
schedules keep working.

Full details and margins are in [`cost_model.md`](cost_model.md).

### Risks to the model

- **Teaching a lot, running little.** Such a customer costs us money but brings little revenue. The
  monthly limits on teaching cover this.
- **Value is felt every day, but the work happens at the start.** Renewals can feel less urgent once
  tasks are set up. The record of runs and time saved shows the value at renewal time.

---

## 13. How we measure success

### Customer success

- Hours saved per customer per month.
- Tasks run per computer per week.
- A second team in the same customer starts using Conxa without a sales call.

### Product quality

The reliability targets in section 8.

### Business

- Paying companies.
- Computers in use.
- Monthly revenue.
- Renewal rate.

---

## 14. Quick check before promising a task

### Stop if any of these is true

- The website asks for a new one-time code at every login.
- The website blocks automation (CAPTCHAs, bot protection).
- The website's terms forbid automated use.
- The task is not in a browser.
- Nobody in the company is allowed to do the task.

### Go ahead when all of these are true

| Question | Good answer |
|---|---|
| How often is it done? | At least weekly |
| Is it the same each time? | The same way in at least 8 of 10 cases |
| Does it need human judgement? | Fewer than half the runs; those moments become a pause for a person |
| Is its level offered yet? | Yes (section 8) |
| What does it cost today? | Minutes per run × runs per month is known |

**If a task fails this check,** say so plainly and move on. We never try to get around a website's
protections.

---

## 15. Principles we do not break

1. **Reliable over impressive.** A few kinds of task that always work beat many that sometimes work.
2. **No AI while a task runs.** AI helps teach and fix, only when a person says yes.
3. **Ask, don't guess.** A pause is better than a mistake.
4. **The customer's data stays with the customer.** Conxa's servers never see what a task typed or
   read.
5. **The admin decides.** Who gets what, which AI is used, and which changes go live.
6. **Never in the way.** Works on an ordinary laptop, never takes over the person's screen.
7. **Simple first, detail on request.** Nobody needs technical knowledge. Experts can still go deeper.

---

## 16. Decisions made and still open

### Decided by the owner (2026-12-05)

1. One app for everyone, on Windows and Mac. The separate run-only app, the per-company installer and
   the link to outside AI apps are gone.
2. Two AI choices for the admin: one for teaching, one for everyday help. No quiet switching to Conxa's
   AI.
3. Chat runs on the computer itself on computers with 12 GB of memory or more.
4. If someone is watching, Conxa asks. If nobody is, it stops safely.
5. A task fixed by AI goes to the admin for approval. The admin may approve a trusted task's fixes
   automatically.
6. Chat never sees what a task read or produced.
7. Once a person confirms how a spreadsheet's columns match a task, Conxa remembers it.

### Numbers set in this document, waiting for the owner's yes

| Item | Set to |
|---|---|
| Reliability targets | 99 in 100 for Easy, 95 in 100 for Medium, zero wrong actions |
| When a level counts as reached | 14 nights in a row on target |
| Time to fix a broken task | 5 minutes or less |
| Test set | 50 real tasks |
| "Same each time" check | 8 of 10 cases |
| Market | Regulated small and mid-size offices doing repetitive browser work, worldwide |
| Starting market and goal | Accounting firms and stockbrokers in India; 5 design partners in 90 days |

### Still open

1. **Plans and prices** (section 12): accept, change or reject.
2. **Which built-in chat AI** ships first.
3. **Using customer data to improve Conxa's AI:** the consent policy. A lawyer must check it against
   the DPDP Act, 2023 first.
4. **Scheduled tasks on websites that log people out:** how they stay logged in with nobody present.

---

## 17. Later, not now

### The vision, through Stage 5

**Everything runs locally, on the company's own AI. People are needed only where real thinking is
needed.**

Each stage builds on the one before:

| Stage | Conxa… | What it means |
|---|---|---|
| 1 (today) | **does** the work | Checked tasks run the same way every time, on the company's own computers |
| 2 | **thinks** | Our own AI runs inside the company, so even AI help never leaves it |
| 3 | **understands** | Conxa knows what work exists, how it flows, and where time goes |
| 4 | **runs** the operation | Conxa plans and runs the routine work; people make the decisions |
| 5 | **connects** companies | Work between companies moves directly from one company's Conxa to another's |

At the end of Stage 4, the routine work of the back office runs itself, inside the company. People
set the goals and rules, answer the questions that need judgement, and approve every change.
Stage 5 then connects these companies, so work between them moves the same way.

These stages come only after the targets in section 8 are met for Easy and Medium-easy tasks.

### Stage 2: more work, and our own AI

- **More work at once.** From one person running a task to a queue of work the office gets through,
  on the customer's own computers.
- **Our own small AI**, trained to fix broken tasks. It would run on the customer's own server, so
  even fixes never leave the company.
  - Customer data is used to train it only with each company's written permission, and never with
    real values.
  - India's push for home-grown AI (the IndiaAI Mission) and its data law favour this. Check the
    current scheme terms before planning around them.

### Stage 3: understanding the business

- **First step:** the record of runs already shows which tasks run, how often, how long they take and
  where they fail. A dashboard on it tells leaders where time goes and what to automate next.
- **Later:** leaders could ask questions in plain words.
- **Limit:** Conxa only recommends. People decide, and every change still needs the admin's approval.

### Stage 4: running the operation

- **From tasks to outcomes.** Leaders set goals and rules ("every filing on time", "a second person
  signs off any payment over ₹1 lakh"). Conxa plans the work, hands it to its own runs or to the right
  person, follows it through, and reports.
- **People only where thinking is needed.** Routine work runs on its own. A person is asked only for
  judgement: a decision, an exception, an approval. Everyone else's role moves from doing to
  supervising.
- **Everything local.** Planning, running and AI all happen on the company's own computers and its
  own AI (Stage 2). Nothing about the work leaves the company.
- **Rules still hold.** Conxa never answers a consequential question on anyone's behalf, the admin
  still approves every change, and every action is in the record.
- **Needs all three earlier stages:** reliable hands (Stage 1), a local brain (Stage 2), and knowledge
  of how the work flows (Stage 3).

### Stage 5: connecting companies

- **The problem.** Much work happens between two companies: a CA firm and its clients, a broker and
  its customers, a supplier and a buyer, a company and its payroll firm. Today it moves by WhatsApp,
  email, reminders and re-typing.
- **The idea.** When both companies run Conxa, their Conxas talk to each other directly. Example: the
  CA's Conxa asks the client's Conxa for the month's bills; the client's Conxa gathers them and asks
  the owner once, "Send these 42 bills to your CA?"; the bills arrive ready to use; the CA's Conxa
  files and sends back the receipt. People step in only for the decision that needs them.
- **Like UPI, for work.** UPI connected every bank so money moves in seconds. Conxa connects offices
  so work moves the same way.
- **Data stays with each company.** Each company's data stays on its own computers. Nothing is shared
  unless that company says yes, each time or by a rule its admin set. Conxa's cloud only helps the
  two sides find each other; it never sees what is sent.
- **Why it matters.** Every company that joins makes Conxa more useful to every company it works with
  (a network effect). Each customer brings in more customers: the CA brings its clients, the clients
  bring their partners. A competitor cannot copy a network that already exists.
- **Needs Stage 4:** each company's Conxa must already run its own side of the work.

---

## 18. What we stopped doing, and why

| Stopped | Why |
|---|---|
| Selling Conxa as "an AI that does any task" | A race against the largest companies that we cannot win |
| Connecting Conxa to outside AI apps (Claude Desktop and others) | Caused setup and support problems, and sent work through other companies' AI |
| A separate app for running tasks | One app is simpler to install, support and update |
| A different installer for each company | One download for everyone; signing in decides the company |
| Calling an AI automatically when a step fails | The customer's data would leave without anyone agreeing. Now the person chooses. |
| Selling mainly to software companies to pass on to their customers | Our focus is offices automating their own work |

---

## Final statement

Conxa is not an AI that tries to do anything, and not an IT automation project.

Conxa is a trained clerk on every computer in the office. Shown a task once, it does that task the
same way every time. The company's data stays in the office, the cost never grows with use, and a
person is asked whenever Conxa is not sure.

*Show it once. It runs on your computer, the same way, every time.*
