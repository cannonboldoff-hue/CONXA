"use strict";
const { evalOn, countOn, EVAL_TIMED_OUT } = require("./page_eval");
const pageScripts = require("./page_scripts");
const { mayAcceptCookies } = require("./site_rules");

// Known-pattern overlay dismissal — EXEC-5's "dismiss-known-pattern library", Tier 1 slice.
//
// When a step fails because an unexpected overlay intercepts pointer events
// (classifyException → INTERCEPTED), the Tier 1 remedy used to be exactly one Escape press.
// Most real-world consent/interstitial UI is built from a handful of ubiquitous toolkits
// (OneTrust, Cookiebot, TrustArc, Iubenda, Quantcast, CookieYes, Complianz), so a bounded
// list of their accept/close affordances resolves most never-recorded popups
// deterministically — zero tokens, zero network (cascade.js's purity constraint).
//
// Safety rules — do not loosen:
// - A selector only FINDS a candidate. Every candidate, known or learned, is read before it is clicked (mayPress).
// - An accept is pressed only on a cookie or consent notice, never on terms of service or any other agreement, and
//   never on a decision popup (owner, 2026-12-06; site_rules.mayAcceptCookies). Anything else is closed only by a
//   button whose whole label is a way out (isSafeDismissLabel): "Close", never "Close account" or "Skip payment".
// - Never decline buttons (a legal choice the customer must make themselves) and never bare `.modal button` / footer
//   selectors (could confirm a load-bearing dialog like "Confirm delete?"). Every entry names a dismiss control
//   specifically; close-style entries are scoped to dialog/modal containers so unrelated page chrome (sticky headers
//   with X icons) can never match.
// - Reactive only: this ladder fires solely after an INTERCEPTED classification — never as
//   a proactive sweep — so UI the workflow intends to interact with is only ever touched
//   after it actually blocked a recorded target.
// - Learned entries (learned_dismissals.js) are tried before the static list, but they are
//   host-scoped, TTL-bound, and still have to exist and click cleanly at use time.

// Per-candidate click budget. Must comfortably exceed the first-input warm-up cost of a
// freshly loaded page (observed >400 ms on cold headless Chromium); absent candidates never
// reach this timeout (they are skipped by count()), so it only bounds present-but-broken ones.
const DISMISS_PROBE_TIMEOUT_MS = 1200;

// Matches any button of a cookie-ish box, so it runs only when no named entry above pressed one: it would find the same button again.
const NOTICE_BUTTON_SELECTORS = [
  "[id*='cookie' i] :is(button, [role='button']):visible",
  "[class*='cookie' i] :is(button, [role='button']):visible",
  "[id*='consent' i] :is(button, [role='button']):visible",
  "[class*='consent' i] :is(button, [role='button']):visible",
  "[aria-label*='cookie' i] :is(button, [role='button']):visible",
];

const KNOWN_DISMISS_SELECTORS = [
  // ── Named consent toolkits (accept / dismiss affordances) ──────────────────
  "#onetrust-accept-btn-handler",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#truste-consent-button",
  ".iubenda-cs-accept-btn",
  "#qc-cmp2-ui button[mode='primary']",
  ".cmplz-accept",
  ".cky-btn-accept",
  "#cookie_action_close_header",
  // ── Generic accept phrasing ────────────────────────────────────────────────
  "button[aria-label*='accept' i]",
  "[id*='cookie' i] button[class*='accept' i]",
  "[class*='cookie' i] button[class*='accept' i]",
  "[class*='consent' i] button[class*='accept' i]",
  // A notice built by the site itself: its buttons carry no accept id, label or class, only words. Every one is read
  // before it is pressed (mayPress), so a refuse button, a link-out or a hidden copy is passed over.
  ...NOTICE_BUTTON_SELECTORS,
  // ── Close affordances, scoped to dialog/modal chrome only ──────────────────
  "[role='dialog'] button[aria-label*='close' i]",
  "[role='alertdialog'] button[aria-label*='close' i]",
  "[aria-modal='true'] button[aria-label*='close' i]",
  ".modal button[class*='close' i]",
];

const DIALOG_CHROME_SEL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal, dialog';
const MATCHES_READ = 5; // per selector: the first match may be an "Accept" elsewhere that must not be pressed

async function readCandidate(locator, timeoutMs) {
  const info = await evalOn(locator, pageScripts.dismissLabelInfo, DIALOG_CHROME_SEL, timeoutMs).catch(() => null);
  return info === EVAL_TIMED_OUT ? null : info;
}

// May this candidate of the known-pattern ladder be pressed? An unlabelled button found by an accept selector cannot
// be read, so it is left alone.
function mayPress(selector, info) {
  if (!info) return false;
  const inDialogChrome = info.inDialogChrome && !/accept|allow|optin|agree/i.test(selector);
  return isSafeDismissLabel(info.label, { inDialogChrome })
    || mayAcceptCookies(info.noticeText, info.label, info.noticeButtons);
}

// Try every candidate selector in order and click one safe match of EVERY one that has it — not
// just the first. Two reasons this is deliberate:
//   1. Consent stacks are layered in the wild (banner accept → preferences dialog accept):
//      stopping at the first click would strand mid-stack and degrade to paid recovery.
//   2. Some earlier-list candidates click but dismiss nothing (toolkit variants); continuing
//      is what actually clears the overlay, and what makes the learned store record the
//      *winning* tail of the sequence rather than a dead end.
// Absent candidates cost ~one count() each, so the common single-banner case is unaffected.
// Returns { selectors: [...clicked in order], source } or null when nothing matched.
async function dismissKnownOverlay(page, { learned = [], timeoutMs = DISMISS_PROBE_TIMEOUT_MS } = {}) {
  const clicked = [];
  let sawLearned = false;
  // Learned entries go first, but a selector present in BOTH lists must be visited once,
  // not twice (continuation semantics would otherwise click it again on the way through).
  const seen = new Set();
  const queue = [];
  for (const s of [...learned, ...KNOWN_DISMISS_SELECTORS]) {
    if (!seen.has(s)) { seen.add(s); queue.push(s); }
  }
  for (const selector of queue) {
    if (clicked.length && NOTICE_BUTTON_SELECTORS.includes(selector)) continue;
    try {
      const locator = page.locator(selector);
      const n = await countOn(locator, DISMISS_PROBE_TIMEOUT_MS);
      if (n === EVAL_TIMED_OUT || n < 1) continue;
      for (let k = 0; k < Math.min(n, MATCHES_READ); k++) {
        const match = locator.nth(k);
        if (!mayPress(selector, await readCandidate(match, timeoutMs))) continue;
        try { await match.click({ timeout: timeoutMs }); } catch (_) { continue; }
        clicked.push(selector);
        if (learned.includes(selector)) sawLearned = true;
        break;
      }
    } catch (_) {
      // present but unreadable right now → try the next candidate
    }
  }
  if (!clicked.length) return null;
  const anyKnown = clicked.some(s => !learned.includes(s));
  const source = sawLearned ? (anyKnown ? "mixed" : "learned") : "known";
  return { selectors: clicked, source };
}

// ── A plain information window (a product tour, a tip, a "what's new" card) ───────────────────────────────────
// It holds nothing to fill in and offers no choice: at most Next / Back, a way to close it, and ONE plain "got it" style
// button. It is not a decision popup, so nobody is asked and the way out is pressed (EZ-44). Two named ways out (Skip
// tour AND Got it), any other button (Upgrade, Delete, Cancel), a text box or work in progress leave it to a person.
const WIZARD_NAV_RE = /^(next|next step|previous|previous step|go back|back|back to .+)$/i;
const CLOSER_RE = /^(close|dismiss|×|✕|✖|x|(close|dismiss) (this |the )?(dialog|window|pop-?up|modal|banner|notice|message|panel|tour|walkthrough))[.!]?$/i;
const GOT_IT_RE = /^(got it|ok(ay)?,? got it|understood|skip (the |this )?(tour|walkthrough|intro|guide)|end (the )?tour|no,? thanks|not now|maybe later|later)[.!]?$/i;
const IN_PROGRESS_RE = /\b(uploading|processing|saving|sending|submitting|importing|exporting|converting|in progress|please wait)\b|(^|[^\d.])\d{1,2}\s?%/i;

// Words that make a window more than a tip: a consent or agreement, or money, deleting or sending. Such a window is never
// closed here (mirrors site_rules.js AGREEMENT and fork.js IRREVERSIBLE_RE; stricter on purpose).
const NOT_A_TIP_RE = new RegExp(
  "\\b(cookies?|consent|gdpr|privacy|terms|conditions|t ?& ?cs?|tos|eula|agreements?|contracts?|licen[cs]e|by continuing|you agree|" +
  "delete[ds]?|remove[ds]?|erase[ds]?|permanently|pay(s|ing|ment|ments|able)?|paid|buy|purchase[ds]?|orders?|checkout|send|sent|submit|publish|" +
  "transfer(s|red)?|revoke[ds]?|debit(ed)?|credit(ed)?|charge[ds]?|refund(s|ed)?|invoices?|unsaved|lose|lost)\\b|[₹$€£]|\\b(rs|inr|usd|eur)\\.?\\s*\\d", "i");
const TOUR_WAY_OUT_RE = /^(got it|ok(ay)?,? got it|understood|skip (the |this )?(tour|walkthrough|intro|guide)|end (the )?tour)[.!]?$/i;

// Which button (index) closes a plain information window, or -1. Pure. A window with Next / Back is a step-by-step window:
// only a tour-style way out ("Got it", "Skip tour") closes it, never a plain Close that may drop what the person had begun.
function pickInfoDismiss(buttons, text) {
  const labels = (buttons || []).map((l) => String(l || "").trim());
  if (!labels.length || IN_PROGRESS_RE.test(String(text || "")) || NOT_A_TIP_RE.test(String(text || ""))) return -1;
  const rest = labels.map((l, i) => ({ l, i })).filter(({ l }) => !WIZARD_NAV_RE.test(l));
  if (!rest.every(({ l }) => CLOSER_RE.test(l) || GOT_IT_RE.test(l))) return -1;
  const named = rest.filter(({ l }) => GOT_IT_RE.test(l));
  if (named.length > 1) return -1;
  if (rest.length < labels.length && !(named[0] && TOUR_WAY_OUT_RE.test(named[0].l))) return -1;
  const pick = named[0] || rest[0];
  return pick ? pick.i : -1;
}

async function dismissInfoDialog(page, { timeoutMs = 3000 } = {}) {
  // Never while a window holds something typed and unsaved: closing it throws that away (the Escape path's rule).
  if ((await evalOn(page, pageScripts.typedDialogProbe, undefined, timeoutMs).catch(() => true)) !== false) return null;
  const info = await evalOn(page, pageScripts.infoDialogProbe, DIALOG_CHROME_SEL, timeoutMs).catch(() => null);
  if (!info || info === EVAL_TIMED_OUT) return null;
  const at = pickInfoDismiss(info.buttons, info.text);
  if (at < 0) return null;
  try { await page.locator(`[data-conxa-b="${at}"]`).first().click({ timeout: timeoutMs }); } catch (_) { return null; }
  return { label: info.buttons[at] };
}

// ── EXEC-30: gate for an AGENT-NOMINATED dismissal ─────────────────────────────────────────────
// The static ladder above is a closed list the runtime built itself — every entry was chosen by
// us, so it never needs a runtime safety check. An agent nomination is different: Tier B is
// picking an element off a live, previously-unseen page, and it can only ever act on it if the
// label reads as an incidental dismissal, never a commit. Deny wins on any conflict (a button
// labelled "Confirm and close" must never be clicked).
// The whole label is a way out and nothing else: "Close" yes, "Close account" / "Skip payment" / "Cancel subscription" no.
const DISMISS_ALLOW_RE = /^(close|dismiss|cancel|skip|not now|no,? thanks|maybe later|later|×|✕|✖|x|(close|dismiss) (this |the )?((cookie|consent) )?(dialog|window|pop-?up|modal|banner|notice|message|panel))[.!]?$/i;
const DISMISS_DENY_RE = /\b(confirm|accept|agree|allow|submit|save|delete|remove|pay|buy|order|subscribe|decline|reject|opt[\s-]?out)\b/i;

// label: the element's accessible-name-ish string (aria-label || innerText || title).
// inDialogChrome: whether the element sits inside dialog/modal/alertdialog chrome — an unlabeled
// icon button (a bare "×" with no text) is only trusted there, never on arbitrary page chrome.
function isSafeDismissLabel(label, { inDialogChrome = false } = {}) {
  const text = String(label || "").trim();
  if (DISMISS_DENY_RE.test(text)) return false;
  if (DISMISS_ALLOW_RE.test(text)) return true;
  return !text && inDialogChrome;
}

// Click an element the agent nominated for overlay dismissal, gated by isSafeDismissLabel.
// Mirrors dismissKnownOverlay's caution but for a single, untrusted, agent-picked selector:
//   - no match on the live page → { ok:false, reason:"no-match" }
//   - present but its label fails the gate → { ok:false, reason:"unsafe-label", label }
//   - gate passes → click it → { ok:true, selector, label }
// Never throws for an ordinary miss; only a genuinely broken page (locator API failure) escapes.
async function dismissAgentNominated(page, selector, { timeoutMs = DISMISS_PROBE_TIMEOUT_MS } = {}) {
  if (!selector) return { ok: false, reason: "no-match" };
  const locator = page.locator(selector);
  const n = await countOn(locator, timeoutMs);
  if (n === EVAL_TIMED_OUT || n < 1) return { ok: false, reason: "no-match" };
  const first = locator.first();

  const info = await evalOn(first, pageScripts.dismissLabelInfo, DIALOG_CHROME_SEL, timeoutMs).catch(() => ({ label: "", inDialogChrome: false }));
  const safeInfo = info === EVAL_TIMED_OUT ? { label: "", inDialogChrome: false } : info;

  if (!isSafeDismissLabel(safeInfo.label, { inDialogChrome: safeInfo.inDialogChrome })) {
    return { ok: false, reason: "unsafe-label", label: safeInfo.label };
  }

  await first.click({ timeout: timeoutMs });
  return { ok: true, selector, label: safeInfo.label };
}

module.exports = {
  KNOWN_DISMISS_SELECTORS,
  dismissKnownOverlay,
  dismissInfoDialog,
  pickInfoDismiss,
  DISMISS_PROBE_TIMEOUT_MS,
  DISMISS_ALLOW_RE,
  DISMISS_DENY_RE,
  isSafeDismissLabel,
  dismissAgentNominated,
};
