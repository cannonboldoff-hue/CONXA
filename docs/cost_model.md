# Conxa Plans, Costs and Revenue

**Last updated:** 2026-12-05
**Status:** Proposal, built from [`Positioning-Local-First.md`](Positioning-Local-First.md). These plans are not yet in the code or on the website. Section 11 lists what must be built.
**Previous version:** [`docs/archive/cost_model-2026-12-05.md`](archive/cost_model-2026-12-05.md)

Costs are in USD, prices in INR before GST, at an indicative **₹83 = $1**. Figures marked *assumed* are not measured.

## 1. Summary

- **Conxa is sold for the whole office.** It goes on every computer, and the admin controls everything.
- **A free 14-day Trial and four paid plans,** priced by computers: Office ₹5,999 (15), Company ₹19,999 (50), Business ₹49,999 (150), Enterprise from ₹99,999 (500). That is ₹400 down to ₹200 per computer per month.
- **Each plan has two monthly pools:** builds, and AI credits for everything else that uses AI. Runs are unlimited while the plan is on.
- **Data privacy** is included in Business and Enterprise, and is a **₹9,999 a month add-on** on Office and Company. Without it, building and chat data are used to train Conxa's AI. Your own AI comes only with Business and Enterprise.
- **Three add-on bundles** add computers, builds and AI credits together.
- **With DeepSeek,** a typical month keeps **70–80%** on monthly billing (**65–76%** on annual) and a worst month **59–69%** (**51–63%**). The privacy add-on raises these.
- **With Claude Sonnet 5 these prices do not work.** The production settings file sends Business to Claude today. Change that before selling.
- **Fix before the first office with more than 20 people:** the sign-in service caps a company at 20 members unless a $100 a month add-on is bought.

## 2. Plans

This is the table as a company sees it on the website.

| | **Trial** | **Office** | **Company** | **Business** | **Enterprise** |
|---|---|---|---|---|---|
| Best for | Trying Conxa | A small firm or one team | A whole small company | Several departments | Large or regulated companies |
| **Price per month** | **Free for 14 days** | **₹5,999** | **₹19,999** | **₹49,999** | **From ₹99,999** |
| Price per year (2 months free) | — | ₹59,990 | ₹1,99,990 | ₹4,99,990 | From ₹9,99,990 |
| Computers (each can build and run) | 5 | 15 | 50 | 150 | 500 |
| Builds per month | 15 in the trial | 50 | 200 | 500 | 1,000 |
| AI credits per month | 2M in the trial | 5M | 25M | 75M | 150M |
| Workflow runs | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |
| Scheduled runs on your computer, admin controls (groups, approval, who may build) and full activity history | ✓ | ✓ | ✓ | ✓ | ✓ |
| Data privacy: your data is never used for training | — | Add-on, ₹9,999 a month | Add-on, ₹9,999 a month | ✓ | ✓ |
| Your own AI, or a local model | — | — | — | ✓ | ✓ |
| Reports | Basic | Basic | By person and workflow | Also by group, with export | Custom |
| Support | Self-serve | Email | Email, 1 working day | Priority, with onboarding call | Named contact, rollout help |
| Your own storage, single sign-on, custom contract | — | — | — | — | ✓ |

Prices exclude GST. Builds and AI credits are shared by the whole company. AI credits are used for help while building, chat, reading uploaded lists and AI fixing a failed run. Runs are unlimited while your plan is active and stop when it is switched off. On Trial, and on Office and Company without the data privacy add-on, what you send while building and chatting is used to improve Conxa's AI; what your runs type, read or download stays on your computer on every plan.

## 3. Add-ons

### More computers, builds and AI credits

| | **Add-on Small** | **Add-on Medium** | **Add-on Large** |
|---|---|---|---|
| **Price per month** | **₹2,999** | **₹7,999** | **₹19,999** |
| Extra computers | 5 | 15 | 50 |
| Extra builds per month | 20 | 60 | 150 |
| Extra AI credits per month | 2M | 6M | 15M |

For every paid plan, not the Trial. Added or stopped monthly, and can be bought more than once.

### Data privacy

| | **Data privacy add-on** |
|---|---|
| **Price per month** | **₹9,999** |
| Price per year (2 months free) | ₹99,990 |
| For | Office and Company (included in Business and Enterprise) |
| What you get | Nothing you send is used to train Conxa's AI |

It covers the whole company. It does not include your own AI or a local model.

### How the add-ons compare with moving up

| Choice | Computers / builds / credits | Data privacy | Per month |
|---|---|---|---|
| Office + privacy | 15 / 50 / 5M | yes | ₹15,998 |
| Office + two Medium | 45 / 170 / 17M | no | ₹21,997 |
| **Company plan** | 50 / 200 / 25M | no | **₹19,999** |
| Company + privacy | 50 / 200 / 25M | yes | ₹29,998 |
| Company + two Large | 150 / 500 / 55M | no | ₹59,997 |
| **Business plan** (also own AI) | 150 / 500 / 75M | yes | **₹49,999** |

A company that grows a lot, or wants privacy and more room, gets more by moving up.

| Cost to Conxa (internal) | Small | Medium | Large | Privacy |
|---|---|---|---|---|
| Worst-case cost, DeepSeek | about $4 | about $11 | about $28 | none |
| Margin before fees and support | 90% | 89% | 88% | all of $120, less the training data given up |

With the privacy add-on, monthly billing:

| | Office + privacy | Company + privacy |
|---|---|---|
| Revenue | $193 | $361 |
| Typical / worst margin | 89% / 86% | 86% / 78% |

## 4. How the plans work

### Rules

- **A computer** is a laptop or desktop signed in during the last 30 days. The admin can remove one and reuse its place. When all places are used, new computers wait; existing ones keep working.
- **A build** is one compile of a recording. Its video is included, with no limit on length.
- **Runs are unlimited while the plan is on.** No usage limit ever blocks a run.
- **When builds run out,** new builds wait.
- **When AI credits run out,** the building chat, auto-fix, run chat and AI fixes wait. Editing by hand, the forms and the Run button still work.
- **When the plan is off** (cancelled, unpaid, or the trial has ended), runs, schedules and building stop. Nothing is deleted, and everything works again on renewal. The admin should be warned 7 days before (*proposed*).
- **Trial builds and credits** cover the whole 14 days.

### What AI credits cover

One credit is one AI token.

| What the person does | Uses | About how many credits | DeepSeek cost | Built? |
|---|---|---|---|---|
| Build a workflow from a recording, including video | 1 build | none | $0.12 | Yes |
| Help while building: questions, change requests, test auto-fix, 1-click fix | AI credits | 200K per workflow | $0.09 | Yes |
| Chat to run, list, check or schedule | AI credits | 3,500 per message | $0.0016 | Yes |
| Let AI finish and fix a failed run, or run a step an author gave to AI | AI credits | 165K per time | $0.07 | Fix: no (LF-6). AI step: yes |
| Read a new uploaded list (once, then saved) | AI credits | 6K | $0.003 | Yes |
| Press Run, or a scheduled run | nothing | none | $0 | Yes |

All sizes are *assumed*. The chat message is sized from what the code sends (workflow and input names, the last five runs, a message of at most 1,000 characters) and grows with the number of workflows a person can see.

| What a plan's credits buy, if spent on one thing | Trial | Office | Company | Business | Enterprise |
|---|---|---|---|---|---|
| Workflows helped while building | 10 | 25 | 125 | 375 | 750 |
| or chat messages | about 570 | about 1,400 | about 7,100 | about 21,000 | about 43,000 |
| or AI fixes | 12 | 30 | 150 | 450 | 900 |

Credits cover building help for half to three quarters of a plan's builds (Trial 10 of 15, Office 25 of 50, Company 125 of 200, Business 375 of 500, Enterprise 750 of 1,000), before any chat. Office is the tightest. Measure real help per workflow with the first customers.

The admin sees one bar, "AI credits used", with a breakdown by person and by what used them.

On Business and Enterprise, work done by the company's own AI or a local model uses no credits, because Conxa pays nothing. Builds are still counted.

### Data privacy and training

| | Data privacy off: Trial, Office, Company | Data privacy on: Business, Enterprise, or the add-on |
|---|---|---|
| Recordings, screenshots and video sent while building | Used to train Conxa's models | Used only to do the job |
| Building chat, run chat messages, pages an AI sees while fixing a run | Used to train Conxa's models | Used only to do the job |
| What a run types, reads or downloads | Stays on the computer | Stays on the computer |
| Saved sign-ins and passwords | Never sent | Never sent |

Conditions for training (*proposed*):

- The admin is told in plain words and agrees before the first recording. It is written in the terms and the privacy policy.
- Typed values, names, numbers and addresses are removed first, and passwords are never kept. Video and screenshots are not trained on until cleaning them is proven.
- Turning data privacy on stops all further use. A company can ask for its stored data to be deleted.
- Authors are told to record with test data.

Have a lawyer check this against the DPDP Act, 2023 before any data is kept for training.

## 5. What the admin controls

| Control | Built today? |
|---|---|
| Who is in the company, and removing them (their computer empties at its next sync) | Yes |
| Groups, and which workflows each group gets | Yes |
| Who may build | Yes |
| Approval before any workflow reaches others | Yes |
| Activity history: who built, approved, released and ran what, on which computer | Yes |
| AI limits per person | Yes |
| Own AI for building and running (Business, Enterprise) | Yes, but not yet limited to those plans |
| Data privacy on or off | No; to build |
| Approving fixes an AI made to a failed run | No (LF-6) |
| One list of computers: person, last seen, app version, remove, pause | Not checked; treat as to build |
| Changes reaching computers without anyone opening the app | Not found; to build |
| Installing on many computers at once by the office's IT person | No; to build |

The last three matter most for a product on every computer. An employee only downloads, signs in, finds their group's workflows, and presses Run or asks in chat.

## 6. What it costs Conxa

### Provider prices (checked 2026-12-05)

| Item | Price |
|---|---|
| DeepSeek V4.1 Flash, planning price | $0.30 input, $1.20 output per 1M tokens, plus OpenRouter's 5.5% |
| DeepSeek V4.1 Flash, priority hosts (stress case) | $0.60 / $2.40 |
| DeepSeek V4.1 Flash, cheapest host | $0.02 / $0.20 |
| Claude Sonnet 5 | $2.00 / $10.00 |
| TwelveLabs Pegasus 1.6 video | $1.75 an hour, $7.50 per 1M output tokens, $99 a month plan |
| Decision model | $0.10 per 1M input tokens |

TwelveLabs says existing customers move to new plans on 4 January 2027. Recheck then.

Sources: [OpenRouter endpoints](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1017/endpoints), [OpenRouter pricing](https://openrouter.ai/pricing), [DeepSeek](https://api-docs.deepseek.com/quick_start/pricing), [TwelveLabs list price](https://www.twelvelabs.io/list-price), [Clerk](https://clerk.com/pricing), [Render](https://render.com/pricing).

### Unit costs

Planning sizes are set well above the measured averages: a fresh 15-step compile is 52K input and 36K billed output (including hidden reasoning); a cached recompile is 15K and 9K.

| | DeepSeek | DeepSeek stress | Claude |
|---|---|---|---|
| Fresh compile with 90 s video | $0.12 | $0.19 | $0.53 |
| Cached recompile | $0.016 | $0.032 | $0.12 |
| Blended build (20% fresh) | $0.037 | $0.063 | $0.20 |
| 1M AI credits, typical / worst | $0.41 / $0.46 | $0.82 / $0.92 | $2.80 / $3.20 |

About half of a fresh DeepSeek compile is video.

### Per computer

| Item | Per computer per month | Basis |
|---|---|---|
| Running workflows | $0 | No AI |
| Sign-in | $0 up to 50,000 retained users, then $0.02 | Clerk list price |
| Sync, run reports, history storage, downloads | under $0.05 | *Assumed*: 100 runs a month, about 5 KB each |
| Chat on Conxa's AI | up to $0.23 | The computer's share of the credits, about 85 to 140 messages |
| Chat on a local model or the company's own AI | $0 | Business and Enterprise |

A computer brings in $2.40–4.80 a month. If every computer checked for changes every 15 minutes in working hours, 10,000 computers would make about 11 requests a second, which one mid-size server should carry (*assumed*, load test it).

### Video has no limit

| If every build used a recording of | Fresh compile | Worst-month margin, Office / Company / Business / Enterprise |
|---|---|---|
| 90 seconds (planned) | $0.12 | 67% / 69% / 67% / 59% |
| 3 minutes | $0.18 | 63% / 64% / 62% / 54% |
| 5 minutes | $0.26 | 57% / 57% / 55% / 47% |
| 10 minutes | $0.46 | 43% / 41% / 39% / 31% |

Typical months barely move (67–76% even at 10 minutes). Measured recordings (237, test sites, 2026-11-28) have a median of 14 seconds, a mean of 21 and a 90th percentile of 45. Measured workflows (249) have a median of 8 steps, a mean of 12 and a 90th percentile of 21.

## 7. Margins per plan

- **Typical month:** 60% of builds at the blended cost, half of the AI credits.
- **Worst month:** every build fresh, every credit used.
- **Always included:** $0.05 per computer, $1 per company for sign-in, 2.5% payment fees (*assumed*) and a support reserve (*assumed*).

| DeepSeek, planning price | Office | Company | Business | Enterprise |
|---|---|---|---|---|
| Revenue, monthly / annual billing | $72 / $60 | $241 / $201 | $602 / $502 | $1,205 / $1,004 |
| Support reserve | $12 | $30 | $80 | $250 |
| Typical: AI and video / total cost | $2 / $18 | $10 / $49 | $27 / $130 | $53 / $359 |
| **Typical margin, monthly / annual** | **75% / 71%** | **80% / 76%** | **78% / 75%** | **70% / 65%** |
| Worst: AI and video / total cost | $8 / $24 | $36 / $76 | $96 / $199 | $192 / $498 |
| **Worst margin, monthly / annual** | **67% / 61%** | **69% / 63%** | **67% / 61%** | **59% / 51%** |
| Stress price: typical / worst, monthly billing | 73% / 59% | 76% / 59% | 75% / 56% | 66% / 48% |
| Claude Sonnet 5: typical / worst, monthly billing | 60% / 20% | 59% / 7% | 55% / -1% | 47% / -9% |

**Margin rule:** at least 65% typical and 50% worst, on both billing periods, at the planning price. All paid plans meet it, without counting the privacy add-on. Enterprise has the least room, so do not discount below ₹99,999.

**A Trial** costs about $17 and at most $19, mostly the support reserve.

## 8. Fixed costs and unit economics

| Fixed each month at launch | Cost |
|---|---|
| Sign-in: Clerk Pro and the business add-on | $125 |
| Server, database and workspace (Render) | $69 |
| Website hosting | $20 (*assumed*) |
| TwelveLabs Pro | $99 |
| Code signing, Apple account, Mac builds, an 8 GB test laptop | $150 (*assumed*) |
| **Total** | **about $465** |

Clerk includes 100 companies; each further one is about $1. Single sign-on includes one connection; each further one is $75 a month, so price it into Enterprise.

| Companies (Office / Company / Business / Enterprise) | Computers | Revenue / month | Typical margin | Worst margin |
|---|---|---|---|---|
| 10 (6 / 3 / 1 / 0) | 390 | $1,759 | 52% | 42% |
| 100 (60 / 30 / 9 / 1) | 4,250 | $18,192 | 75% | 64% |
| 500 (300 / 150 / 45 / 5) | 21,250 | $90,958 | 77% | 66% |
| 2,000 (1,200 / 600 / 180 / 20) | 85,000 | $363,831 | 77% | 66% |

Monthly billing, DeepSeek, no privacy add-ons. Hosting is *assumed* to grow to $200, $600 and $2,000 a month.

**Break-even without salaries:** about 3 Company customers. Salaries are not counted: every $5,000 of monthly team spending needs about 26 Company or 11 Business customers on top.

## 9. Which AI

**Use DeepSeek V4.1 Flash on every plan.** Plans do not differ by model.

1. Record the 50-workflow test set and run it on DeepSeek and Claude. The scoreboard that scores it exists.
2. If Claude builds clearly better, sell it as a separate add-on, or let Business and Enterprise bring their own key.
3. Pin one or two reliable hosts, so work does not drift to priority prices.
4. Update the privacy policy, which names the models each plan uses.

DeepSeek reads text and images, not video. Whether it can fix a failed run well enough has not been tested.

## 10. How to sell and roll out

1. **One industry first:** accounting firms and stockbrokers in India, who repeat the same portal work daily.
2. **Five design partners** get the Company plan free for 90 days, then half price for a year, for weekly feedback and a case study. Company includes training use, so each agrees in writing or is given the privacy add-on free. Cost: about $650 in total.
3. **Roll out in three steps:** the admin and one builder make three workflows in week one; one team gets them in week two; the whole office after a week without surprises.
4. **Show the saving.** A monthly page for the admin: runs, success rate, hours saved, computers active. This is what renews the plan.
5. **Test the value:** ₹400 a computer is paid back if it saves one person about two hours a month at ₹200 an hour (*assumed*).
6. **Bill yearly where possible.** Automatic monthly charges above ₹15,000 may need the customer's approval each time in India; confirm with the payment provider.
7. **Watch support.** It is the largest cost. Every failure turned into a rule lowers it. If a plan's reserve is not enough, raise that plan's price before cutting anything else.

## 11. What must be built before selling

Found by reading the code and the settings files in the repository.

| Today | Needed |
|---|---|
| `.env.prod`: Trial and Team pools use DeepSeek, Business uses `claude-sonnet-5`, Enterprise can use any pool. The live server was not checked | DeepSeek on every plan |
| Sign-in uses Clerk organizations, capped at 20 members without the add-on | Buy the add-on |
| Server and database are on Render's free plan | Move to paid |
| ~~Old plan names, prices and seat limits~~ Done 2026-12-07: billing, pricing page and public docs show these five plans (add-on prices still only on this page) | These plans and add-ons |
| Limits count builder machines | Count every signed-in computer |
| A monthly video-seconds limit per plan | Remove it; keep an alert for unusual use |
| One combined AI allowance already covers building chat, fixes, AI steps and run chat | New amounts, shown as "AI credits" |
| ~~Own AI can be set on any plan~~ Done: saving it needs Business or Enterprise (a downgraded company keeps what it already saved) | Business and Enterprise only |
| Privacy policy says nothing about training; no consent, cleaning or training store | All four before any data is used |
| No data privacy switch or ₹9,999 add-on | Billing for the add-on, and a switch the training step obeys |
| ~~Runs happen on the computer with no plan check~~ Done 2026-12-07: the cloud sends the plan with sign-in and sync, the computer keeps it and refuses runs and schedules once the plan is off (`runtime/app/plan_gate.js`). The 7-day warning is not built | Check the plan, remember the paid-until date when offline, stop runs and schedules after it |
| Changes arrive when the app starts or when asked | Background sync, computer list, bulk install |
| AI fixing a failed run does not exist, and no local model is installed | LF-6 and LF-4 |

## 12. Risks

| Risk | Response |
|---|---|
| A failed payment stops a customer's daily work | Warn 7 days ahead, retry the payment, bill yearly |
| Accountants and brokers refuse training use | The privacy add-on; watch how many buy it and how many walk away |
| Privacy as a paid extra looks like charging for trust | Say plainly what is used without it, before sign-up |
| "Your data stays local" is read as "never trained on" | Say on the pricing page exactly what is used below Business |
| Client data in recordings is used for training | Cleaning, consent, test-data recording, legal review |
| AI credits run out and chat stops | Warning at 80%, per-person limits, add-ons |
| Long recordings, with no video limit | Watch average length per company; trim idle video |
| Small firms find ₹5,999 high | Test with design partners |
| Support takes more than reserved | Rules, test set, self-serve fixing |
| Weak laptops make Conxa feel slow | The 8 GB rule, tested every night |
| Model or video prices move | Recheck monthly |
| Chat messages grow with hundreds of workflows | Send only the workflows closest to the request |

## 13. What to measure

- Per build: model, input, output and reasoning tokens, video length, fresh or cached, and the building help used afterwards.
- Per computer: runs, success rate, AI credits by use, sync requests.
- Per company: computers used against bought, add-ons bought, support hours, the real provider bill.

## 14. Decisions needed

1. DeepSeek on every plan?
2. Runs stop as soon as the plan is off, with no grace days?
3. Training use when data privacy is off? If yes, change the positioning document, which says training is opt-in by written agreement.
4. Build the computer list, background sync and bulk install before selling to whole offices?

## 15. Revision history

| Date | Change |
|---|---|
| 2026-12-05 | Company raised to 25M AI credits and Business to 75M; data privacy add-on at ₹9,999 a month for Office and Company. |
| 2026-12-05 | Rewritten around the final plans table: 14-day Trial (5 computers, 15 builds, 2M credits), Office, Company, Business and Enterprise priced by computers, three add-on bundles, one AI credit pool, privacy and own AI from Business, runs stop when the plan is off. |
| 2026-11-28 | Earlier plans by builder and Execute seats. See the archived versions. |
