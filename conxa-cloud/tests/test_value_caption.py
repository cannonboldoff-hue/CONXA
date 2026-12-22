"""A value is found by the words beside it (MD-12, MD-14): the recorder writes them down and the runtime finds the value
by the same rule. Both are run here in a real browser, on the two shapes that failed: a count with its unit, and a
labelled field whose value sits inside shadow roots."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
from test_recorder_bridge_js import _action_events, _install_bridge, browser, page  # noqa: F401 -- pytest fixtures

PAGE_SCRIPTS = (Path(__file__).resolve().parents[2] / "runtime" / "app" / "page_scripts.js").read_text(encoding="utf-8")
_START = PAGE_SCRIPTS.index("function elementsCaptioned")
ELEMENTS_CAPTIONED = PAGE_SCRIPTS[_START:PAGE_SCRIPTS.index("\n}\n", _START) + 2]


def _counts(stars: str, watching: str) -> str:
    one = f'<div><span><svg></svg> <strong class="s">{stars}</strong> stars</span></div>'
    # The page holds a second copy for narrow windows, hidden at this width.
    return (f"<aside><h3>Stars</h3>{one}<h3>Watchers</h3><div><span><strong>{watching}</strong> watching</span></div></aside>"
            f'<aside style="display:none">{one}</aside><button>Star <strong>{stars}</strong></button>')


# The label sits in one component's shadow root, the value two more components down, slotted in (Salesforce's shape).
_FIELDS = """(values) => {
  document.body.innerHTML = '';
  const define = (name, html) => customElements.get(name) || customElements.define(name, class extends HTMLElement {
    constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = html(this); } });
  define('x-field', (h) => `<div><p>${h.getAttribute('label')}</p><p><slot></slot></p></div>`);
  define('x-phone', (h) => `<a href="tel:1">${h.getAttribute('v')}</a>`);
  document.body.innerHTML = `<nav><a href="#">Home</a><a href="#">Reports</a></nav>` + values.map(([label, v]) =>
    `<x-field label="${label}"><x-phone v="${v}"></x-phone></x-field>`).join('');
}"""


def _recorded_caption(page) -> str:
    events = _action_events(page, "extract")
    assert len(events) == 1
    return events[0]["extract"].get("caption", "")


def _replayed(page, tag: str, caption: str) -> list[str] | None:
    """The values a run would take, or None when it cannot be told which one is meant."""
    return page.locator(f"{tag}:visible").evaluate_all(
        f"(els, w) => {{ const at = ({ELEMENTS_CAPTIONED})(els, w); return at && at.map((i) => els[i].textContent.trim()); }}",
        caption)


def test_a_count_is_found_by_its_unit_on_another_page(page):  # noqa: F811
    _install_bridge(page, _counts("799", "69"))
    page.evaluate("() => window.__conxaCapture(true)")
    page.click("aside strong.s")
    page.wait_for_timeout(60)
    assert _recorded_caption(page) == "stars"
    page.set_content(_counts("1.2k", "4"))
    assert _replayed(page, "strong", "stars") == ["1.2k"]
    page.set_content("<p><strong>5</strong> forks</p>")
    assert _replayed(page, "strong", "stars") == []


def test_a_field_in_shadow_roots_is_found_by_its_label(page):  # noqa: F811
    _install_bridge(page, "<p></p>")
    page.evaluate(_FIELDS, [["Phone number", "222-0002"], ["Website", "example.test"]])
    page.evaluate("() => window.__conxaCapture(true)")
    page.click("text=222-0002")
    page.wait_for_timeout(60)
    assert _recorded_caption(page) == "Phone number"
    page.evaluate(_FIELDS, [["Website", "other.test"], ["Phone number", "911-5550"]])
    assert _replayed(page, "a", "Phone number") == ["911-5550"]
    page.evaluate(_FIELDS, [["Phone number", "1"], ["Phone number", "2"]])
    assert _replayed(page, "a", "Phone number") is None   # two: the run refuses, it never picks


@pytest.mark.parametrize("html", [
    "<p><strong id='v'>12</strong> stars</p><p><strong>7</strong> stars</p>",   # two share the words
    "<p>Invoice 4411 total <strong id='v'>12</strong></p>",                     # words that hold data
    "<h2>Dune <b id='v'>12</b></h2>",                                           # a title, not a label
    "<div><strong id='v'>12</strong></div>",                                    # nothing beside it
])
def test_no_caption_when_the_words_cannot_name_the_value(page, html):  # noqa: F811
    _install_bridge(page, html)
    page.evaluate("() => window.__conxaCapture(true)")
    page.click("#v")
    page.wait_for_timeout(60)
    assert _recorded_caption(page) == ""


@pytest.mark.parametrize("html, caption", [
    ("<div>Status <b id='v'>Open</b> Owner <b>Kiran</b></div>", "Status"),        # never the neighbour's value
    ("<div><div>Status <b>Open</b></div><b id='v'>Kiran</b></div>", ""),           # the box beside holds a value
    ("<div><span>Price</span> <b id='v'>12</b> <span>per month</span></div>", "Price"),
    ("<div><p>Phone</p><p></p><p><b id='v'>555</b></p></div>", ""),                # an empty field sits between
    ("<h3>Stars</h3><div><b id='v'>12</b> stars</div>", "stars"),   # a title is no field
    ("<div><strong>Total</strong></div><div>Total <b id='v'>12</b></div>", ""),    # the words are on the page twice
])
def test_the_caption_is_only_the_words_right_beside_the_value(page, html, caption):  # noqa: F811
    _install_bridge(page, html)
    page.evaluate("() => window.__conxaCapture(true)")
    page.click("#v")
    page.wait_for_timeout(60)
    assert _recorded_caption(page) == caption
