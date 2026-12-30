"""The Chat tab for people who run workflows."""

from __future__ import annotations

from collections.abc import Callable
import re
from pathlib import Path
from typing import Any

from handlers.protocol import _CommandError, _safe_id


_GUIDES = {"schedule": "guided_schedule", "list": "guided_list"}


def _guide_flow(flow: dict[str, Any] | None) -> dict[str, str] | None:
    return {k: flow[k] for k in ("workspace_id", "skill", "name")} if flow else None


def _guide_answers(raw: Any, flow: dict[str, Any] | None) -> dict[str, Any]:
    """The person's picks as they may be kept in the chat: typed values only for this workflow's own fields, never a secret one."""
    answers = dict(raw) if isinstance(raw, dict) else {}
    plain = {i["name"] for i in (flow or {}).get("inputs") or [] if not i.get("sensitive")}
    if isinstance(answers.get("values"), dict):
        answers["values"] = {k: str(v) for k, v in answers["values"].items() if k in plain and v}
    if isinstance(answers.get("fixes"), dict):
        answers["fixes"] = {row: {k: str(v) for k, v in f.items() if k in plain}
                            for row, f in answers["fixes"].items() if isinstance(f, dict)}
    return answers


# All that stays of a title when nobody can tell which word the password is, besides a workflow's own name.
_PLAIN = set("a an the my our your this that it is was for of on in at to from with by and or run open start do please can "
             "could you i need want how what forgot old new current change reset update "
             "password passwd pwd passcode passphrase pin pass pw secret".split())


def _hide_passwords(message: str, names: list[str]) -> str:
    """A chat is named after its first message, and the name sits in the sidebar for anyone to read. A workflow's own name
    (``names``) stays. Everything typed after a password word goes. What came before it stays only when the password plainly
    follows the word ("password Hunter@2"); otherwise the password may be there too, and only plain words stay."""
    from conxa_compile.running import chat_model

    word = rf"(?i:(?<![a-z])(?:{chat_model.PASSWORD_WORDS}|passphrase|pass|pw|secret)s?(?![a-z]))"
    kept: list[str] = []   # each name becomes one private character while the rest is hidden

    def keep(found: re.Match[str]) -> str:
        name, before, after = found.group(), found.string[:found.start()], found.string[found.end():]
        # A one-word name is also an ordinary word: only "run Unlock" counts, and not "run Unlock password".
        opens = not set(re.findall(r"\w+", before.lower())) - {"please", "run", "open", "start"} and not re.match(rf"\s*{word}", after)
        # Right after a password word it may be the password.
        if re.search(rf"{word}\W*(?:(?i:is)\W+)?$", before) or not (re.search(r"\s", name) or opens):
            return name
        kept.append(name)
        return chr(0xE000 + len(kept) - 1)

    def plain_only(text: str) -> str:
        return re.sub(r"\S+", lambda t: t.group() if t.group().strip(",.;:?!()").lower() in _PLAIN
                      or re.fullmatch("[\ue000-\uf8ff][,.;:]?", t.group()) else "•••", text)

    text = re.sub("[\ue000-\uf8ff]", "", message)
    for name in sorted({n.strip() for n in names if n.strip()}, key=len, reverse=True):
        text = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", keep, text, flags=re.I)
    named = any(re.search(word, name) for name in kept)   # "Rotate login secret Hunter@2": the password may follow the name
    hit = re.search(word, text)
    if hit:
        head, said, tail = text[:hit.start()], hit.group(), text[hit.end():]
        field = {"name": said.lower(), "sensitive": True}
        plainly = chat_model._passwords(text, {"inputs": [field]})[1][hit.start()] == " "
        two = re.search(r"(?i)\b(?:old|previous|change|replace|rotate|swap|switch|reset)\b|\b(?:new|current|to|as|or|and|then)\W*$", head)
        if re.search(r"\S$", head) or not re.match(r"[:=]|[,.;?!\"')]*(?:\s|$)", tail):   # "Pass@123" is itself a password
            head, said = re.sub(r"\S+$", "", head), "•••"
        if plainly and not two and not named:
            head = re.sub(r"\S*(?:[@#$%^&*!~+=]|[A-Za-z]\d|\d[A-Za-z])\S*", "•••", head)
        else:
            head = plain_only(head)
        hidden = ["•••"] if tail.strip(" ?.\n") else []
        text = " ".join([head.strip(), said, *hidden, *re.findall("[\ue000-\uf8ff]", tail)])
    elif named:
        text = plain_only(text)
    else:
        return message
    text = re.sub(r"•••(?:\s+•••)+", "•••", text).strip()
    return re.sub("[\ue000-\uf8ff]", lambda c: kept[ord(c.group()) - 0xE000], text)


def _attached(raw: Any) -> list[str]:
    """The attached paths that are really files on this computer."""
    from conxa_compile.running import run_files

    if not isinstance(raw, list):
        return []
    return [p for p in raw[:run_files.MAX_FILES] if isinstance(p, str) and Path(p).is_file()]


class RunChatMixin:
    """The Chat tab for people who run workflows."""

    def cmd_run_chat(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """One chat turn, read on this computer: the message is sent to no AI. It only ever proposes: running and
        scheduling wait for the person's button, or for the app's own "auto approve" switch."""
        from conxa_compile.running import chat_model, run_chat, run_files
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.practice import installed as practice

        message = str(payload.get("message") or "").strip()
        if not message:
            raise _CommandError("empty", "Type what you want to do.")
        raw = payload.get("files") if isinstance(payload.get("files"), list) else []
        folder = next((Path(p) for p in raw if isinstance(p, str) and Path(p).is_dir()), None)
        gone = [Path(p).name for p in raw if isinstance(p, str) and not Path(p).exists()]
        # Written before anything is worked out: Conxa closed while the model thinks must not lose what was typed (BUG-55).
        answered = self._save_run_turn(payload.get("chat_id"), message)
        flows = cr.installed_workflows(cr.home() / ".conxa")
        # A practice workflow named in the message is answered by code: no model is asked about it, and the model never
        # picks one for any other message.
        real = [f for f in flows if f["workspace_id"] != practice.WORKSPACE]
        said = run_chat.match_name(message, flows, running=True)
        named_practice = said is not None and flows[said]["workspace_id"] == practice.WORKSPACE
        goes_to = "this computer"
        if not flows:
            answered({"tool": "list"})
            return {"reply": {"tool": "list"}, "goes_to": goes_to}
        if named_practice:
            values = (practice.flows().get(flows[said]["skill"]) or {}).get("values") or {}
            reply = run_chat.read({"tool": "run", "workflow": said + 1, "inputs": values}, flows)
            reply["overrode"] = True   # the person presses Run now themselves
        elif not real:
            reply = {"tool": "help"}
        else:
            answer = chat_model.answer(message, real)
            # A name said exactly is never "I did not catch" (BUG-22) and never another workflow (EZ-94).
            picked = run_chat.read(answer, real)
            reply = run_chat.named_wins(picked, message, real)
            if reply["tool"] == "run" and not answer.get("sure"):
                reply["overrode"] = True   # a guess, or words left over ("don't run X"): the person presses Run now
            # A chat opened for one workflow ("Run" in My workflows) knows which one "run this" means (T-BUG-40).
            if reply["tool"] == "help" and (mine := self._chat_workflow(payload.get("chat_id"), real)) is not None \
                    and run_chat.asks_to_run(message):
                reply = run_chat.read({"tool": "run", "workflow": mine + 1}, real)
                reply["overrode"] = True   # "don't run this" reads as "this" too, so it waits for a press
            if reply["tool"] in ("run", "schedule") and (reply["workspace_id"], reply["skill"]) != (picked.get("workspace_id"), picked.get("skill")):
                # Another workflow than the model's has its own inputs to look for.
                flow = next(f for f in real if (f["workspace_id"], f["skill"]) == (reply["workspace_id"], reply["skill"]))
                reply["inputs"] = chat_model.fill(message, flow, flow["name"])
                reply["missing"] = [i["name"] for i in flow["inputs"] if not i.get("optional") and i["name"] not in reply["inputs"]]
            reply = run_chat.once_if_asked(reply, message)
            reply = run_chat.follow_line(reply, message, real)   # "run A, then B": code sees every named step (BUG-46)
        files = [] if gone or (folder and len(raw) > 1) else _attached(raw)   # never some of them
        for one in (reply["runs"] if reply["tool"] == "run_many" else [reply] if reply["tool"] == "run" else []):
            if cut := run_chat.cut_values(message, one.get("inputs") or {}):
                one["check"] = cut   # the card says which value to look at, and Auto approve leaves it for the person (BUG-48)
                one["left_out"] = run_chat.left_out(message, one["inputs"][cut[0]])
        if reply["tool"] == "run_many":
            by_key = {(f["workspace_id"], f["skill"]): f for f in flows}
            for one in reply["runs"]:
                one["ask_first"] = by_key[(one["workspace_id"], one["skill"])].get("ask_first", True)
            if files:
                reply["attached"] = [Path(f).name for f in files]   # files go with one workflow at a time: say so
        if folder and reply["tool"] in ("help", "run_many"):
            reply["attached"] = [folder.name]
        if gone and reply["tool"] in ("help", "run_many"):
            reply["attached"] = gone
        if gone:
            reply["keep"] = [p for p in raw if isinstance(p, str) and Path(p).exists()]   # what stays in the box
        if folder:
            reply["folder"] = str(folder)
        if reply["tool"] == "help" and files:
            reply["attached"] = [Path(f).name for f in files]   # the reply says what it did with the file: nothing yet (UX-31)
        if reply["tool"] in ("run", "schedule"):
            flow = next(f for f in flows if f["workspace_id"] == reply["workspace_id"] and f["skill"] == reply["skill"])
            reply["ask_first"] = flow.get("ask_first", True)
            # A password read from chat may be the wrong word, and the form hides it: the person presses Run (owner, 2026-12-30).
            if any(f.get("sensitive") and f["name"] in reply["inputs"] for f in flow["inputs"]):
                reply["overrode"] = True
            if files:
                reply["files"], reply["inputs"] = run_files.plan(files, flow, reply["inputs"])
                # It may have been meant as a list of runs: a spreadsheet is uploaded only on the person's press (owner, 2026-12-30).
                if any(Path(f).suffix.lower() in run_files.SPREADSHEETS for f in files):
                    reply["overrode"] = True
                reply["missing"] = [n for n in reply["missing"] if n not in reply["inputs"]]
                if reply["files"].get("read"):
                    reply["files"]["goes_to"] = "your company's AI" if self._running_ai() is not None else "Conxa's AI"
            uploads = [n for n in flow.get("file_inputs") or [] if any(f["name"] == n for f in flow["inputs"])]
            if len(uploads) > 1 and files:
                reply["files"]["note"] = "This workflow takes more than one file, so say which file goes where in the boxes."
        if reply["tool"] in ("run", "schedule"):
            # Anything attached that cannot be used is said out loud, never dropped quietly.
            if gone:
                reply["files"] = {"paths": [], "note": f"Conxa could not find: {', '.join(gone[:3])}. Nothing attached was used. Attach again."}
            elif folder and len(raw) > 1:
                reply["files"] = {"paths": [], "note": "Attach one folder on its own, or attach files, not both."}
            elif folder and reply["tool"] == "schedule":
                reply["files"] = {"paths": [str(folder)], "note": "A folder cannot be scheduled from chat. Send it with a message to run it now."}
            elif folder:
                self._folder_runs(folder, next(f for f in flows if f["workspace_id"] == reply["workspace_id"] and f["skill"] == reply["skill"]), reply)
        return {"reply": reply, "goes_to": goes_to, "item_id": answered(reply)}

    def _folder_runs(self, folder: Path, flow: dict[str, Any], reply: dict[str, Any]) -> None:
        """A folder attached to a workflow that takes a file: a list with one run for each file in it."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_files, run_list

        fields = {f["name"]: f for f in flow["inputs"]}
        uploads = [n for n in flow.get("file_inputs") or [] if n in fields]
        files: dict[str, Any] = {"paths": [str(folder)]}
        reply["files"] = files
        if len(uploads) != 1:
            why = "takes more than one file for each run" if uploads else "does not upload any file"
            files["note"] = f"This workflow {why}, so the folder was not used. Running it now would run it without the folder."
            return
        needed = [n for n, f in fields.items() if n != uploads[0] and not f.get("optional")]
        label = lambda n: str(fields[n].get("label") or n).replace("_", " ")
        values = {n: str(v) for n, v in reply["inputs"].items()
                  if n in fields and n != uploads[0] and str(v).strip()}
        if missing := [label(n) for n in needed if n not in values]:
            files["note"] = f"Send your request again with: {', '.join(missing)}. The folder stays attached."
            return
        try:
            found = run_files.folder_files(folder)
            if len(found) > run_list.MAX_ROWS:
                files["note"] = f"That folder has {len(found)} files. One go can do at most {run_list.MAX_ROWS}: split it into smaller folders."
                return
            rows = run_files.folder_rows(found, uploads[0], values)
            inner = any(p.is_dir() for p in folder.iterdir())
            before = run_list.tried(cr.home() / "lists", reply["workspace_id"], reply["skill"])
            left = [r for r in rows if frozenset(r.items()) not in before]
            sent = {(row.get(uploads[0]), row.get(run_files.VERSION_COLUMN)) for row in map(dict, before)}
            again = sum((r[uploads[0]], r[run_files.VERSION_COLUMN]) in sent for r in left)
            notes = ["Folders inside this folder are not used."] if inner else []
            if not rows:
                notes.insert(0, "That folder has no files in it.")
            elif not left:
                failed = sum(before[frozenset(r.items())] != "done" for r in rows)
                notes.insert(0, "Every file in this folder was already tried." + (f" {failed} did not finish." if failed else "")
                             + " To run one again, attach that file with the paperclip.")
            else:
                if len(left) < len(rows):
                    notes.insert(0, f"{len(rows) - len(left)} of these {len(rows)} files were already tried and are left out.")
                if again:
                    notes.insert(0, f"{again} of these files were run before with other details, and would run again.")
                files["list"], files["rows"] = run_files.folder_list(folder, left, cr.home() / run_files.FOLDER_LISTS), len(left)
                reply["missing"] = []
        except OSError:
            files["note"] = "Conxa could not read that folder. Check that you can open it, then attach it again."
            return
        if notes:
            files["note"] = " ".join(notes)

    def _chat_workflow(self, chat_id: Any, flows: list[dict[str, Any]]) -> int | None:
        from conxa_compile.conversation import thread_store as ts

        chat = next((c for c in ts.list_chats() if c.get("id") == chat_id), None) if chat_id else None
        return next((i for i, f in enumerate(flows) if chat and f["name"][:80] == chat.get("title")), None)

    def cmd_run_chat_note(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """A line Conxa itself wrote (a run's summary), kept in the chat on this computer. No model is involved."""
        from conxa_compile.conversation import thread_store as ts

        text = str(payload.get("text") or "").strip()
        thread = f"chat:{payload.get('chat_id')}"
        ts.parse_thread_id(thread)
        if text and any(c.get("id") == payload.get("chat_id") for c in ts.list_chats()):
            extra: dict[str, Any] = {"for": str(payload["for"])} if payload.get("for") else {}
            if isinstance(payload.get("outputs"), list) and payload["outputs"]:
                extra["outputs"] = payload["outputs"]   # what the run read, drawn as a table; stays on this computer
            if isinstance(payload.get("steps"), list) and payload["steps"]:
                extra["steps"] = payload["steps"]   # the run's step list, kept under its line
            if isinstance(payload.get("failed"), dict):
                extra["failed"] = payload["failed"]   # Run again and Report on the line; no password values (renderer)
            ts.append(thread, "assistant_message", text=text, **extra)
        return {}

    def cmd_run_chat_open(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Run, Schedule or Run from list pressed: the workflow's chat gets that input card, or (``kind`` "schedule" or
        "list") a guided conversation that asks one thing at a time. A schedule may start with no workflow. No model is
        asked."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.conversation import thread_store as ts

        kind = payload.get("kind") if payload.get("kind") in _GUIDES else "run"
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == payload.get("workspace_id") and f["skill"] == payload.get("skill")), None)
        if flow is None and not (kind == "schedule" and not payload.get("skill")):
            raise _CommandError("not_available", "This workflow is no longer shared with you.")
        title = flow["name"] if flow else "New schedule"
        # One chat per workflow: Run again adds a fresh request to it (the older one expires) instead of a new
        # chat with the same name every time.
        # "Run again" on a chat line stays in that chat, whatever it is titled, and keeps the values it used.
        chat = next((c for c in ts.list_chats() if c.get("id") == payload.get("chat_id")), None) or next(
            (c for c in ts.list_chats() if c.get("mode") == "run" and c.get("title") == title[:80]), None)
        if chat is None:
            chat = ts.create_chat(title, "run")
        else:
            ts.touch_chat(chat["id"])
        if kind != "run":
            card = ts.append_card(f"chat:{chat['id']}", _GUIDES[kind], "open", workflow=_guide_flow(flow),
                                  answers=_guide_answers(payload.get("answers"), flow))
            return {"chat_id": chat["id"], "item_id": card["id"]}
        given = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
        values = {i["name"]: str(given[i["name"]]) for i in flow["inputs"] if given.get(i["name"]) and not i.get("sensitive")}
        item = ts.append(f"chat:{chat['id']}", "assistant_message", text="", reply={
            "tool": "run", "workspace_id": flow["workspace_id"], "skill": flow["skill"], "name": flow["name"],
            "inputs": values, "missing": [i["name"] for i in flow["inputs"] if not i.get("optional") and i["name"] not in values],
            "ask_first": flow.get("ask_first", True),
        })
        return {"chat_id": chat["id"], "item_id": item["id"]}   # the screen starts this request and no other (MD-46)

    def cmd_run_guide_save(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The person's answers so far in a guided conversation (schedule, list), kept in the chat on this computer. No model."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.conversation import thread_store as ts

        thread = f"chat:{_safe_id(payload.get('chat_id'), 'chat_id')}"
        card = ts.get_card(thread, str(payload.get("card_id") or ""))
        if card is None or card.get("card_type") not in _GUIDES.values():
            raise _CommandError("card_not_found", "That conversation is no longer here.")
        state = payload.get("state")
        if state not in ("open", "running", "done", "closed"):
            raise _CommandError("invalid_input", "That answer could not be saved.")
        named = payload["workflow"] if isinstance(payload.get("workflow"), dict) else card.get("workflow") or {}
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == named.get("workspace_id") and f["skill"] == named.get("skill")), None)
        item = ts.revise_card(thread, card["card_id"], state=state, workflow=_guide_flow(flow) or card.get("workflow"),
                              answers=_guide_answers(payload.get("answers"), flow),
                              result=str(payload.get("result") or "")[:500])
        return {"item": item}

    def cmd_run_files_read(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Read up to three attached files for form values. Called only on the person's press or their switch."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_files
        from services.llm_proxy_client import CloudUnreachable, plain_ai_error

        files = _attached(payload.get("files"))
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == payload.get("workspace_id") and f["skill"] == payload.get("skill")), None)
        if flow is None:
            raise _CommandError("not_available", "This workflow is no longer shared with you.")
        if not 0 < len(files) <= run_files.MAX_READ:
            raise _CommandError("file_problem", "Attach one to three files to have them read.")
        fields = run_files.fields_to_read(flow)
        try:
            cfg = self._computer_cfg("running")
            if cfg.get("chat_local") and cfg.get("chat_fallback") == "none":
                raise _CommandError("ai_unavailable", "Your company keeps chat on this computer, so files are not read. Fill the fields yourself.")
            asked = [run_files.payload(path, fields) for path in files]   # every file opens before any is sent
            replies = [self._ask_running_ai(one, "run_files_read") for one in asked]
        except run_files.FileUnreadable as exc:
            raise _CommandError("file_problem", str(exc)) from exc
        except CloudUnreachable as exc:
            raise _CommandError("ai_unavailable", plain_ai_error(exc)) from exc
        except RuntimeError as exc:
            raise _CommandError("ai_unavailable", "The AI could not be used just now. Fill the fields yourself.") from exc
        return {"values": run_files.merge(replies, fields)}

    def _save_run_turn(self, chat_id: Any, message: str) -> Callable[..., str | None]:
        """Keep a Chat-tab turn on this computer (never synced): the person's words now, and Conxa's answer through the
        function returned. The chat is named after its first message. History is for the person: the model reads
        only the newest message."""
        from conxa_compile.conversation import thread_store as ts
        from conxa_compile.running import computer_runtime as cr

        def unsaved(reply: dict[str, Any] | None = None, text: str = "") -> None:
            return None

        if not chat_id:
            return unsaved
        try:
            thread = f"chat:{chat_id}"
            ts.parse_thread_id(thread)
            chat = next((c for c in ts.list_chats() if c.get("id") == chat_id), None)
            if chat is None:
                return unsaved
            ts.append(thread, "user_message", text=message)
            title = None
            if chat.get("title") == "New chat":
                title = _hide_passwords(message, [f["name"] for f in cr.installed_workflows(cr.home() / ".conxa")])
            ts.touch_chat(chat_id, title=title and ts.title_from(title))
        except (ValueError, OSError):
            return unsaved  # history is a convenience; the reply still goes back

        def answered(reply: dict[str, Any] | None = None, text: str = "") -> str | None:
            item_id = None
            try:
                item = ts.append(thread, "assistant_message", text=text, **({"reply": reply} if reply is not None else {}))
                item_id = item["id"]
                # The title says nothing once its words are hidden: the workflow is known by now, so name that. Never the bare
                # name, which marks the chat opened for that workflow (``_chat_workflow``).
                name = (reply or {}).get("name")
                empty = title and "•••" in title and set(re.findall(r"\w+", title.lower())) <= _PLAIN
                ts.touch_chat(chat_id, title=ts.title_from(f"{name} •••") if name and empty else None)
            except (ValueError, OSError):
                pass
            return item_id

        return answered
