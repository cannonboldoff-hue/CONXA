# Multi-Provider LLM Router Setup

> **2026-11-30:** every tier goes through OpenRouter, so all `LLM_{TIER}_API_KEYS` are OpenRouter keys. No model name has a default in code: set `LLM_{FREE,STARTER,PRO}_MULTIMODAL_MODEL`, `LLM_VIDEO_MODEL` (TwelveLabs, not OpenRouter) and `LLM_DECISIONS_MODEL` in the backend env. A tier with no model has no pool; no video model turns video analysis off; no decisions model turns the proof picker off. The tables and Anthropic notes below describe an earlier mix.

## Summary

The router manages a pool of (provider, endpoint, key, model) tuples with automatic failover
and per-key cool-down. As of 2026-09-23 (docs/cost_model.md "LLM Provider Strategy"), every
plan routes through a real, billed provider pool — there is no free-tier key-rotation pool
any more. Three tiered pools:

| Plan | Text model | Vision model | Provider |
|------|-----------|-------------|----------|
| Free | GLM 5.3 Flash | Qwen3 VL 235B A22B Instruct | OpenRouter |
| Starter | Kimi K3 | Qwen3 VL 235B A22B Instruct | OpenRouter |
| Pro | Claude Sonnet 5 | Claude Opus 5.5 | Direct (Anthropic) |
| Enterprise | Whatever the company requires | Same | BYOK or negotiated |

## What's New

### 1. Multi-Provider LLM Router (`app/llm/router.py`)
- Manages a pool of (provider, endpoint, key, model) tuples from enabled providers, each
  tagged `pool="free"|"starter"|"pro"` (see `PoolEntry.pool`)
- Routes text/vision calls via LRU + per-key cool-down on 429 errors, filtered to the
  requesting workspace's `compile_pool` (falls back to the Free pool if that tier's pool
  is empty or unconfigured)
- Handles 401/403 (5-minute quarantine, then retried), 429 (cooldown honoring `Retry-After`),
  other errors (retry)
- Tracks per-entry metrics: `requests_sent`, `requests_429`, `cooled_until`, `last_used_at`
- Skips text-only providers for vision tasks

### 2. Configuration (`packages/conxa-core/conxa_core/config.py`)
Two single-deployment pools — each its own provider label, endpoint, keys, ONE multimodal
model (text and screenshots) and ONE fallback model:
- **Standard pool** (`llm_standard_*`, `LLM_STANDARD_*`): serves every plan except Enterprise.
- **Enterprise pool** (`llm_enterprise_*`, `LLM_ENTERPRISE_*`): its own keys and models. With no keys,
  Enterprise compiles use the standard pool.
- **Video** (`video_model`, `video_fallback_model`): one TwelveLabs model for all plans, Enterprise included
  (`LLM_VIDEO_API_KEY`, `LLM_VIDEO_MODEL`, `LLM_VIDEO_FALLBACK_MODEL`).
- **Decisions** (proof picker): `LLM_DECISIONS_*` for every plan except Enterprise; Enterprise may set
  `LLM_ENTERPRISE_DECISIONS_MODEL` / `LLM_ENTERPRISE_DECISIONS_API_KEY`, otherwise it uses the shared one.
- Each pool supports comma-separated API keys: `LLM_{POOL}_API_KEYS=key1,key2,key3`
- Router behavior knobs: `LLM_ROUTER_COOLDOWN_SECS`, `MAX_RETRIES`, `REQUEST_TIMEOUT_MS`, `PREFER_FAST_FOR_TEXT`
- Fails fast at startup if the standard pool has no keys (`_require_at_least_one_provider`);
  bypass in tests/scripts with `SKILL_ALLOW_NO_PROVIDERS=1`

### 3. Router Integration
- The cloud exposes the pool behind `POST /api/v1/llm/proxy/{text,vision}`
  (`app/api/llm_proxy_routes.py`). Build Studio's compile pipeline calls the proxy
  via the `conxa_core.llm` router protocol (`conxa_core/llm/client.py`).
- The proxy meters usage per org and enforces the monthly token quota before
  dispatching to the router pool. `compile_pool_for(principal)` resolves a workspace's
  plan to `"standard"` or `"enterprise"` before the call.

> **Note:** LLM-native selector generation was removed. Selectors are produced
> deterministically by `IdentityBundle` + `selector_grammar.py` in the Build
> Studio compiler; the LLM never writes selector strings. See the invariants in
> the root `CLAUDE.md`.

## Usage

### 1. Configure API Keys

Copy `.env.example` to `.env` and fill in the keys and models (see `.env.prod.example`):

```env
LLM_STANDARD_API_KEYS=sk-or-your-key
LLM_STANDARD_MULTIMODAL_MODEL=<openrouter model id>
LLM_STANDARD_MULTIMODAL_FALLBACK_MODEL=
# Enterprise (optional; blank = standard pool)
LLM_ENTERPRISE_API_KEYS=
LLM_ENTERPRISE_MULTIMODAL_MODEL=
LLM_ENTERPRISE_MULTIMODAL_FALLBACK_MODEL=
# Proof-of-Done picker (optional, empty key = picker off)
LLM_DECISIONS_API_KEY=sk-or-your-key
LLM_DECISIONS_MODEL=
```

The old `LLM_FREE_*`, `LLM_STARTER_*` and `LLM_PRO_*` variables are gone and ignored if still set.
