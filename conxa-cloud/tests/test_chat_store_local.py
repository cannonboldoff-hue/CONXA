"""Shell redesign: chat rows (pin, archive, locked titles, mode), chat history staying on the computer, and the
run chat saving its turns without changing what the model is sent."""

from __future__ import annotations

import json
import os
import sys
import time

import pytest

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
sys.path.insert(0, _PY_DIR)

from conxa_core.config import settings  # noqa: E402
from conxa_core.studio_sync_files import allowed_path  # noqa: E402
from conxa_compile.conversation import thread_store as ts  # noqa: E402


@pytest.fixture(autouse=True)
def _data(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)


def test_pin_archive_and_rename_lock():
    chat = ts.create_chat("New chat", "run")
    assert chat["mode"] == "run" and chat["pinned"] is False and chat["archived"] is False and chat["title_locked"] is False
    assert ts.set_chat_flag(chat["id"], "pinned", True)["pinned"] is True
    assert ts.set_chat_flag(chat["id"], "archived", True)["archived"] is True
    with pytest.raises(ValueError):
        ts.set_chat_flag(chat["id"], "title", True)
    assert ts.set_auto_title(chat["id"], "Pay invoices")["title"] == "Pay invoices"
    ts.rename_chat(chat["id"], "Mine")
    assert ts.set_auto_title(chat["id"], "Robot title") is None
    ts.touch_chat(chat["id"], title="Another")
    assert ts.list_chats()[0]["title"] == "Mine" and ts.list_chats()[0]["title_locked"] is True


def test_old_rows_read_as_planning_chats():
    (settings.data_dir / "chats").mkdir()
    (settings.data_dir / "chats" / "index.json").write_text(
        json.dumps({"chats": [{"id": "chat_old", "title": "Old", "created_at": "a", "updated_at": "a"}]}), encoding="utf-8")
    row = ts.list_chats()[0]
    assert (row["mode"], row["pinned"], row["archived"], row["title_locked"]) == ("plan", False, False, False)


def test_title_is_cut_on_a_word():
    assert ts.title_from("short one") == "short one"
    assert ts.title_from("please download every invoice for last quarter now") == "please download every invoice for last…"


def test_chat_history_and_workflow_marks_never_sync():
    for path in ("chats/index.json", "chats/chat_x.jsonl", "shell/workflow_marks.json", "shell/notifications.json"):
        for kind in ("private", "workflow", "group"):
            assert not allowed_path(kind, path), (kind, path)
    assert allowed_path("private", "answer_memory.json")


def test_chat_commands_filter_archived_and_flag():
    from handlers.conversation import ConversationMixin

    b = ConversationMixin()
    one = b.cmd_chat_create({"mode": "run"}, "r")["chat"]
    two = b.cmd_chat_create({"mode": "nonsense"}, "r")["chat"]
    assert one["mode"] == "run" and two["mode"] == "plan"
    b.cmd_chat_archive({"chat_id": one["id"], "archived": True}, "r")
    assert [c["id"] for c in b.cmd_chat_list({}, "r")["chats"]] == [two["id"]]
    assert [c["id"] for c in b.cmd_chat_list({"archived": True}, "r")["chats"]] == [one["id"]]
    assert b.cmd_chat_pin({"chat_id": two["id"], "pinned": True}, "r")["chat"]["pinned"] is True


FLOWS = [{"workspace_id": "w", "skill": "pay", "name": "Pay invoice", "description": "",
          "inputs": [{"name": "invoice", "label": "Invoice number"}]}]


def _app(monkeypatch, asked):
    from conxa_compile.running import computer_runtime as cr
    from handlers import my_workflows, run_chat_flow
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    monkeypatch.setattr(cr, "home", lambda: settings.data_dir)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)
    monkeypatch.setattr(my_workflows, "_emit_event", lambda *a, **k: asked.setdefault("events", []).append(k))
    monkeypatch.setattr(run_chat_flow, "_emit_event", lambda *a, **k: asked.setdefault("events", []).append(k))

    class App(MyWorkflowsMixin):
        def _ask_running_ai(self, payload, task="run_chat"):
            asked.setdefault(task, []).append(json.dumps(payload, sort_keys=True))
            if task == "chat_title":
                return {"title": "  Pay *an* invoice. "}
            return {"tool": "run", "workflow": 1, "inputs": {"invoice": "INV-7"}}

        def _running_ai(self):
            return None

        def _chat_is_local(self):
            return False

    return App()


def test_run_chat_saves_both_turns_names_the_chat_and_sends_the_model_the_same(monkeypatch):
    asked: dict = {}
    app = _app(monkeypatch, asked)
    chat = ts.create_chat("New chat", "run")
    unsaved = app.cmd_run_chat({"message": "pay INV-7 please"}, "1")
    saved = app.cmd_run_chat({"message": "pay INV-7 please", "chat_id": chat["id"]}, "2")
    assert asked["run_chat"][0] == asked["run_chat"][1]
    items = ts.read_raw(f"chat:{chat['id']}")
    assert [i["kind"] for i in items] == ["user_message", "assistant_message"]
    assert items[1]["reply"]["tool"] == "run"
    assert saved["item_id"] == items[1]["id"] and unsaved["item_id"] is None   # which request "Auto approve" may start (MD-46)
    for _ in range(50):
        if asked.get("events"):
            break
        time.sleep(0.05)
    assert ts.list_chats()[0]["title"] == "Pay an invoice"
    assert asked["chat_title"] == [json.dumps({"user_text": "pay INV-7 please"}, sort_keys=True)]
    assert asked["events"][0]["phase"] == "chat_title"
    app.cmd_run_chat({"message": "second", "chat_id": chat["id"]}, "3")
    assert len(asked["chat_title"]) == 1  # only the first reply names the chat


def test_private_bundle_carries_no_chats_and_ignores_old_copies():
    from services import studio_sync

    ts.create_chat("New chat", "run")
    (settings.data_dir / "answer_memory.json").write_text("{}", encoding="utf-8")
    assert set(studio_sync._private_files()) == {"answer_memory.json"}
    studio_sync.apply_bundle("private:u1", {"chats/index.json": b"{}", "answer_memory.json": b"{}"})
    assert not any(c["title"] == "x" for c in ts.list_chats())


def test_workflow_pin_and_archive_persist_locally_and_never_sync(monkeypatch):
    from conxa_compile.conversation import workflow_marks as wm
    from conxa_core.models.workflow import Workflow
    from conxa_core.storage.group_store import create_group
    from conxa_core.storage.workflow_store import save_workflow
    from handlers.workflows import WorkflowsMixin

    monkeypatch.setattr(settings, "database_url", "")
    g = create_group("Sales")
    wf = save_workflow(Workflow(id="wf_a", slug="a", name="Alpha", group_id=g.id, target_url="https://x.test", workspace_id="w"))
    app = WorkflowsMixin()
    assert app.cmd_workflow_pin({"workflow_id": wf.id, "pinned": True}, "r") == {"pinned": [wf.id], "archived": []}
    assert app.cmd_workflow_archive({"workflow_id": wf.id, "archived": True}, "r")["archived"] == [wf.id]
    assert wm.read() == {"pinned": [wf.id], "archived": [wf.id]}
    assert app.cmd_workflow_pin({"workflow_id": wf.id, "pinned": False}, "r")["pinned"] == []
    with pytest.raises(Exception):
        app.cmd_workflow_pin({"workflow_id": "wf_nope", "pinned": True}, "r")
    app.cmd_workflow_archive({"workflow_id": wf.id, "archived": False}, "r")
    with pytest.raises(Exception) as dup:  # a second workflow with the same name is refused on this computer
        app.cmd_create_workflow({"name": " alpha ", "group_id": g.id}, "r")
    assert getattr(dup.value, "code", "") == "name_taken"


def test_an_archived_workflows_name_can_be_used_again(monkeypatch):
    from conxa_core.models.workflow import Workflow
    from conxa_core.storage.group_store import create_group
    from conxa_core.storage.workflow_store import get_workflow, save_workflow
    from handlers.workflows import WorkflowsMixin

    monkeypatch.setattr(settings, "database_url", "")
    g = create_group("Sales")
    for wid, name in (("wf_old", "Alpha"), ("wf_other", "Beta")):
        save_workflow(Workflow(id=wid, slug=wid, name=name, group_id=g.id, target_url="https://x.test", workspace_id="w"))
    app = WorkflowsMixin()
    asked: list[str] = []
    app._cloud_json = lambda path: asked.append(path) or {"available": True, "checked": True}
    app.cmd_workflow_archive({"workflow_id": "wf_old", "archived": True}, "r")

    assert app.cmd_workflow_name_check({"name": "alpha"}, "r") == {"available": True}
    assert asked[-1].endswith("&exclude=wf_old")  # the cloud still holds the old name until the rename syncs

    made = app.cmd_create_workflow({"name": "Alpha", "group_id": g.id}, "r")["workflow"]
    assert made["name"] == "Alpha" and get_workflow("wf_old").name == "Alpha (archived)"

    # Renaming onto an archived name frees it the same way, and takes the next free suffix.
    app.cmd_workflow_archive({"workflow_id": made["id"], "archived": True}, "r")
    app.cmd_update_workflow({"workflow_id": "wf_other", "name": "Alpha"}, "r")
    assert get_workflow(made["id"]).name == "Alpha (archived 2)"


def test_run_chat_open_makes_a_chat_with_the_input_card_and_asks_no_model(monkeypatch):
    asked: dict = {}
    app = _app(monkeypatch, asked)
    from conxa_compile.running import computer_runtime as cr

    monkeypatch.setattr(cr, "installed_workflows", lambda _d: [
        {"workspace_id": "w", "skill": "s", "name": "Raise issue", "inputs": [{"name": "title"}], "ask_first": False}])
    opened = app.cmd_run_chat_open({"workspace_id": "w", "skill": "s"}, "1")
    chat_id = opened["chat_id"]
    [item] = ts.read_raw(f"chat:{chat_id}")
    assert opened["item_id"] == item["id"]
    assert item["reply"]["missing"] == ["title"] and item["reply"]["inputs"] == {}
    assert not asked
    # UX-09: pressing Run again on the same workflow reuses its chat with a fresh request, not a second chat of that name.
    again = app.cmd_run_chat_open({"workspace_id": "w", "skill": "s"}, "2")
    assert again["chat_id"] == chat_id
    # MD-46: the screen is told which request this press made, so it never starts the older one still on screen.
    assert again["item_id"] == ts.read_raw(f"chat:{chat_id}")[-1]["id"] != item["id"]
    assert len(ts.read_raw(f"chat:{chat_id}")) == 2
    assert [c["title"] for c in ts.list_chats()].count("Raise issue") == 1


def test_run_chat_note_is_kept_in_the_chat(monkeypatch):
    app = _app(monkeypatch, {})
    chat = ts.create_chat("New chat", "run")
    app.cmd_run_chat_note({"chat_id": chat["id"], "text": "Raise issue finished."}, "1")
    items = ts.read_raw(f"chat:{chat['id']}")
    assert [(i["kind"], i["text"]) for i in items] == [("assistant_message", "Raise issue finished.")]
    rows = [{"name": "forecast", "value": [{"Day": "Mon"}]}]
    app.cmd_run_chat_note({"chat_id": chat["id"], "text": "A finished.", "outputs": rows}, "2")
    assert ts.read_raw(f"chat:{chat['id']}")[-1]["outputs"] == rows
    steps = [{"key": "0:1", "text": "Open the page", "state": "done"}]
    app.cmd_run_chat_note({"chat_id": chat["id"], "text": "B finished.", "steps": steps}, "3")
    assert ts.read_raw(f"chat:{chat['id']}")[-1]["steps"] == steps


def test_run_again_from_a_failed_line_stays_in_that_chat_with_the_values_used(monkeypatch):
    app = _app(monkeypatch, {})
    from conxa_compile.running import computer_runtime as cr
    flow = {"workspace_id": "w", "skill": "s", "name": "Wiki", "inputs": [{"name": "q"}, {"name": "p", "sensitive": True}]}
    monkeypatch.setattr(cr, "installed_workflows", lambda _dir: [flow])
    chat = ts.create_chat("Running the wiki check", "run")
    app.cmd_run_chat_note({"chat_id": chat["id"], "text": "no", "for": "i1", "failed": {"skill": "s"}}, "1")
    assert ts.read_raw(f"chat:{chat['id']}")[-1]["failed"] == {"skill": "s"}
    opened = app.cmd_run_chat_open({"workspace_id": "w", "skill": "s", "chat_id": chat["id"], "inputs": {"q": "moon", "p": "x"}}, "2")
    assert opened["chat_id"] == chat["id"]
    reply = ts.read_raw(f"chat:{chat['id']}")[-1]["reply"]
    assert reply["inputs"] == {"q": "moon"} and reply["missing"] == ["p"]


def test_a_message_is_kept_when_conxa_closes_before_the_ai_answers(monkeypatch):
    """BUG-55: the chat came back empty, because nothing was written until the answer arrived."""
    app = _app(monkeypatch, [])

    def closed(*_a, **_k):
        raise SystemExit

    app._ask_running_ai = closed
    chat = ts.create_chat("New chat", "run")
    with pytest.raises(SystemExit):
        app.cmd_run_chat({"message": "pay INV-7", "chat_id": chat["id"]}, "1")
    assert [(i["kind"], i["text"]) for i in ts.read_raw(f"chat:{chat['id']}")] == [("user_message", "pay INV-7")]
    assert next(c for c in ts.list_chats() if c["id"] == chat["id"])["title"] != "New chat"


GUIDED = [{"workspace_id": "w", "skill": "s", "name": "Raise issue",
           "inputs": [{"name": "title"}, {"name": "pin", "sensitive": True}]}]


def test_a_guided_schedule_is_one_card_that_is_revised_and_keeps_no_secret(monkeypatch):
    asked: dict = {}
    app = _app(monkeypatch, asked)
    from conxa_compile.running import computer_runtime as cr

    monkeypatch.setattr(cr, "installed_workflows", lambda _d: GUIDED)
    who = {"workspace_id": "w", "skill": "s"}
    opened = app.cmd_run_chat_open({**who, "kind": "schedule",
                                    "answers": {"values": {"title": "T", "pin": "4321", "other": "no"}, "skipped": []}}, "1")
    thread = f"chat:{opened['chat_id']}"
    [card] = ts.read_raw(thread)
    assert (card["card_type"], card["state"], card["id"]) == ("guided_schedule", "open", opened["item_id"])
    assert card["workflow"] == {**who, "name": "Raise issue"} and card["answers"]["values"] == {"title": "T"}
    assert "4321" not in (settings.data_dir / "chats").joinpath(f"{opened['chat_id']}.jsonl").read_text(encoding="utf-8")
    assert not asked
    # Run or Schedule again uses the same chat.
    assert app.cmd_run_chat_open(who, "2")["chat_id"] == opened["chat_id"]

    saved = app.cmd_run_guide_save({"chat_id": opened["chat_id"], "card_id": card["card_id"], "state": "done", "result": "Scheduled.",
                                    "answers": {"values": {"title": "U", "pin": "4321"}, "fixes": {"2": {"title": "V", "pin": "9"}}}}, "3")["item"]
    assert (saved["card_id"], saved["revision"], saved["state"], saved["result"]) == (card["card_id"], 2, "done", "Scheduled.")
    assert saved["workflow"] == card["workflow"]
    assert saved["answers"] == {"values": {"title": "U"}, "fixes": {"2": {"title": "V"}}}
    with pytest.raises(Exception) as unknown:
        app.cmd_run_guide_save({"chat_id": opened["chat_id"], "card_id": "cd_nope", "state": "open"}, "4")
    assert getattr(unknown.value, "code", "") == "card_not_found"
    with pytest.raises(Exception) as bad:
        app.cmd_run_guide_save({"chat_id": opened["chat_id"], "card_id": card["card_id"], "state": "gone"}, "5")
    assert getattr(bad.value, "code", "") == "invalid_input"


def test_a_schedule_with_no_workflow_picks_one_later_and_a_list_needs_one(monkeypatch):
    app = _app(monkeypatch, {})
    from conxa_compile.running import computer_runtime as cr

    monkeypatch.setattr(cr, "installed_workflows", lambda _d: GUIDED)
    first = app.cmd_run_chat_open({"kind": "schedule"}, "1")
    assert app.cmd_run_chat_open({"kind": "schedule"}, "2")["chat_id"] == first["chat_id"]
    assert [c["title"] for c in ts.list_chats()] == ["New schedule"]
    card = ts.read_raw(f"chat:{first['chat_id']}")[0]
    assert card["workflow"] is None
    saved = app.cmd_run_guide_save({"chat_id": first["chat_id"], "card_id": card["card_id"], "state": "open",
                                    "workflow": {"workspace_id": "w", "skill": "s"}, "answers": {"values": {}}}, "3")["item"]
    assert saved["workflow"] == {"workspace_id": "w", "skill": "s", "name": "Raise issue"}
    with pytest.raises(Exception) as none:
        app.cmd_run_chat_open({"kind": "list"}, "4")
    assert getattr(none.value, "code", "") == "not_available"
