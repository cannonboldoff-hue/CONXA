# Conxa Cost & Revenue Model

**Last updated:** 2026-11-28
**Status:** Planning model. The tiers, allowances and routing below are in the code (not yet deployed).
**Previous version:** [`docs/archive/cost_model-2026-11-28.md`](archive/cost_model-2026-11-28.md)

All money is estimated in USD. Revenue is charged in INR and converted at an indicative **₹83 = $1**. Recheck the rate and vendor prices before using these numbers for a decision.

## 1. Summary

- Every tier runs one model, `moonshotai/kimi-k3`, for text, screenshots and Execute chat. Video is analysed by TwelveLabs Pegasus 1.6, only during compile.
- Tiers differ by volume, people and governance features, not by model quality.
- Monthly AI allowances are 5M (Trial), 20M (Team), 60M (Business) and 300M (Enterprise) tokens. These were raised on 2026-11-28 because questions and workflow edits use tokens too.
- In a typical month a paid tier keeps about **59–64%** net margin on monthly billing and **50–57%** on annual billing at the planning token price. At the measured mix of questions and edits (mostly input) it is **68–69%** and **62–63%**.
- **A worst month loses money** on Business and Enterprise: every compile credit spent on a fresh compile and the whole allowance used with heavy output gives margins of **2%, -4% and -20%** on monthly billing, and **-18% to -44%** on annual billing.
- The one large unknown is Kimi K3's hidden reasoning output (section 5.3).

## 2. What Conxa runs, and who pays

| Channel | Who uses it | Licence | Who pays for model calls |
|---|---|---|---|
| Build Studio | Builders | Builder seat | Conxa. Compile uses Compile Credits; chat and edit help use the AI allowance. |
| Conxa Execute | Execute users, and Builders | 10 Execute licences per Builder seat (Trial: 1) | Conxa, from the workspace AI allowance. |
| External AI agent (Claude Desktop and other MCP hosts) | Anyone the Admin allows | None, unlimited people | The customer's own AI subscription or API key. Conxa spends 0 tokens. |

Compile and execution run on the customer's machine. The cloud never records, compiles or executes. Conxa's costs are model calls, video analysis, hosting, telemetry, update sync, payment fees and support.

Builders use Execute without taking one of the Execute licences.

## 3. LLM Provider Strategy

One model for every plan, through OpenRouter.

| Job | Model | When |
|---|---|---|
| Text, screenshots, Execute chat | `moonshotai/kimi-k3` | Compile, Build Studio chat, Execute chat |
| Recording video | TwelveLabs `pegasus1.6` | Compile only |
| Proof picker | `openai/gpt-6-luna-decisions` | Compile only, a fraction of a cent per workflow |
| Enterprise BYOK | The customer's own model and key | Replaces the managed text model |

Kimi K3 accepts text, image and video input, so it needs no separate vision model.

### Prices used (checked 2026-11-28)

| Item | List price | With OpenRouter fee | Source |
|---|---|---|---|
| Kimi K3 via Sail Research (`fp4`), input | $0.345 / 1M tokens | $0.364 | [OpenRouter endpoints](https://openrouter.ai/api/v1/models/moonshotai/kimi-k3/endpoints) |
| Kimi K3 via Sail Research, output | $16.58 / 1M tokens | $17.49 | same |
| Kimi K3 via Sail Research, cached input | $0.1725 / 1M tokens | $0.18 | same |
| Kimi K3 via Moonshot AI (first party), input / output | $3.00 / $15.00 | $3.17 / $15.83 | same |
| OpenRouter platform fee (pay as you go) | 5.5% on credit purchase | included above | [OpenRouter pricing](https://openrouter.ai/pricing) |
| Pegasus 1.6 video input | $1.75 / hour | n/a | [TwelveLabs list price](https://www.twelvelabs.io/list-price) |
| Pegasus 1.6 output | $7.50 / 1M tokens | n/a | same |
| TwelveLabs Pro plan (needed to be billed for overage) | $99 / month | n/a | [TwelveLabs pricing](https://www.twelvelabs.io/pricing) |

OpenRouter lists about 25 providers for Kimi K3 and their prices differ widely. Check the page again before each pricing review.

**Provider risk.** OpenRouter showed no uptime data for Sail Research on 2026-11-28, while Moonshot AI showed 100%. The router now falls back to Moonshot AI, which costs more per input token. Section 6 gives the effect.

### Routing in the code

All three pools default to `moonshotai/kimi-k3` through OpenRouter. The Pro pool therefore needs **OpenRouter** keys in `LLM_PRO_API_KEYS`, not Anthropic keys. Server environment variables still override the defaults.

- Providers are tried in order: Sail Research, then Moonshot AI (`SKILL_LLM_KIMI_PROVIDERS`).
- Reasoning effort is `low` for compile calls and the provider default for chat (`SKILL_LLM_COMPILE_REASONING_EFFORT`). The effect on compile quality has not been measured.

## 4. Measured usage

Taken from this machine's own Build Studio data on 2026-11-28. These are test recordings on simple sites, so customer workflows will likely be longer.

| Measure | Median | Mean | 90th percentile |
|---|---|---|---|
| Steps per compiled workflow (249 workflows) | 8 | 11.8 | 21 |
| Recording length in seconds (237 recordings) | 13.7 | 20.6 | 44.8 |

| Measure (cloud usage counters) | Value |
|---|---|
| Compile credits counted | 266 |
| Compile-class tokens per credit, input / output | about 3,900 / 1,900 |
| Chat and edit-help requests | 805 |
| Tokens per such request, input / output | about 5,600 / 150 |

**Limits of this data.**
- Token counts are estimates (about 4 characters per token, 1,000 per image), not the provider's bill.
- Hidden reasoning output is not counted at all.
- Cached compiles cost nothing and pull the per-credit average down.

## 5. Unit costs

### 5.1 Per compile

Planning token shapes. They are set well above the measured averages on purpose, to cover longer customer workflows.

| Compile | Input tokens | Visible output tokens |
|---|---|---|
| Fresh, 5 steps | 24K | 5K |
| Fresh, 15 steps | 52K | 12K |
| Fresh, 30 steps | 94K | 23K |
| Cached recompile, 3 changed steps | 15K | 3K |

| Compile (Sail Research prices) | Visible output only | With reasoning (3x output) |
|---|---|---|
| Fresh, 5 steps | $0.10 | $0.27 |
| **Fresh, 15 steps** | **$0.23** | **$0.65** |
| Fresh, 30 steps | $0.44 | $1.24 |
| Cached recompile | $0.06 | $0.16 |

| Video per recording | Cost |
|---|---|
| 21 s (measured mean) | $0.013 |
| **90 s (planning typical)** | **$0.06** |
| 3 min | $0.12 |

Video is analysed once per recording. A recompile of the same recording does not pay for it again.

**Planning figures used in the tier tables**

| Figure | Value |
|---|---|
| Fresh compile, worst case (15 steps, reasoning, 90 s video) | $0.71 |
| Same without reasoning | $0.29 |
| Blended compile (20% fresh, 80% cached) | $0.26 |

The old $0.10 "build infrastructure" charge per compile is removed. Compile runs on the Builder's machine, not in the cloud.

### 5.2 Per 1M AI tokens

The cost depends on how much of the total is output.

| Output share | What it represents | Sail Research | Moonshot AI |
|---|---|---|---|
| 2.6% | Measured, visible output only | $0.81 | $3.49 |
| 10% | **Typical planning figure ($2.10)** | $2.08 | $4.43 |
| 15% | **Worst-case planning figure ($3.00)** | $2.93 | $5.06 |

Prompt-cache discounts are ignored, so real cost should be lower.

### 5.3 The unmeasured item: reasoning

The router turns reasoning on for Kimi K3. The provider bills the hidden reasoning as output, at the highest price in the table. Conxa's meter estimates tokens from the visible reply only.

- **Cost effect.** A fresh 15-step compile moves from about $0.23 to about $0.65 if reasoning is 2x the visible output on top of it. The true factor is unknown.
- **Meter effect.** Once the meter reads the provider's reported usage, customers will see their allowance drain faster than today.
- **What to do.** Read provider-reported usage on every call, store it per compile, and review these tables after the first month of real data. If reasoning is the main cost, lower or disable it for compile tasks.

### 5.4 Execute chat

One chat turn is planned at about 3 model requests and **18,000 tokens**.

| Allowance | Chat turns |
|---|---|
| 1M tokens | about 55 |
| 5M (Trial) | about 275 |
| 20M (Team) | about 1,100 |
| 60M (Business) | about 3,300 |
| 300M (Enterprise) | about 16,600 |

Execute form mode calls no model.

### 5.5 Recovery during a run

| Outcome | Tokens |
|---|---|
| No recovery, or Tier A | 0 |
| Tier B round | about 2,500–3,500 (3,000 typical), at most 2 rounds per failed step |

- **External agent:** the customer pays. Conxa spends nothing.
- **Execute chat:** the calling model is Conxa's, so these tokens come from the workspace allowance.

These figures are estimates carried from the previous version and have not been re-measured.

## 6. Tiers

| | Trial | Team | Business | Enterprise |
|---|---|---|---|---|
| Internal plan key | `free` | `starter` | `pro` | `enterprise` |
| Monthly price | ₹0, 30 days | ₹19,999 | ₹49,999 | from ₹1,49,999 |
| Annual price (2 months free) | none | ₹1,99,990 | ₹4,99,990 | from ₹14,99,990 |
| Builder seats | 1 | 3 | 10 | 25 (custom) |
| Execute licences | 1 | 30 | 100 | 250 (custom) |
| External agent users | unlimited | unlimited | unlimited | unlimited |
| Compile credits / month | 25 | 200 | 500 | 1,500 |
| AI tokens / month | 5M | 20M | 60M | 300M |
| Video analysis / month | 1 hour | 5.5 hours | 12.5 hours | 37.5 hours |
| Studio sync | Conxa cloud | Conxa cloud | Conxa cloud | local by default, or the customer's own S3-compatible bucket |
| Distribution | internal only | external | external | external, white-label |
| Usage reports | basic | basic | by person, group, workflow and channel | same as Business |
| BYOK | no | no | no | yes |

**In every tier:** group permissions, admin approval of groups and workflows, per-person AI limits, and per-person sign-in for external agents. Security features are not an upsell.

**Upgrade path:** move up a tier for more people and volume. The existing one-time compile top-up packs stay (+20 at ₹3,999, +50 at ₹9,999, +100 at ₹19,999, +250 at ₹49,999, each adding AI tokens). A pack earns about $2.40 per credit against $0.71 worst-case cost.

**Existing contracts:** Enterprise customers on unlimited compiles keep their terms through workspace overrides.

### Cost and margin per tier

Assumptions:
- **Typical month:** 60% of compile credits used at $0.26 each, 50% of the AI allowance used.
- **Worst month:** every credit used at $0.71, the whole allowance used.
- **AI price per 1M tokens:** "planning" is $2.10 typical and $3.00 worst; "measured mix" is $0.81, the price if output stays near the 2.6% seen so far.
- **Reserve** for hosting, telemetry, storage, payment fees and support: Trial $15, Team $35, Business $90, Enterprise $200.

| | Trial | Team | Business | Enterprise |
|---|---|---|---|---|
| Revenue, monthly billing | $0 | $241 | $602 | $1,807 |
| Revenue, annual billing (per month) | $0 | $201 | $502 | $1,506 |
| Typical cost, planning | $24 | $87 | $231 | $749 |
| **Typical margin, monthly / annual** | cost only | **64% / 57%** | **62% / 54%** | **59% / 50%** |
| Typical margin, measured mix | cost only | 69% / 63% | 68% / 62% | 69% / 63% |
| Worst cost, planning | $48 | $237 | $625 | $2,165 |
| **Worst margin, monthly / annual** | cost only | **2% / -18%** | **-4% / -25%** | **-20% / -44%** |
| Worst margin, measured mix | cost only | 20% / 4% | 18% / 2% | 17% / 0% |

**Margin rule.** At least 60% in a typical month, and no loss in a worst month on monthly billing. With the raised allowances only Team and Business meet the first at the planning price, Enterprise misses it by a point, and the second is not met by Business or Enterprise unless output stays near the measured mix. This was accepted when the allowances were raised. Watch actual use before the first annual contracts.

**Levers if it bites:** an Enterprise contract can set a smaller allowance through its overrides; per-person and per-app limits already exist; top-up packs cover heavy users.

### Planning Enterprise to the margin target

Price each contract from its own seats, compile volume, AI tokens, video hours, chosen models and support level. Use the per-unit costs in section 5. Meet the margin rule above. Never sell unlimited compiles or tokens without a negotiated ceiling. With BYOK the customer pays the text model, and compile credits still apply.

### Safety limits in the code

Per plan, in `PLAN_LIMITS` (`conxa-cloud/backend/app/services/entitlements.py`). A contract can override them.

| Limit | Trial / Team / Business / Enterprise |
|---|---|
| Video seconds per workspace per month | 3,600 / 20,000 / 45,000 / 135,000 |
| Compile token backstop per workspace per month | 4M / 30M / 75M / 225M |

The compile backstop assumes up to 150,000 billed tokens per compile once reasoning is counted.

## 7. Fixed and storage costs

Estimates carried from the previous version, not re-checked.

| Scale (companies) | Hosting and database | Telemetry | Update delivery |
|---|---|---|---|
| 10 | $35 | $5 | $2 |
| 100 | $80 | $50 | $20 |
| 500 | $230 | $500 | $100 |
| 2,000 | $700 | $3,000 | $400 |

These sit inside the per-company reserve. The TwelveLabs $99 plan fee is added separately in section 8.

**Studio sync storage.** Raw video and screenshots are never synced. Measured recording event logs are about 98 KB median (382 KB at the 90th percentile), with a few KB of AI output files. Planning at under 0.5 MB per workflow, 1,000 workflows is under 500 MB. Storage cost is small, but the database must leave Render's free plan before sync is switched on. Enterprise customers using their own bucket pay their own storage.

**Burst capacity.** Compiles arrive in bursts. Concurrency is capped at 4 per workspace. With a single pinned provider there is no spare route at peak; lifting the pin is the first lever.

## 8. Unit economics

Monthly billing. Includes the $99 TwelveLabs plan.

| Companies (Team / Business / Enterprise) | Revenue / month | Typical cost, margin | Worst cost, margin |
|---|---|---|---|
| 10 (7 / 3 / 0) | $3,494 | $1,402, **60%** | $3,633, -4% |
| 100 (70 / 30 / 0) | $34,939 | $13,133, **62%** | $35,439, -1% |
| 500 (300 / 200 / 0) | $192,765 | $72,459, **62%** | $196,199, -2% |
| 2,000 (1,000 / 800 / 200) | $1,084,313 | $421,899, **61%** | $1,170,099, -8% |

A "worst cost" fleet means every company has its worst month at once, which is very unlikely.

**Growth milestones.** One or two paying companies cover baseline hosting. At 500 companies, negotiate provider discounts. Trial cost is acquisition spend, about $19–34 per trial, capped by one machine and 30 days.

**Later horizons** (see `docs/PRD.md` §14): execution and intelligence stay on customer infrastructure, so run volume adds no cost to Conxa. Do not forecast revenue from them until their meters are decided.

## 9. Cost levers, in order

1. **Control reasoning on compile calls.** The biggest single effect, up to about 3x on compile cost.
2. **Cache.** A cached recompile costs a quarter of a fresh one.
3. **Prompt caching on chat.** Cached input is half price.
4. **Choose the provider per job.** Sail Research is cheapest for input-heavy chat. Output-heavy work may be cheaper elsewhere.
5. **Reduce compile credits per tier** if measured worst cases stay below target.
6. **Raise price** last.

## 10. Risks

| Risk | Effect | Response |
|---|---|---|
| Reasoning output is larger than assumed | Worst-month loss, mostly on annual plans | Measure per compile; cap reasoning |
| The first provider goes down | Traffic moves to Moonshot AI at a higher input price | Watch the provider split on the bill |
| Provider prices move | OpenRouter prices for this model vary widely | Recheck monthly |
| Allowances are drained | Business and Enterprise lose money in that month | Watch use per workspace; lower an allowance by override |
| A fleet burns all credits on fresh compiles | Margin near zero | Alert above 50% fresh share; sell top-ups |
| Exchange rate moves | Margin moves with it | Review quarterly |

## 11. What to measure

For every compile, store:
- video model, seconds, input and output tokens;
- screenshot calls: model, input, output and reasoning tokens;
- text calls: model, input, output and reasoning tokens;
- estimated cost, workflow, group and person;
- whether the provider reported the numbers or Conxa estimated them.

Review monthly: reasoning share of output, fresh versus cached compiles, credits and tokens used per tier, actual provider bill against these tables, and typical margin per tier.

## 12. Revision history

| Date | Change |
|---|---|
| 2026-11-28 | AI allowances raised to 5M / 20M / 60M / 300M tokens; margins recomputed; routing, fallback, reasoning effort and per-tier limits now in the code. |
| 2026-11-28 | Rewritten. One model (Kimi K3) for every tier; Pegasus costed for the first time; new tiers Trial, Team, Business, Enterprise with annual prices, 10:1 Execute licences and AI allowances in millions of tokens; measured usage added; reasoning output named as the main unknown; the per-compile infrastructure charge removed. Earlier history is in the archived version. |
