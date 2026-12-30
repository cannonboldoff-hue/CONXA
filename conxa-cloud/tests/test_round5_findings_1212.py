"""Round-5 retest findings (docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-12-round5.md)."""

from __future__ import annotations

from conxa_compile.editor.parameterize import parameterize_click_text
from conxa_compile.editor.input_mutations import reconcile_inputs_with_step_values


def _sig(engine: str, selector: str) -> dict:
    return {"engine": engine, "selector": selector, "durability": 0.8, "orthogonality_class": "x"}


def _doc(*steps: dict) -> dict:
    return {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": list(steps)}]}


def _link_click(text: str) -> dict:
    return {
        "action": "click", "step_id": "s2",
        "identity_bundle": {"fingerprint": {"tag": "a", "role": "link", "inner_text": text}, "stable_hash": "h1",
                            "signals": [_sig("role", f'internal:role=link[name="{text}"]'), _sig("text_based", f'internal:text="{text}"')]},
        "target": {"primary_selector": f'role=link[name="{text}"]'},
    }


def _read(text: str) -> dict:
    return {
        "action": "extract", "step_id": "s3", "value": "heading", "extract": {"source": "text"},
        "identity_bundle": {"fingerprint": {"tag": "h1", "role": "h1", "inner_text": text}, "stable_hash": "h2",
                            "signals": [_sig("text_based", f'internal:text="{text}"'), _sig("xpath", "//main[1]/div[2]/h1[1]")]},
        "target": {"primary_selector": f'text="{text}"'},
        "compiled_selectors": [f'text="{text}"'],
    }


def test_a_read_of_the_clicked_guide_is_not_found_by_the_recorded_words():
    """BUG-42: the heading read after a click that takes a typed guide name was found by the recorded name, which a menu
    link holds on every page, so any typed guide returned the recorded one and the test said it passed."""
    doc, _ = parameterize_click_text(_doc(_link_click("Getting started with GitHub Team"), _read("Getting started with GitHub Team")),
                                     "Getting started with GitHub Team", "onboarding_guide")
    read = doc["skills"][0]["steps"][1]
    bundle = read["identity_bundle"]
    assert [s["selector"] for s in bundle["signals"]] == ["//main[1]/div[2]/h1[1]"]
    assert bundle["fingerprint"]["inner_text"] == "" and bundle["stable_hash"] == ""
    assert read["compiled_selectors"] == [] and read["target"]["primary_selector"] == "//main[1]/div[2]/h1[1]"


def test_a_read_of_the_searched_title_is_not_found_by_the_recorded_words():
    """BUG-43: a search typed as 'the hobbit' and read back as 'The Hobbit' must read the first result of another search."""
    typed = {"action": "type", "step_id": "s1", "value": "{{book_title}}", "input_binding": "book_title"}
    doc = _doc(typed, _read("The Hobbit"))
    doc["inputs"] = [{"id": "book_title", "type": "text", "default": "the hobbit", "options": []}]
    doc, _ = reconcile_inputs_with_step_values(doc)
    assert [s["selector"] for s in doc["skills"][0]["steps"][1]["identity_bundle"]["signals"]] == ["//main[1]/div[2]/h1[1]"]


def test_a_read_that_has_no_other_way_to_be_found_keeps_its_words():
    only = _read("Getting started with GitHub Team")
    only["identity_bundle"]["signals"] = [only["identity_bundle"]["signals"][0]]
    doc, _ = parameterize_click_text(_doc(_link_click("Getting started with GitHub Team"), only),
                                     "Getting started with GitHub Team", "onboarding_guide")
    assert len(doc["skills"][0]["steps"][1]["identity_bundle"]["signals"]) == 1


def test_a_read_of_something_else_is_left_alone():
    doc, _ = parameterize_click_text(_doc(_link_click("Onboarding"), _read("Getting started with GitHub Team")), "Onboarding", "area")
    assert len(doc["skills"][0]["steps"][1]["identity_bundle"]["signals"]) == 2


def test_a_read_beside_the_searched_book_is_not_tied_to_its_section_or_its_recorded_words():
    """BUG-43 (E2c): "First published in 1965 ..." read next to the Dune result stayed tied to "Dune" and to its own words."""
    typed = {"action": "type", "step_id": "s1", "value": "{{search_term}}", "input_binding": "search_term"}
    read = {
        "action": "extract", "step_id": "s5", "value": "details", "extract": {"source": "text"},
        "identity_bundle": {"fingerprint": {"tag": "span", "inner_text": "", "section_heading": "Dune", "anchor_phrases": ["Dune", "Search Books"]},
                            "stable_hash": "", "signals": [_sig("xpath", "//ul[1]/li[1]/div[1]/span[2]")]},
        "target": {"primary_selector": 'text="First published in 1965 155 editions"'},
    }
    doc = _doc(typed, read)
    doc["inputs"] = [{"id": "search_term", "type": "text", "default": "dune", "options": []}]
    doc, _ = reconcile_inputs_with_step_values(doc)
    fp = doc["skills"][0]["steps"][1]["identity_bundle"]["fingerprint"]
    assert fp["section_heading"] == "" and fp["anchor_phrases"] == ["Search Books"]


def test_a_captured_value_leaves_no_address_that_names_its_words():
    """BUG-43 (E2c): the step's own primary address still held the recorded words after they left its identity."""
    from conxa_compile.compiler.content_free_identity import strip_value_from_identity
    from conxa_core.models.skill_spec import ElementFingerprint, IdentityBundle, IdentitySignal, SkillStep

    words = "First published in 1965 155 editions"
    step = SkillStep(
        action={"action": "extract"},
        identity_bundle=IdentityBundle(
            signals=[IdentitySignal(engine="text_based", selector=f'text="{words}"', durability=0.85, orthogonality_class="visible-text"),
                     IdentitySignal(engine="xpath", selector="//ul[1]/li[1]/span[2]", durability=0.4, orthogonality_class="structural")],
            fingerprint=ElementFingerprint(tag="span", inner_text=words)),
        target={"primary_selector": f'text="{words}"', "fallback_selectors": [f'text="{words}"', "//ul[1]/li[1]/span[2]"]})
    strip_value_from_identity(step, {"tag": "span", "inner_text": words})
    assert step.target["primary_selector"] == "//ul[1]/li[1]/span[2]"
    assert step.target["fallback_selectors"] == ["//ul[1]/li[1]/span[2]"]


def test_a_read_named_like_the_date_that_was_picked_is_renamed_after_the_date_is_bound():
    """BUG-32 (still alive in round 5): the date picker is bound after the reads are named, so the read took "date"."""
    from types import SimpleNamespace
    from conxa_compile.compiler.build_reads import _keep_read_names_off_inputs

    picked = SimpleNamespace(action="date_pick", input_binding="date", value="{{date}}")
    read = SimpleNamespace(action="extract", input_binding=None, value="date")
    other = SimpleNamespace(action="extract", input_binding=None, value="date_2")
    _keep_read_names_off_inputs([picked, read, other])
    assert read.value == "date_shown" and other.value == "date_2" and picked.input_binding == "date"


def test_a_run_the_scheduler_made_by_itself_is_in_the_runs_a_person_sees(tmp_path):
    """BUG-36: the 03:22 scheduled run was in neither Recent runs nor the chat's answer."""
    import json
    from conxa_compile.running import computer_runtime as cr

    (tmp_path / "data" / "scheduler").mkdir(parents=True)
    (tmp_path / "data" / "scheduler" / "history.json").write_text(json.dumps([
        {"at": 300, "workspace_id": "w", "skill": "forecast", "ok": True, "message": "Forecast finished", "scheduled": True}]))
    cr.record_run(tmp_path, {"at": 200, "workspace_id": "w", "skill": "forecast", "name": "Forecast", "ok": True, "message": "by hand"})
    runs = cr.waiting_history(tmp_path)
    assert [(r["message"], r["name"]) for r in runs] == [("Forecast finished", "forecast"), ("by hand", "Forecast")]
    assert [r["message"] for r in cr.run_history(tmp_path)] == ["by hand"]   # the app's own file is never written to


# ── PA-3 / BUG-46: "run A, then B, then C" ──────────────────────────────────────────────────────────────────────

_FLOWS = [
    {"workspace_id": "w", "skill": "forecast", "name": "QA r5 Forecast table", "inputs": []},
    {"workspace_id": "w", "skill": "lookup", "name": "QA r4 Row lookup",
     "inputs": [{"name": "name"}, {"name": "password", "sensitive": True}]},
]


def test_the_chat_menu_takes_a_line_of_runs_and_checks_each_one_like_a_single_run():
    from conxa_compile.running import run_chat

    got = run_chat.read({"tool": "run_many", "runs": [
        {"workflow": 1}, {"workflow": 2, "inputs": {"name": "Bach", "password": "x"}}, {"workflow": 2, "inputs": {"name": "Conway"}}]}, _FLOWS)
    assert got["tool"] == "run_many" and [r["skill"] for r in got["runs"]] == ["forecast", "lookup", "lookup"]
    assert got["runs"][1]["inputs"] == {"name": "Bach", "password": "x"} and got["runs"][1]["missing"] == []
    assert run_chat.read({"tool": "run_many", "runs": [{"workflow": 1}, {"workflow": 9}]}, _FLOWS) == {"tool": "help"}
    assert run_chat.read({"tool": "run_many", "runs": [{"workflow": 1}]}, _FLOWS)["tool"] == "run"   # one is just a run
    too_many = {"tool": "run_many", "runs": [{"workflow": 1}] * 7}
    assert len(run_chat.read(too_many, _FLOWS)["runs"]) == run_chat.MAX_QUEUE


def test_code_finds_every_named_step_of_a_line_even_the_same_workflow_twice():
    from conxa_compile.running import run_chat

    said = "Run QA r5 Forecast table, then run QA r4 Row lookup for Bach, then run QA r4 Row lookup for Conway"
    assert run_chat.sequence(said, _FLOWS) == [0, 1, 1]
    assert run_chat.sequence("Run QA r5 Forecast table", _FLOWS) == []
    assert run_chat.sequence("Run QA r4 Row lookup for Bach, Smith, Doe", _FLOWS) == []        # a list of names, not a line
    assert run_chat.sequence("Run QA r5 Forecast table every day, then QA r4 Row lookup", _FLOWS) == []   # a schedule


def test_a_run_cut_short_by_closing_the_app_is_in_the_history_not_invisible(tmp_path):
    """UX-40: a run begun by an earlier Conxa process that never ended shows once as one that did not finish."""
    import json
    from conxa_compile.running import computer_runtime as cr

    (tmp_path / "active-run.json").write_text(json.dumps({"pid": -1, "entry": {"at": 5, "workspace_id": "w", "skill": "forecast", "name": "Forecast"}}))
    runs = cr.waiting_history(tmp_path)
    assert [(r["name"], r["ok"], r["kind"]) for r in runs] == [("Forecast", False, "interrupted")]
    assert not (tmp_path / "active-run.json").exists() and len(cr.waiting_history(tmp_path)) == 1   # said once
    cr.mark_started(tmp_path, {"skill": "x"})
    cr.waiting_history(tmp_path)
    assert (tmp_path / "active-run.json").exists()   # a run of this very process is still going, not cut short


def test_a_long_read_is_not_named_after_the_heading_above_it():
    """UX-37: a whole 7-day forecast read under "Washington DC" was named "Washington dc"."""
    from conxa_compile.compiler.build_reads import _extract_label

    forecast = {"extras": {"section_heading": "Washington DC"}}
    assert _extract_label(forecast, {"inner_text": "This Afternoon High: 52 F Slight Chance Rain Tonight Low: 32 F Clear Saturday High: 50 F"}) == "text"
    assert _extract_label(forecast, {"inner_text": "52 F"}) == "Washington DC"


def test_a_summary_that_says_an_input_with_underscores_is_still_shown(monkeypatch):
    """UX-43: all three tries were turned down for "search_term", and the person got no summary."""
    from conxa_compile.llm import compile_recap

    monkeypatch.setattr(compile_recap, "read_cached", lambda *a, **k: None)
    monkeypatch.setattr(compile_recap, "write_cached", lambda *a, **k: None)
    monkeypatch.setattr(compile_recap, "call_llm", lambda *a, **k: {
        "message": "Your workflow has 6 steps. It searches for the book_title you type and reads the first result."})
    said = compile_recap.write_recap({"step_count": 6})
    assert said and "book title" in said and "_" not in said
    monkeypatch.setattr(compile_recap, "call_llm", lambda *a, **k: {"message": "Your workflow has 6 steps. See `target.selector` for the way in."})
    assert compile_recap.write_recap({"step_count": 6}) is None   # braces, backticks and field paths are still refused


def test_a_value_the_message_goes_on_after_is_flagged_for_a_look():
    """BUG-48: 'name QA-5, "x" safe to delete' was filled as only 'QA-5' and Auto approve could send it."""
    from conxa_compile.running import run_chat

    message = 'Send feedback form with name QA-20261212-r5-form-5, "x" safe to delete'
    assert run_chat.cut_values(message, {"name": "QA-20261212-r5-form-5"}) == ["name"]
    assert run_chat.cut_values("Run lookup for Bach, then run lookup for Conway", {"name": "Bach"}) == []
    assert run_chat.cut_values("Run lookup for Bach, please", {"name": "Bach"}) == []
    assert run_chat.cut_values("Run lookup for Bach", {"name": "Bach"}) == []
    assert run_chat.cut_values("Run lookup for Bach", {"name": "Zed"}) == []
