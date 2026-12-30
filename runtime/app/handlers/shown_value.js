"use strict";
// Making sure a pre-filled dropdown shows the wanted words.

const pageScripts = require("../page_scripts");
const { interpolate } = require("../interpolate");
const { evalOn, countOn } = require("../page/page_eval");
const { ACTION_TIMEOUT_MS, SECONDARY_ACTION_TIMEOUT_MS } = require("../run_config");
const { pollPositive } = require("../proof/assertions");
const crypto = require("crypto");
const { PRIMARY, withLocator } = require("../page/locators");
const { notSet, liveOptionHits, CHOICE_MENU_OPEN_TIMEOUT_MS } = require("./choice");

// EZ-87: a dropdown the page fills by itself (handler_hints.choice.kind "shown"). Already showing the value: nothing is
// touched. Else exactly one option with those words is picked and read back; anything else stops the run, so the form is
// never sent with another value. `choice.check` only reads: it stops the run if the value changed, and never sets it.
// Its errors are final (no retry, no recovery), so the form gets this long to draw.
const SHOWN_WAIT_MS = 15000;
const SHOWN_QUIET_MS = 2000;
const SHOWN_ROWS_MS = 8000;

async function ensureShownValue(page, step, inputs, choice) {
  const want = interpolate(step.value || "", inputs);
  const same = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase() === want.replace(/\s+/g, " ").trim().toLowerCase();
  const stop = (why, more) => Object.assign(new Error(notSet(choice.group_label, want, why)), { badInput: true, shownValue: true, ...more });
  // The row to press. Several rows can say the same (a "recent" group above the full list): only the person can tell
  // them apart, by what each says and sits under. A kept answer holds only while those rows read exactly as they did.
  const described = async (list, texts, hits) => {
    const said = [];
    for (const i of hits) {
      const under = await evalOn(list.nth(i), pageScripts.rowHeading);
      const words = String(texts[i]).split("\n").map((line) => line.trim()).filter(Boolean).join(", ");
      said.push(under ? `${words}, under "${under}"` : words);
    }
    return said;
  };
  const rowAt = async (list, read) => {
    // Groups of rows can arrive one after another: decide only on rows unchanged for a while, and wait for an answered one.
    const end = Date.now() + SHOWN_ROWS_MS;
    let hits, said, seen, since;
    for (;;) {
      const texts = await read();
      hits = liveOptionHits(want, texts);
      said = await described(list, texts, hits);
      if (JSON.stringify(said) !== seen) { seen = JSON.stringify(said); since = Date.now(); }
      const answered = step._pick_answer == null || said.includes(step._pick_answer);
      if ((answered && Date.now() - since >= SHOWN_QUIET_MS) || Date.now() >= end) break;
      await page.waitForTimeout(500);
    }
    if (!hits.length) throw stop("the list does not show it");
    // Rows that read the same can be told apart only by place, which is asked but never kept.
    const alike = new Set(said).size < said.length;
    const rows = alike ? said.map((line, n) => `${line} (number ${n + 1} from the top)`) : said;
    const key = `${want} rows ${crypto.createHash("sha1").update(JSON.stringify([want, [...rows].sort()])).digest("hex")}`;
    const kept = step._saved_rows ? step._saved_rows(key, want) : { exact: null, any: [] };
    // Once someone has said which row, a lone row is pressed only if it is that one: the other may not be there yet.
    if (rows.length === 1 && step._pick_answer == null && !kept.any.length) return hits[0];
    const answer = step._pick_answer != null ? step._pick_answer
      : rows.length === 1 ? kept.any.find((row) => row === rows[0]) : !alike && kept.exact;
    if (rows.includes(answer)) {
      if (step._pick_answer == null) step._pick_note = `I picked "${answer}" from the list, as you chose.`;
      return hits[rows.indexOf(answer)];
    }
    const times = rows.length === 1 ? "once, not as it did before" : `${rows.length} times`;
    throw stop(`the list shows it ${times}`, {
      tiedLabels: rows, pickAsked: key, noMemory: alike,
      pickText: `The list for "${choice.group_label}" shows "${want}" ${times}. Which one should be picked?`,
    });
  };
  const act = async (box) => {
    // Search text left in a drawn dropdown is not a choice, and leaving the box drops it: only read it once left.
    const shows = async () => {
      await box.blur({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
      return evalOn(box, pageScripts.shownValue);
    };
    const settles = () => pollPositive(async () => same(await shows()), CHOICE_MENU_OPEN_TIMEOUT_MS);
    if (choice.check) {
      if (!await settles()) throw stop("it no longer shows that");
      return;
    }
    if (same(await shows())) return;
    // Once the dropdown was touched, an error is final: a second try could read a half-made pick as done.
    let touched = false;
    let typedIn = null;
    try {
      const listed = await evalOn(box, pageScripts.selectOptionLabels);
      if (choice.button) {
        // A list button: its choices are whatever it opens (menu items or options), in the page, not inside it.
        const items = page.getByRole("option").or(page.getByRole("menuitem")).or(page.getByRole("menuitemradio"));
        const shown = async () => liveOptionHits(want, await items.allInnerTexts()).length > 0;
        const found = () => pollPositive(shown, CHOICE_MENU_OPEN_TIMEOUT_MS);
        const press = () => box.click({ timeout: ACTION_TIMEOUT_MS });
        await press();
        touched = true;
        // A question leaves the list open, and then that press closed it: press once more. The button says whether its
        // list is open; other menus on the page say nothing, so without that only the wanted row or a search box counts.
        const isOpen = async () => {
          const said = await box.getAttribute("aria-expanded");
          return said === "true" || (said === null && (await shown() || await countOn(page.locator("input:focus")) === 1));
        };
        if (!await pollPositive(isOpen, CHOICE_MENU_OPEN_TIMEOUT_MS)) await press();
        // A long list shows only some choices until it is searched, in the box that opened with the cursor in it.
        if (!await found()) {
          typedIn = page.locator("input:focus");
          if (await typedIn.fill(want, { timeout: SECONDARY_ACTION_TIMEOUT_MS }).then(() => true, () => false)) await found();
        }
        await items.nth(await rowAt(items, () => items.allInnerTexts())).click({ timeout: ACTION_TIMEOUT_MS });
      } else if (listed) {
        const at = await rowAt(box.locator("option"), () => evalOn(box, pageScripts.selectOptionLabels));
        touched = true;
        await box.selectOption({ index: at }, { timeout: ACTION_TIMEOUT_MS });
      } else {
        const listOf = async () => (await box.getAttribute("aria-controls")) || (await box.getAttribute("aria-owns"));
        // The control's own list when it names one, looked for in its own frame.
        const options = async () => {
          const id = await listOf();
          const root = box.locator("xpath=ancestor::html");
          return (id ? root.locator(`[id=${JSON.stringify(id)}]`) : root.locator("role=listbox")).getByRole("option");
        };
        const opened = async () => (await options()).first().waitFor({ state: "visible", timeout: CHOICE_MENU_OPEN_TIMEOUT_MS })
          .then(() => true, () => false);
        await box.click({ timeout: ACTION_TIMEOUT_MS });
        touched = true;
        if (!await opened()) {
          await box.press("ArrowDown", { timeout: SECONDARY_ACTION_TIMEOUT_MS });
          await opened();
        }
        const find = async () => liveOptionHits(want, await (await options()).allInnerTexts()).length > 0;
        if (!await find()) {
          // A long list shows only some choices until it is searched (a box that can't be typed in refuses the fill).
          typedIn = box;
          if (await box.fill(want, { timeout: ACTION_TIMEOUT_MS }).then(() => true, () => false)) {
            await opened();
            await pollPositive(find, CHOICE_MENU_OPEN_TIMEOUT_MS);
          }
        }
        const list = await options();
        await list.nth(await rowAt(list, () => list.allInnerTexts())).click({ timeout: ACTION_TIMEOUT_MS });
      }
      if (!await settles()) throw stop("it was picked but the dropdown does not show it");
    } catch (err) {
      if (!touched) throw err;
      if (typedIn) {
        await typedIn.fill("", { timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
        await typedIn.blur({ timeout: SECONDARY_ACTION_TIMEOUT_MS }).catch(() => {});
      }
      // mayHaveActed: the settle retry must not run this again on a box we typed in.
      throw Object.assign(err.shownValue ? err : stop("the dropdown could not be used"), { mayHaveActed: true });
    }
  };
  if (!choice.button) return withLocator(page, step, inputs, PRIMARY, SHOWN_WAIT_MS, (locator) => act(locator.first()));
  // The button's recorded name holds the old value, so it is found by its caption alone, and must be the only one.
  // shortcut: the top page only; a list button inside a frame stops the run.
  const button = page.getByRole("button", { name: new RegExp(`^${choice.group_label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s`) });
  if (!await pollPositive(async () => (await countOn(button)) === 1, SHOWN_WAIT_MS)) {
    throw stop("the page does not show exactly one such list");
  }
  await act(button);
}

module.exports = { ensureShownValue };
