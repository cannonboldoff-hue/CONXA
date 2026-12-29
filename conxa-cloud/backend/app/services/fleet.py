"""Fleet health for the admin's website: how the runs are going, and the short list of what needs the admin.

Everything here is counted from run records (codes and numbers) and from version rows. Sentences are the
website's; nothing a run read ever reaches this module's answers. Thresholds are the owner's (D4)."""

from __future__ import annotations

import statistics
import time
from typing import Any

from conxa_core.db import db_list, db_list_kv
from conxa_core.workspace import workspace_dir_slug

from app.api.skillpack_storage import (
    get_known_group, group_status, list_known_groups, list_known_skills, skillpack_versions_ns,
)
from app.services import access, agent_auth, failure_types, failure_words, fixes, release_channel, saas, tracking, tracking_analytics
from app.services.saas import Principal

TARGET_PCT, FLOOR_PCT, MIN_RUNS = 95, 85, 10          # owner decision D4
NEEDS_PERSON = {"popup", "sign_in", "unanswered", "human_check", "ambiguous", "stopped_by_person"}
FAILING_FAILS_24H = 3
RUN_WAITING_MAX_H = 12                                 # the scheduled wait cap (TRD §16.8)
_DAY_MS = 86_400_000
_SILENT_MS = 30 * 60_000   # a run waiting for a person can pass this; its real end replaces the word when it arrives
_SEVERITY = {"ai_fix_waiting": 1, "workflow_failing": 2, "run_waiting": 3, "release_waiting": 4,
             "sign_in_expired": 5, "success_below_target": 5}
_RANGES = ("7d", "30d", "90d")
_END_KINDS = {"run_finished", "run_done", "run_failed", "run_stopped", "run_resumed"}

# shortcut: per-process 30 s memo; move to a shared cache if several backend workers run.
_MEMO_S = 30
_memo: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _records(principal: Principal) -> list[dict[str, Any]]:
    hit = _memo.get(principal.workspace_id)
    if hit and time.time() - hit[0] < _MEMO_S:
        return hit[1]
    records = tracking._visible_run_records(principal)
    _memo[principal.workspace_id] = (time.time(), records)
    return records


def _range(value: str) -> dict[str, Any]:
    return tracking_analytics.range_spec(value if value in _RANGES else "7d")


def _now_ms() -> int:
    return int(time.time() * 1000)


def classify(record: dict[str, Any]) -> str | None:
    """worked | needed_person | failed; None while running or abandoned (not counted)."""
    summary = record.get("summary") or {}
    if summary.get("status") == "ok":
        # "Couldn't confirm" is not a success: the audit trail already calls it failed.
        return "failed" if summary.get("outcome") == "couldnt_confirm" else "worked"
    if summary.get("status") == "fail":
        return "needed_person" if failure_types.kind_of(str(summary.get("failure_code") or "")) in NEEDS_PERSON else "failed"
    return None


def counts(records: list[dict[str, Any]]) -> dict[str, int]:
    out = {"runs": 0, "worked": 0, "needed_person": 0, "failed": 0}
    for r in records:
        c = classify(r)
        if c:
            out["runs"] += 1
            out[c] += 1
    return out


def series(records: list[dict[str, Any]], range_value: str) -> list[dict[str, Any]]:
    spec = _range(range_value)
    end = _now_ms()
    start = end - spec["days"] * _DAY_MS
    rows = [{"t": start + i * spec["bucket_ms"], "runs": 0, "worked": 0, "needed_person": 0, "failed": 0} for i in range(spec["buckets"])]
    for r in records:
        c = classify(r)
        i = (tracking._record_time_ms(r) - start) // spec["bucket_ms"]
        if c and 0 <= i < len(rows):
            rows[i]["runs"] += 1
            rows[i][c] += 1
    return rows


def _success_pct(c: dict[str, int]) -> float:
    return 100.0 * c["worked"] / c["runs"] if c["runs"] else 100.0


def workflow_word(records: list[dict[str, Any]], now_ms: int) -> str:
    """failing | slipping | healthy, for one workflow's records inside the range."""
    done = sorted((r for r in records if classify(r)), key=tracking._record_time_ms)
    c = counts(done)
    recent_fails = sum(1 for r in done if classify(r) == "failed" and tracking._record_time_ms(r) >= now_ms - _DAY_MS)
    judged = c["runs"] >= MIN_RUNS
    if (recent_fails >= FAILING_FAILS_24H and done and classify(done[-1]) == "failed") or (judged and _success_pct(c) < FLOOR_PCT):
        return "failing"
    if judged and _success_pct(c) < TARGET_PCT:
        return "slipping"
    return "healthy"


def _by_skill(records: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for r in records:
        out.setdefault(str((r.get("summary") or {}).get("workflow_id") or ""), []).append(r)
    return out


def _in_range(records: list[dict[str, Any]], spec: dict[str, Any]) -> list[dict[str, Any]]:
    end = _now_ms()
    return tracking_analytics.window_records(records, end - spec["days"] * _DAY_MS, end + 1)


def _on_version(regs: list[dict[str, Any]], skill: str, version: str | None) -> int:
    return len({r.get("install_id") for r in regs
                if version and isinstance(r.get("skill_versions"), dict) and r["skill_versions"].get(skill) == version})


# ── computers ───────────────────────────────────────────────────────────────

_ONLINE_S, _STALE_S = 20 * 60, 30 * 86400


def computer_rows(workspace_id: str) -> list[dict[str, Any]]:
    tokens: dict[str, list[dict[str, Any]]] = {}
    for r in db_list("agent_tokens"):
        if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("install_id"):
            tokens.setdefault(r["install_id"], []).append(r)
    regs = {r.get("install_id"): r for r in db_list("runtime_registrations")
            if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("install_id")}
    now = time.time()
    out = []
    for install_id, rows in tokens.items():
        live = [r for r in rows if not r.get("revoked")]
        newest = max(live or rows, key=lambda r: float(r.get("created_at") or 0))
        reg = regs.get(install_id) or {}
        seen = max([float(r.get("last_seen") or 0) for r in rows] + [float(reg.get("last_seen") or 0)])
        app_version = newest.get("app_version") or reg.get("runtime_version") or ""
        person = access.get_person(workspace_id, str(newest.get("email") or ""))
        out.append({
            "computer_id": install_id,
            "name": newest.get("device_name") or reg.get("hostname") or "Computer",
            "person": {"email": newest.get("email") or "", "name": (person or {}).get("name") or ""},
            "app_version": app_version,
            "last_seen": int(seen * 1000),
            "online": now - seen <= _ONLINE_S,
            "status": "signed_out" if not live else ("stale" if now - seen > _STALE_S else "active"),
        })
    out.sort(key=lambda r: r["last_seen"], reverse=True)
    return out


# ── the attention list ──────────────────────────────────────────────────────


def _ref(slug: str, skill_slug: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    from app.api.skillpack_storage import skillpack_known_skills_ns
    from conxa_core.db import db_get

    known = db_get(skillpack_known_skills_ns(), f"{slug}:{skill_slug}")
    if not isinstance(known, dict):
        return {"skill_slug": skill_slug, "name": "A workflow"}, None
    gid = str(known.get("released_group_id") or known.get("group_id") or "")
    g = get_known_group(slug, gid)
    return ({"skill_slug": skill_slug, "name": known.get("workflow_name") or skill_slug},
            {"group_id": gid, "name": (g or {}).get("group_name", "")} if gid else None)


def _person(workspace_id: str, email: str = "", user_id: str = "", name: str = "") -> dict[str, str] | None:
    """Who did it. The people record wins; the name the sign-in carried is the fallback (BUG-08: "Someone approved")."""
    row = access.get_person(workspace_id, email) if email else (access.person_by_user(workspace_id, user_id) if user_id else None)
    if row is None:
        return {"email": email, "name": name} if (email or name) else None
    return {"email": row["email"], "name": row.get("name") or name}


def _version_rows(slug: str) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    out = []
    for known in list_known_skills(slug):
        if known.get("archived"):
            continue
        for _k, row in db_list_kv(skillpack_versions_ns(slug, known["skill_slug"])):
            if isinstance(row, dict) and row.get("status") == "ready":
                out.append((known, row))
    return out


def _waiting(principal: Principal, slug: str) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Fix and release items from version rows only (no run records), and their counts."""
    now = time.time()
    items: list[dict[str, Any]] = []
    n = {"fixes_waiting": 0, "releases_waiting": 0}
    for known, row in _version_rows(slug):
        skill, version = known["skill_slug"], str(row.get("version") or "")
        by = row.get("published_by") or {}
        is_fix = row.get("origin") == "ai_fix"
        n["fixes_waiting" if is_fix else "releases_waiting"] += 1
        if is_fix and float((row.get("ai_fix") or {}).get("snoozed_until") or 0) > now:
            continue
        wf, grp = _ref(slug, skill)
        item = {"id": f"{'ai_fix_waiting' if is_fix else 'release_waiting'}:{fixes.fix_id(skill, version) if is_fix else skill}",
                "kind": "ai_fix_waiting" if is_fix else "release_waiting",
                "severity": _SEVERITY["ai_fix_waiting" if is_fix else "release_waiting"],
                "workflow": wf, "group": grp, "person": _person(principal.workspace_id, str(by.get("email") or ""), str(by.get("user_id") or ""),
                                  str(by.get("name") or "")),
                "since": int(float(row.get("published_at") or now) * 1000), "version": version}
        if row.get("origin") == "popup_answer":
            item["origin"] = "popup_answer"   # nobody pressed Approve: it came from an answer given during a run (BUG-52)
        if is_fix:
            item["fix_id"] = fixes.fix_id(skill, version)
        elif grp:
            item["people"] = _group_people(principal.workspace_id, grp["group_id"])   # the release box says how many get it (UX-09)
        items.append(item)
    return items, n


def _run_waiting_items(principal: Principal, slug: str) -> list[dict[str, Any]]:
    now = time.time()
    months = {time.strftime("%Y-%m", time.gmtime(now)), time.strftime("%Y-%m", time.gmtime(now - 31 * 86400))}
    events = sorted((e for m in months for e in saas.audit_month(principal.workspace_id, m)), key=lambda e: float(e.get("created_at") or 0))
    open_: dict[str, dict[str, Any]] = {}
    for e in events:
        meta = e.get("metadata") or {}
        key = str(meta.get("schedule_id") or meta.get("run_id") or "")
        if not key:
            continue
        if e.get("action") == "run_waiting":
            open_[key] = e
        elif e.get("action") in _END_KINDS:
            open_.pop(key, None)
    out = []
    for key, e in open_.items():
        if now - float(e.get("created_at") or 0) > RUN_WAITING_MAX_H * 3600:
            continue
        meta = e.get("metadata") or {}
        wf, grp = _ref(slug, str(meta.get("skill") or ""))
        item = {"id": f"run_waiting:{key}", "kind": "run_waiting", "severity": _SEVERITY["run_waiting"], "workflow": wf, "group": grp,
                "person": _person(principal.workspace_id, user_id=str(e.get("user_id") or "")),
                "since": int(float(e["created_at"]) * 1000)}
        if meta.get("run_id"):
            item["run_id"] = str(meta["run_id"])
        out.append(item)
    return out


def _all_items(principal: Principal, range_value: str) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, Any]]:
    slug = workspace_dir_slug(principal.workspace_id)
    spec = _range(range_value)
    items, n = _waiting(principal, slug)
    waiting_fix_skills = {k["skill_slug"] for k, r in _version_rows(slug) if r.get("origin") == "ai_fix"}
    records = _records(principal)
    now = _now_ms()
    by_skill = _by_skill(records)
    in_range = _in_range(records, spec)
    for skill, recs in _by_skill(in_range).items():
        if skill and skill not in waiting_fix_skills and workflow_word(recs, now) == "failing":
            # The page says "did not finish N times this week": count the week it is looking at, not only the last day, and
            # every run that did not finish, also one that stopped for a person (UX-45: it read "failed 0 times").
            fails = sum(1 for r in recs if classify(r) not in (None, "worked"))
            wf, grp = _ref(slug, skill)
            items.append({"id": f"workflow_failing:{skill}", "kind": "workflow_failing", "severity": _SEVERITY["workflow_failing"],
                          "workflow": wf, "group": grp, "person": None,
                          "since": min((tracking._record_time_ms(r) for r in recs if classify(r) not in (None, "worked")), default=now), "count": fails})
    items += _run_waiting_items(principal, slug)
    for skill, recs in by_skill.items():
        done = sorted((r for r in recs if classify(r)), key=tracking._record_time_ms)
        if skill and done and classify(done[-1]) != "worked" \
                and failure_types.kind_of(str((done[-1]["summary"]).get("failure_code") or "")) == "sign_in":
            wf, grp = _ref(slug, skill)
            items.append({"id": f"sign_in_expired:{skill}", "kind": "sign_in_expired", "severity": _SEVERITY["sign_in_expired"],
                          "workflow": wf, "group": grp, "person": None, "since": tracking._record_time_ms(done[-1]), "app_name": None})
    c = counts(in_range)
    fleet_facts = {"counts": c, "judged": c["runs"] >= MIN_RUNS, "success": _success_pct(c), "spec": spec, "records": in_range}
    # Below the floor too: "Trouble" with "Nothing needs you" side by side told the admin nothing to do (BUG-08).
    if fleet_facts["judged"] and fleet_facts["success"] < TARGET_PCT and not items:
        items.append({"id": "success_below_target:fleet", "kind": "success_below_target", "severity": 5, "workflow": None, "group": None,
                      "person": None, "since": now, "count": int(fleet_facts["success"])})
    order = ["ai_fix_waiting", "workflow_failing", "run_waiting", "release_waiting", "sign_in_expired", "success_below_target"]
    items.sort(key=lambda i: (i["severity"], order.index(i["kind"]), i["since"]))
    return items, n, fleet_facts


def attention(principal: Principal, range_value: str, counts_only: bool = False) -> dict[str, Any]:
    if counts_only:
        _items, n = _waiting(principal, workspace_dir_slug(principal.workspace_id))
        return {"items": [], "counts": n}
    items, n, _facts = _all_items(principal, range_value)
    return {"items": items, "counts": n}


def fleet(principal: Principal, range_value: str) -> dict[str, Any]:
    items, _n, facts = _all_items(principal, range_value)
    spec, c = facts["spec"], facts["counts"]
    end = _now_ms()
    window = spec["days"] * _DAY_MS
    previous = counts(tracking_analytics.window_records(_records(principal), end - 2 * window, end - window))
    trouble = any(i["kind"] == "workflow_failing" for i in items) or (facts["judged"] and facts["success"] < FLOOR_PCT)
    rows = computer_rows(principal.workspace_id)
    return {
        "state": "trouble" if trouble else ("needs_you" if items else "all_good"),
        **c, "previous": previous, "series": series(facts["records"], range_value),
        "computers_online": sum(1 for r in rows if r["online"] and r["status"] == "active"),
        "computers_total": sum(1 for r in rows if r["status"] != "signed_out"), "judged": facts["judged"],
    }


# ── groups and workflows ────────────────────────────────────────────────────


def _group_people(workspace_id: str, group_id: str) -> int:
    return sum(1 for e, perms in access.get_group_access(workspace_id, group_id).items() if "run" in perms)


def workflow_rows(principal: Principal, group: str, range_value: str) -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    spec = _range(range_value)
    by_skill = _by_skill(_in_range(_records(principal), spec))
    waiting_release: dict[str, str] = {}
    fix_waiting: dict[str, str] = {}
    for known, row in _version_rows(slug):
        if row.get("origin") == "ai_fix":
            fix_waiting[known["skill_slug"]] = fixes.fix_id(known["skill_slug"], str(row.get("version")))
        else:
            waiting_release[known["skill_slug"]] = str(row.get("version"))
    now = _now_ms()
    rows = []
    regs = [r for r in db_list("runtime_registrations")
            if isinstance(r, dict) and r.get("workspace_id") == principal.workspace_id and not r.get("revoked")]
    for known in list_known_skills(slug):
        skill = known["skill_slug"]
        gid = str(known.get("released_group_id") or known.get("group_id") or "")
        if group and gid != group:
            continue
        recs = by_skill.get(skill, [])
        c = counts(recs)
        word = workflow_word(recs, now)
        if word == "healthy" and c["worked"] == 0 and c["failed"] >= 1:
            word = "failing"   # a row where nothing worked is never "Healthy", though too few runs to judge the fleet (BUG-08)
        elif word == "healthy" and c["failed"] >= 2 and _success_pct(c) < TARGET_PCT:
            # Too few runs to judge the fleet, but a row with two or more failures is not "Healthy" (T-BUG-11).
            word = "failing" if c["failed"] > c["worked"] else "slipping"
        elif word == "healthy" and c["runs"] == 0:
            word = "no_runs"   # nothing ran in this range: nothing to call healthy (BUG-08)
        rows.append({
            "skill_slug": skill, "name": known.get("workflow_name") or skill, "group_id": gid, "company": slug,
            "word": word, "runs": c["runs"], "worked": c["worked"], "needed_person": c["needed_person"],
            "failed": c["failed"], "last_run_at": max((tracking._record_time_ms(r) for r in recs), default=None),
            "waiting_release": waiting_release.get(skill), "fix_waiting": fix_waiting.get(skill),
            "current_version": release_channel.get_stable_version(slug, skill), "archived": bool(known.get("archived")),
            "computers": fixes.computers_in_group(principal.workspace_id, gid), "people": _group_people(principal.workspace_id, gid),
            # Only computers that reported this version count as having it (T-BUG-16).
            "computers_on_version": _on_version(regs, skill, release_channel.get_stable_version(slug, skill)),
        })
    rows.sort(key=lambda r: r["name"].lower())
    return {"rows": rows}


def group_summary(principal: Principal, range_value: str) -> dict[str, Any]:
    from app.api.approval_routes import close_group_requests

    close_group_requests(principal.workspace_id)
    slug = workspace_dir_slug(principal.workspace_id)
    items, _n, _facts = _all_items(principal, range_value)
    rows = {r["skill_slug"]: r for r in workflow_rows(principal, "", range_value)["rows"]}
    out = []
    for g in list_known_groups(slug):
        gid = str(g.get("group_id") or "")
        if not gid:
            continue
        mine = [r for r in rows.values() if r["group_id"] == gid and not r["archived"]]
        if gid == access.DEFAULT_GROUP_ID and not mine:
            continue  # the built-in group shows only once someone's workflow is in it
        needs = sum(1 for i in items if (i.get("group") or {}).get("group_id") == gid)
        word = "failing" if any(r["word"] == "failing" for r in mine) else ("needs_you" if needs else "healthy")
        out.append({"group_id": gid, "name": g.get("group_name", ""),
                    "status": "deleted" if group_status(g) == "deleted" else "active", "word": word,
                    "needs_you": needs, "workflows": len(mine), "people": _group_people(principal.workspace_id, gid)})
    out.sort(key=lambda g: g["name"].lower())
    return {"groups": out}


# ── one workflow ────────────────────────────────────────────────────────────


def honest_numbers(principal: Principal, skill_slug: str, current: list[dict[str, Any]]) -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    done = [r for r in current if classify(r)]
    kind = lambda r: failure_types.kind_of(str((r.get("summary") or {}).get("failure_code") or ""))  # noqa: E731
    base = [r for r in done if not (classify(r) != "worked" and kind(r) in ("element_moved", "layout", "not_found"))]
    unchanged = [r for r in base if classify(r) == "worked" and (r["summary"].get("recovered_steps") or 0) == 0]
    cards = [c for c in fixes.list_fixes(principal, status="history", workflow=skill_slug)["fixes"] if c["outcome"] in ("deployed", "rolled_back")]
    deployed = [c for c in cards if c["outcome"] == "deployed" and c["decided_at"]]
    gaps = []
    for c in cards:
        row = db_get_version(slug, skill_slug, c["version"])
        at = int(((row.get("ai_fix") or {}).get("failure") or {}).get("at") or 0)
        if c["decided_at"] and at and c["outcome"] == "deployed":
            gaps.append(c["decided_at"] - at)
    held = 0
    all_records = _records(principal)
    for c in deployed:
        row = db_get_version(slug, skill_slug, c["version"])
        held += fixes._first_run_worked(all_records, skill_slug, c["version"], float((row.get("ai_fix") or {}).get("deployed_at") or 0))
    by_kind: dict[str, dict[str, int]] = {}
    for r in done:
        if classify(r) != "worked":
            by_kind.setdefault(kind(r), {"rules": 0, "ai": 0, "person": 0})
            if classify(r) == "needed_person":
                by_kind[kind(r)]["person"] += 1
    for c in deployed:
        k = c["technical"]["failure_type"] or "unknown"
        by_kind.setdefault(k, {"rules": 0, "ai": 0, "person": 0})["ai"] += 1
    rules = 0
    for r in done:
        if classify(r) == "worked":
            for e in r.get("events") or []:
                # Every ordinary step reports a tier too; only a real recovery has a recovery type.
                rtype = tracking.event_recovery_type(e)
                if rtype and tracking.event_recovery_tier(e, rtype) == "Tier A":
                    rules += 1
    if rules:
        by_kind.setdefault("element_moved", {"rules": 0, "ai": 0, "person": 0})["rules"] = rules
    return {
        "worked_unchanged_rate": round(len(unchanged) / len(base), 4) if base else None,
        "wrong_actions": None,    # no signal yet: the page says "Not measured yet"
        "time_to_fix_ms": int(statistics.median(gaps)) if gaps else None,
        "fix_held_rate": round(held / len(deployed), 4) if deployed else None,
        "by_kind": [{"kind": k, **v} for k, v in sorted(by_kind.items())],
        "older_runs_unrecorded": any(classify(r) in ("failed", "needed_person") and not (r["summary"].get("failure_code")) for r in done),
    }


def db_get_version(slug: str, skill_slug: str, version: str) -> dict[str, Any]:
    from conxa_core.db import db_get

    row = db_get(skillpack_versions_ns(slug, skill_slug), version)
    return row if isinstance(row, dict) else {}


def workflow_runs(principal: Principal, skill_slug: str, *, range_value: str = "7d", result: str = "", person: str = "",
                  trigger: str = "", cursor: str = "") -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    ws = principal.workspace_id
    recs = sorted(_in_range(_by_skill(_records(principal)).get(skill_slug, []), _range(range_value)),
                  key=tracking._record_time_ms, reverse=True)
    regs = {r.get("install_id"): r for r in db_list("runtime_registrations") if isinstance(r, dict) and r.get("workspace_id") == ws}
    rows = []
    for r in recs:
        s = r["summary"]
        at = tracking._record_time_ms(r)
        # A run whose computer closed never says how it ended: after a while, stop calling it "Running".
        res = classify(r) or ("no_finish" if _now_ms() - at > _SILENT_MS else "running")
        who = None
        tok = agent_auth.find_install(ws, str(s.get("uid") or "")) if s.get("uid") else None
        if tok:
            who = _person(ws, str(tok.get("email") or ""))
        if ((result and res != result) or (trigger and s.get("trigger") != trigger)
                or (person and (who or {}).get("email") != person) or (cursor and at >= int(cursor))):
            continue
        idx = s.get("failed_step_id")
        rows.append({
            "run_id": s.get("run_id"), "at": at, "person": who,
            "computer": (regs.get(s.get("uid")) or {}).get("hostname") or (tok or {}).get("device_name") or None,
            "trigger": s.get("trigger"), "result": res,
            "stopped_at_step": {"index": int(idx), "name": failure_words.step_name(slug, skill_slug, str(s.get("workflow_ver") or ""), int(idx))}
            if res in ("failed", "needed_person") and isinstance(idx, int) else None,
            "failure_type": failure_types.kind_of(str(s.get("failure_code"))) if s.get("failure_code") else None,
        })
    page = rows[:50]
    return {"runs": page, "next_cursor": str(page[-1]["at"]) if len(rows) > 50 else None}
