"use strict";
// In-page: scrolling the page and virtual lists.

function scrollBy([x, y]) {
  window.scrollBy(x, y);
}

// BUILD-30: advance a virtualized container's scroll position by roughly one screenful, or
// reset to the top once the bottom is reached (so a recorded row above the current position is
// still reachable on a later pass). Called via Locator.evaluate(), so `el` is the container
// element Playwright already resolved — self-contained, no closure over module scope (see the
// file-header note: these functions are re-serialized and run standalone in the page realm).
function scrollVirtualContainerStep(el) {
  if (!el) return { advanced: false };
  const before = el.scrollTop;
  const step = Math.max(el.clientHeight || 300, 100);
  const atBottom = before + el.clientHeight >= el.scrollHeight - 2;
  el.scrollTop = atBottom ? 0 : before + step;
  return { advanced: el.scrollTop !== before };
}

// BUILD-30: no compiled virtualized_container hint and no entity binding to key a selector
// off — find the page's (or frame's) own dominant scrollable element (largest
// scrollHeight - clientHeight among auto/scroll-overflow elements) and scroll it the same way.
// For a virtualized listbox or long dropdown with nothing else to go on. Runs via Page/Frame
// .evaluate() (no element argument), so it reads `document` directly.
function scrollDominantScrollableElement() {
  let best = null;
  let bestRange = 0;
  const all = document.querySelectorAll("*");
  for (const el of all) {
    const range = el.scrollHeight - el.clientHeight;
    if (range <= 40 || range <= bestRange) continue;
    const style = getComputedStyle(el);
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") continue;
    best = el;
    bestRange = range;
  }
  if (!best) return { advanced: false };
  const before = best.scrollTop;
  const step = Math.max(best.clientHeight || 300, 100);
  const atBottom = before + best.clientHeight >= best.scrollHeight - 2;
  best.scrollTop = atBottom ? 0 : before + step;
  return { advanced: best.scrollTop !== before };
}

function getScrollY() {
  return window.scrollY;
}

module.exports = { scrollBy, getScrollY, scrollVirtualContainerStep, scrollDominantScrollableElement };
