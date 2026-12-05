# Horizon 3: Operational Intelligence

2026-12-03 · Live doc: https://claude.ai/artifact/GYcJJx8YPDdHS2GwuvfAXf (this file is a copy; the live doc has the diagrams)

## Summary

Horizon 3 turns a company's everyday browser work into its own operating model: a live picture of how the company really works, which it can ask questions of, improve and automate. A browser extension on every employee's machine captures work as it happens. The data goes to the company's own cloud, never to Conxa. It is turned into workflow graphs, step-by-step process knowledge and demonstrations.

The recommendation is to deliver that knowledge in three layers, not one fine-tuned model:

- **Knowledge layer:** process graphs and detailed process docs, served to any AI agent. Works with every tool the company already uses.
- **Reliable layer:** compiled Conxa skills for work that is frequent and high-stakes. Same result every run, near-zero cost per run.
- **Flexible layer:** a general browser agent reading the process docs, for rare tasks and new situations.

Fine-tuning a model on the data is the last option, not the first. It is costly, goes stale when apps change, and still guesses.

The hardest parts are not technical. They are employee trust and the law on workplace monitoring. The design treats both as first-class requirements.

## The setup

The enterprise installs a Conxa browser extension on every employee's browser, through its normal device management. Everything captured goes to storage the company owns: its own cloud account or a private deployment. Conxa provides the software, not the data store.

### What is captured

| Signal | What it is | Used for |
| --- | --- | --- |
| Actions | Clicks, typing (field, not value), page loads, tab switches, with timestamps | The steps of each process |
| Page structure | Which screen, which element, its label and role | Knowing what a step means, and building skills later |
| App map | Screens and how they connect, per app | The shape of each app, without any data in it |
| Timing | Time on each step, waits, idle gaps | Bottlenecks and effort |
| Video (optional, sampled) | Screen recording of chosen processes | Demonstrations and visual docs |
| Outcome signals | Page results after an action (saved, error, confirmation) | Whether a case ended well |

### What is never captured, by design

- Passwords, payment fields and anything marked sensitive. These are blocked on the device and never leave it.
- Typed values in free-text fields, unless the company turns this on for named apps.
- Personal browsing. The extension runs only on a list of work apps the company approves.
- Private or incognito windows.

### Where processing happens

Raw events are cleaned on the device first. Sensitive values are removed, and actions are labelled with what they mean. Only the cleaned events go to the company's cloud. This follows the rule Conxa already uses for its app maps: store the shape of the work, not the data inside it.

## What gets built from the data

Eight products come from the same data. The first three are the foundation; the rest are built on top of them.

1. **A live map of how the company works.** Every process as a graph: variants, duration, handoffs, rework. Actual practice next to the official process documents. Updates daily.
2. **A predict-and-simulate model.** Predicts next step, case duration and outcome. Leaders can test a change, such as removing an approval step, before rolling it out.
3. **"Ask how we work".** A model reads the process graph and answers from actual practice, not an old wiki. Knowledge stays when an employee leaves.
4. **An agent that does the company's own work.** Thousands of demonstrations of how this company does each task: the data general AI agents lack.
5. **A real-time coach for each employee.** In-the-moment guidance on where tasks usually fail. Faster onboarding.
6. **Compliance and risk.** Real-time flags for skipped approvals, data copied out, sensitive records opened outside their process. Cross-app audit trail for SOX and fraud checks.
7. **Workforce and software insight.** Capacity planning, an expertise map, unused licences and overlapping apps.
8. **Choosing what to automate first.** Every process ranked by hours, error rate and automatability: the company's AI roadmap.

## How the data becomes action

| | Fine-tuned model | Detailed docs as prompts for any browser agent | Compiled skill (Conxa) |
| --- | --- | --- | --- |
| Same result every run | No, it guesses each time | No, the agent improvises each run | Yes, the same steps every run |
| Cost per run | Model calls on every step | Model calls on every step | Near zero; a model is used only when something breaks |
| Speed | Slow | Slow | Fast |
| When an app's screens change | Retrain (costly, takes days) | Rewrite the doc (cheap) | Recompile the skill (cheap) |
| Can you trace why it did something | Hard, it is a black box | Partly, the doc can be read | Yes, every step and its check are recorded |
| Handles new situations | Yes | Yes | Weak, it needs a recording first |
| Cost to set up | Highest | Lowest | Medium |

Errors add up across steps: P(task succeeds) = p^n. Illustrative: 0.98^20 ≈ 0.67 for an agent with docs; 0.995^20 ≈ 0.90 for a compiled skill. Docs cut errors; they do not remove them.

Fine-tuning comes last: it goes stale when screens change, retraining is slow and costly, it cannot easily be audited, and it still guesses.

## Recommended architecture

Diagram (in the live doc): employee browsers → company's own cloud (process graph, app maps, process docs) → insight products; the graph also feeds the knowledge, reliable and flexible layers; run results from all three flow back into the graph.

| Task looks like | Layer | Why |
| --- | --- | --- |
| Runs many times a day, mistakes are costly | Reliable: compiled skill | Same result every run, near-zero cost, full audit trail |
| Runs often but varies a lot, or needs judgement | Flexible: agent + docs, a person confirms risky steps | Copes with variation |
| Rare, one-off, or brand new | Flexible: agent + docs | Not worth compiling |
| A question, not an action | Knowledge: docs served to any agent or person | No action needed |

Flywheel: capture shows repeated work → graph ranks it by value → high-value work compiled, the rest served as docs → run results show savings and failures → failures and new variants go back to ranking.

## Hard problems

1. **Linking actions into cases** across apps without a shared case number. The core technical moat in task mining.
2. **Understanding what an action means** at the scale of every employee, every day. Conxa's compiler already does this for recordings; cost at scale is open.
3. **Trust.** Study the work, not the worker; default views by process and team; show employees what is captured and let them pause; redact on device; give employees the coach first.
4. **The law.** GDPR (lawful basis, DPIA, works councils), India DPDP Act, CCPA/CPRA, sector rules. Lawyer review before any pilot.

## Market and positioning

Task mining exists (Celonis Task Mining, UiPath Task Mining, Skan.ai, Soroco Scout, Mimica; descriptions from memory, to be checked). Conxa's edge is the step after discovery: turning findings into working automation and agent knowledge. Positioning: the company's own operating model. The agent-agnostic knowledge layer may be the larger market.

## Pricing and payment

Take the money upfront, but sell value that starts in weeks, not a promise of a product in 12 months. Large companies rarely prepay a year for something they cannot see working; they routinely prepay a year for something that grows.

### Value starts in weeks

| When | What the customer gets |
| --- | --- |
| Weeks 2–6 | A live process map and the first bottlenecks found |
| Months 2–3 | A ranking of what to automate, and process docs per task |
| Months 4–6 | Docs served to their AI agents, and the first skills built from the graph |
| Months 6–12 | Predictions, simulation, the employee coach, compliance alerts |

### Payment structure

| Stage | What it is | How they pay | Example price (guess, to validate) |
| --- | --- | --- | --- |
| 1. Paid pilot | One team of 50–200 people for 8–12 weeks; delivers the process map and automation ranking | Fixed fee, 100% upfront, credited against the annual contract if they sign | $25k–$75k |
| 2. Annual platform | All employees: capture, the map, the knowledge layer | Per employee per month, billed one year upfront | $15–$40 per employee per month (1,000 people at $25 = $300k a year) |
| 3. Add-ons | Prediction and simulation, the coach, compliance | Added to the annual contract when each goes live | +20–40% each |
| 4. Automation | Conxa skills built from the graph | Per skill or per run, or a share of measured savings | Separate price |

### How much upfront

- **Year 1:** 100% of the annual contract upfront. Standard for enterprise software.
- **Multi-year:** 10–20% off for 2–3 years paid upfront, offered only after the pilot proves value.
- **Design partners (first 3–5 customers):** 30–50% off, paid upfront, in return for shaping the product, a case study and acting as a reference.

### Rules

1. **Promise milestones, not a model.** The contract names measurable deliverables ("process map live by week 6"), never "a fine-tuned model in 12 months". A missed milestone earns a partial refund or free months.
2. **Know the cost per employee before setting the price.** Storage plus the model calls that label every action every day may be large. At $5 per employee per month, $25 works; at $20, it does not.
3. **Upfront cash is owed work.** It is deferred revenue: it can be spent, but delivery is owed. Do not hire against it before pilot results are in.
4. **Legal review comes first.** No contract is signed before the privacy and works-council review for the customer's market.

All prices here are guesses, not market research. Test them in five buyer conversations before fixing any number.

## Roadmap and open questions

Four phases, each passing a gate before the next. No dates set.

1. **Discover** (one team, live process map, automation ranking). Gate: legal sign-off; team trusts the map.
2. **Know** (process docs per task, served to any agent, measure agent errors). Gate: docs cut agent errors on real workflows.
3. **Automate** (skills suggested from the graph, results feed back). Gate: graph-made skills pass Human Review.
4. **Intelligence** (predict and simulate, coach and compliance, fine-tune only if needed).

### Validate first

- [ ] Legal review of capture in the first target market, including works-council rules.
- [ ] Run 5 real workflows with a browser agent, with and without docs, and count errors.
- [ ] Prototype linking actions into cases across two apps on one team's real work.
- [ ] Cost of labelling what each action means for every employee, every day.
- [ ] Five customer interviews: would they pay for phase 1 alone?

### Open questions

- Current customers (SaaS vendors) or a new buyer (operations or IT leaders at large companies)?
- Is the knowledge layer a separate product?
- Who hosts the company's own cloud: customer account or private Conxa deployment?
- Is video captured at all?
- How does this fit the rule that the Conxa cloud never records?
