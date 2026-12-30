""" "Always the first row" (owner, 2026-12-25, PG-09 / PG-17): a clicked item of a list that is another one every time, and
that no value names in advance (the latest mail from a sender), can be found by where it sits: the row on top.

Offered only when the recorded page proves it: the clicked element is found on the saved page, it sits in a row of one
list, and that list's own first row holds the same kind of element at the same spot (``_like``), and is a row of data,
not the list's headings (``_no_headings_on_top``). Code builds the address from the recorded page;
only the person's answer applies it (editor/parameterize.py::bind_first_row), never to a step that cannot be
undone. At run time the row is taken from exactly one visible list, and no row, or a first row without that spot, stops
the run (runtime/app/resolution/rows.js::firstRowSpot, which checks the live first row by the same ``spot_like`` facts)."""

from __future__ import annotations

import re
from typing import Any

import soupsieve
from bs4 import BeautifulSoup, Tag

from conxa_compile.compiler.entity_binding import (
    _HEADER_PARENTS, _MAX_ROW_SEARCH_DEPTH, _PANEL_SEARCH_DEPTH, _ROW_ROLES, _build_container_selector, _css_class_selector,
    _names_a_data_row, _stable_selector,
)
from conxa_compile.compiler.stable_hash import strip_dynamic_classes
from conxa_core.popup_answers import is_risky_label

_STEP = re.compile(r"^([A-Za-z][\w-]*)\[(\d+)\]$")
_CHOICE_ROLES = frozenset({"option", "menuitem"})   # a suggestion follows what was typed (clarify "pick_match")
_HIDDEN = re.compile(r"display\s*:\s*none", re.IGNORECASE)
# A class that says what the row is doing now, not what it is: the highlighted suggestion is "active".
_STATE_CLASS = re.compile(r"(?:^|[-_])(?:active|selected|highlighted|focus|focused|hover)$", re.IGNORECASE)


def _place(el: Tag) -> int:
    return 1 + sum(1 for s in el.previous_siblings if isinstance(s, Tag) and s.name == el.name)


def _clicked(soup: BeautifulSoup, ev: dict[str, Any]) -> Tag | None:
    """The one element of the saved page at the recorded place, or None."""
    parts = [_STEP.match(p) for p in str((ev.get("selectors") or {}).get("xpath") or "").strip("/").split("/")]
    if not parts or not all(parts):
        return None
    found = []
    for el in soup.find_all(parts[-1][1].lower()):
        at: Any = el
        for want in reversed(parts):
            if not isinstance(at, Tag) or at.name != want[1].lower() or _place(at) != int(want[2]):
                break
            at = at.parent
        else:
            found.append(el)
    return found[0] if len(found) == 1 else None


def _facts(el: Tag) -> dict[str, Any]:
    html = str(el)
    return {"tag": el.name, "id": el.get("id") or "", "classes": el.get("class") or [], "role": el.get("role") or "",
            "outer_html": html[: html.find(">") + 1]}


def _shown(el: Tag) -> bool:
    return not any(isinstance(a, Tag) and (a.has_attr("hidden") or _HIDDEN.search(str(a.get("style") or ""))) for a in [el, *el.parents])


# What a person can press. Same lists and same reading as runtime/app/page_scripts/rows.js::rowSpotFacts; change both.
_CONTROLS = "a, button, input, select, textarea, [role=button], [role=link], [role=checkbox], [onclick]"
_CELLS = "td, th, [role=gridcell], [role=cell]"


def _spot_facts(row: Tag, spot: str) -> dict[str, Any] | None:
    """What sits at ``spot`` of ``row``: the control there (or the element itself), its words, and how many controls share
    its cell. None when the row has nothing there."""
    el = row.select_one(spot) if spot else row
    if el is None:
        return None
    inside = [el, *el.parents]
    inside = inside[: next(i for i, a in enumerate(inside) if a is row) + 1]
    at = next((a for a in inside if soupsieve.match(_CONTROLS, a)), None)
    cell = next((a for a in inside if soupsieve.match(_CELLS, a)), row)
    it = at if at is not None else el
    image = it.select_one("img[alt]")
    words = (it.get("aria-label"), it.get_text(), it.get("title"), it.get("value"), image.get("alt") if image else "")
    return {"label": next((w for w in (" ".join(str(x or "").split()) for x in words) if w), ""),
            "tag": it.name, "role": str(it.get("role") or ""), "controls": len(cell.select(_CONTROLS)),
            "cells": len(row.find_all(True, recursive=False)) if row.name == "tr" else 0, "control": at is not None}


def _lead(row: Tag, spot: str, label: str) -> str:
    """The control's own words, when the rest of its name is text its row shows elsewhere: "Download PDF for" of
    "Download PDF for Change of Transfer Agent". Those other words name the item, not what the press does (PG-39)."""
    el = row.select_one(spot) if spot else row
    if el is None:
        return ""
    it = next((a for a in [el, *el.parents] if soupsieve.match(_CONTROLS, a)), el)
    around = " ".join(" ".join(str(t) for t in row.find_all(string=True) if not any(p is it for p in t.parents)).split())
    words = label.split()
    return next((" ".join(words[:n]) for n in range(1, len(words)) if f" {' '.join(words[n:])} " in f" {around} "), "")


def _headings(row: Tag) -> bool:
    cells = row.find_all(True, recursive=False)
    return bool(cells) and all(c.name == "th" or c.get("role") == "columnheader" for c in cells)


def _no_headings_on_top(row: Tag, top: Tag) -> bool:
    """True when the page proves the top row is an item. Headings made of ordinary cells look like any other row, so a
    list that marks its headings nowhere proves it only when the person clicked the top row itself."""
    table = row.find_parent("table")
    return (top is row or row.name == "li" or str(row.get("role") or "").lower() in _ROW_ROLES
            or (table is not None and (table.find("thead") is not None or any(_headings(r) for r in table.find_all("tr")))))


def _like(row: Tag, top: Tag, rows: list[Tag], spot: str) -> dict[str, Any] | None:
    """What the first row must show at the spot, on the recorded page and on every run, so that "the first row" never
    presses another button that happens to sit there (a "Delete" where the others have "View"). None = the top row fails."""
    here, there = _spot_facts(row, spot), _spot_facts(top, spot)
    if here is None or there is None or here["cells"] != there["cells"]:
        return None
    others = [f["label"] for f in (_spot_facts(r, spot) for r in rows if r is not row) if f]
    same = others.count(here["label"]) if here["label"] else 0
    button = here["control"] and (here["tag"] != "a" or here["role"] == "button")
    if button and not here["label"]:
        return None   # a picture with no name: nothing says what it does
    # The same words on most rows name what the control does; words of its own are the item's. A cell that is no control
    # holds the item's own text, which two items can share: there it takes every row, and three of them.
    named = button or (same > 0 and (same * 2 >= len(others) if here["control"] else same == len(others) > 1))
    if here["label"] != there["label"] and (named or (here["control"] and same)):
        return None
    # Words that remove, send or pay are only ever pressed when the recorded control had such words itself. Words it
    # takes from its own row are the item's, as long as every such control starts the same way.
    lead = _lead(row, spot, here["label"]) if here["control"] else ""
    risky = here["control"] and is_risky_label(lead or here["label"])
    if there["control"] and is_risky_label(there["label"]) and not risky and not (lead and _lead(top, spot, there["label"]) == lead):
        return None
    extra = {"risky": True} if risky else {"lead": lead} if lead else {}
    if named:
        return {"label": here["label"], "cells": here["cells"], **extra}
    if not _no_headings_on_top(row, top) or any(here[k] != there[k] for k in ("tag", "role", "controls")):
        return None
    return {**{k: here[k] for k in ("tag", "role", "controls", "cells")}, **extra}


def find(ev: dict[str, Any], dom_html: str | None) -> dict[str, Any] | None:
    """``{"container_selector", "target", "like"}``: every row of the list, the clicked spot inside one row ("" = the row
    itself), and what a first row must show there. None when the page does not prove it."""
    target = ev.get("target") or {}
    if (not dom_html or str((ev.get("action") or {}).get("action") or "").lower() not in ("click", "dblclick")
            or str(target.get("role") or "").lower() in _CHOICE_ROLES):
        return None
    soup = BeautifulSoup(dom_html, "html.parser")
    el = _clicked(soup, ev)
    row, path = el, []
    for _ in range(_MAX_ROW_SEARCH_DEPTH + 1):
        if row is None or not isinstance(row.parent, Tag) or row.name in ("body", "html"):
            return None
        rows = [s for s in row.parent.children if isinstance(s, Tag) and s.name == row.name]
        spot = f":scope > {' > '.join(path)}" if path else ""

        def holds(r: Tag, spot: str = spot) -> bool:
            return not spot or r.select_one(spot) is not None

        # A list repeats: two rows with the same spot, or one row the page itself calls a row (a search with one result).
        says_row = str(row.get("role") or "").lower() in _ROW_ROLES
        is_row = _names_a_data_row(_facts(row), row.name) or (row.name == "tbody" and len(rows) > 1)
        if is_row and row.parent.name not in _HEADER_PARENTS and (sum(map(holds, rows)) > 1 or (says_row and len(rows) == 1)):
            break
        path.insert(0, f"{row.name}:nth-of-type({_place(row)})")
        row = row.parent
    else:
        return None
    # The row's own classes are left out: they change with its state (unread, selected), and a list narrowed by them
    # would call the first unread row "the first".
    plain = _build_container_selector(_facts(row.parent), row.name, "")
    above = [_stable_selector(_facts(a)) for a in list(row.parent.parents)[:_PANEL_SEARCH_DEPTH] if a.name not in ("body", "html", "[document]")]
    # The page is saved a moment after the click, when the list may already be hidden behind what the click opened: then
    # nothing says which other lists were hidden too, and the address must single this list out on its own.
    was_shown = _shown(row)
    for container in [plain, *(f"{a} {plain}" for a in above if a)]:
        hits = [r for r in soup.select(container) if not was_shown or _shown(r)]
        if row in hits and len({id(r.parent) for r in hits}) == 1:
            like = None if _headings(hits[0]) else _like(row, hits[0], hits, spot)
            return {"container_selector": f"{container}:visible", "target": spot, "like": like} if like else None
    return None


def offered(ev: dict[str, Any], session_id: str) -> dict[str, Any] | None:
    """``find`` on the page saved with the recorded event; None, never an error, when it cannot be read."""
    from conxa_core.storage.snapshots import read_dom_snapshot

    dom_hash = str((ev.get("snapshot") or {}).get("dom_hash") or "")
    try:
        return find(ev, read_dom_snapshot(session_id, dom_hash)) if session_id and dom_hash else None
    except Exception:  # noqa: BLE001 -- an odd page only means the choice is not offered
        return None


def _whole(text: str) -> str:
    return " ".join(str(text or "").split()).casefold()


def titled_pick(ev: dict[str, Any], typed: str, dom_html: str | None) -> str | None:
    """The titles of a result list, when the clicked result has a part of its own (its title) reading exactly what was
    typed to find it: that selector, else None. Proven on the saved page: two or more titles, and only the clicked one
    reads the typed words, which is what the run asks (entity_binding match "reads", page_scripts/rows.js::rowsReading).
    Titles, not whole results: a list that highlights the typed word shows it inside every result."""
    want = _whole(typed)
    if not want or not dom_html or str((ev.get("target") or {}).get("role") or "").lower() not in ("link", "option"):
        return None
    soup = BeautifulSoup(dom_html, "html.parser")
    el = _clicked(soup, ev)
    if el is None or el.parent is None:
        return None
    title = next((p for p in el.find_all(True) if _whole(p.get_text()) == want), None)
    if title is None:
        return None

    def named(node: Tag) -> str:
        classes = [c for c in node.get("class") or [] if not _STATE_CLASS.search(c)]
        return node.name + _css_class_selector(strip_dynamic_classes(classes))

    row = _build_container_selector(_facts(el.parent), el.name, named(el)[len(el.name):])
    selector = f"{row} {named(title)}"
    try:
        titles = soup.select(selector)
    except Exception:  # noqa: BLE001 -- a selector the parser cannot read proves nothing
        return None
    reading = [t for t in titles if _whole(t.get_text()) == want]
    return selector if len(titles) >= 2 and len(reading) == 1 and reading[0] is title else None
