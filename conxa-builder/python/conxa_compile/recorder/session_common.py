"""Constants and small page helpers the recording session and its parts share."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from conxa_core.models.events import RecordedEvent


# Both is_connected() and context.pages have been observed to read "gone" for
# several real seconds — not just one flaky tick — while the browser is still
# open and busy loading a heavy same-page iframe (e.g. HubSpot's "Create new"
# object-builder embed). Ending the recording on the first bad reading silently
# truncates it mid-session. Require the bad reading to persist across this many
# consecutive checks before treating it as a real close/crash — a genuine close
# is unaffected, it just confirms a few seconds later. Measured against real
# HubSpot recordings, the 8s (40-tick) window was consistently exhausted by
# that specific panel's load time, so this is now 20s.
#
# The connectivity check itself is throttled to ~once/second (not every 0.2s
# loop tick — see _last_connectivity_check_at in the pump loop) because
# is_connected()/context.pages are themselves CDP round-trips, and running
# them 5x/second was a source of visible browser window flicker during
# recording, the same class of bug already fixed for storage-state autosaving
# (see _autosave_storage_state_sync). Each streak increment now represents
# ~1s of real time, so this constant is counted in checks-at-~1Hz, not raw
# 0.2s loop ticks — kept at ~20s grace by dividing the old tick-based value
# by 5.
_NO_PAGES_GRACE_TICKS = 20  # ~20s at the check's ~1s cadence
# An unanswered native alert/confirm/prompt blocks the page's renderer thread for as long as
# it's pending — a forgotten Studio modal must not be able to wedge a recording forever.
# ponytail: fixed timeout, not configurable — raise it if a real workflow needs longer.
_JS_DIALOG_TIMEOUT_S = 120.0
# Embedded recording: how long a download keeps the dispatcher turning before it is recorded, so
# the click that started it (held by bridge.js for up to click_settle_max_ms) lands first.
_DOWNLOAD_CLICK_GRACE_S = 0.75
# Saves the file a tab is showing (PG-02), as if its link had been a download. Runs in the page. The runtime repeats it at
# the same step: the same function is page_scripts/frames.js::saveOpenFile (test_opened_file_is_saved.py compares the two).
_SAVE_OPEN_FILE_JS = r"""async function saveOpenFile({ url, get, headers, body }) {
  if (location.href.startsWith("about:") || document.readyState !== "complete") return "blank";
  if (url && location.href.split("#")[0] !== url.split("#")[0]) return "blank";
  const type = String(document.contentType || "");
  const nav = performance.getEntriesByType("navigation")[0];
  if (/html|^(video|audio)\//i.test(type) || (nav && nav.responseStatus >= 400)) return "page";
  let bytes = null;
  if (body) {
    bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    if (!/^image\/(?!svg)/i.test(type)) { // text reaches us decoded: put it back in the page's own encoding
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      if (text.includes("\uFFFD")) return "unreadable";
      if (!/^utf-?8$/i.test(document.characterSet)) {
        const decoder = new TextDecoder(document.characterSet);
        const byteOf = new Map(Array.from({ length: 256 }, (_, b) => [decoder.decode(Uint8Array.of(b)), b]));
        for (let i = 0; i < text.length; i++) if (!byteOf.has(text[i])) return "unreadable";
        bytes = Uint8Array.from({ length: text.length }, (_, i) => byteOf.get(text[i]));
      }
      const size = headers["content-encoding"] ? 0 : Number(headers["content-length"]);
      if (size === bytes.length + 3) bytes = new Blob([Uint8Array.of(0xef, 0xbb, 0xbf), bytes]); // the mark decoding drops
      else if (size && size !== bytes.length) return "unreadable";
    }
  } else if (location.protocol === "blob:") {
    bytes = await fetch(location.href).then((r) => r.blob()).catch(() => null);
  } else if (get) {
    // The copy is locked while a viewer is still reading the file: then not now, rather than wait without end.
    const kept = await fetch(location.href, { cache: "only-if-cached", mode: "same-origin", signal: AbortSignal.timeout(2000) }).catch(() => null);
    const same = kept && (headers.date || headers.etag)
      && ["date", "etag", "last-modified", "content-length"].every((h) => (kept.headers.get(h) || "") === (headers[h] || ""));
    if (same) bytes = await kept.blob().catch(() => null);
  }
  const file = new Blob(bytes ? [bytes] : []);
  if (!file.size) return /pdf/i.test(type) ? "reading" : "unreadable"; // a PDF viewer gives no answer to read, only the kept copy
  if (/^\s*<(!doctype html|html)/i.test(await file.slice(0, 200).text())) return "page";
  const named = /filename\*?=(?:utf-8'')?"?([^";]+)/i.exec((headers || {})["content-disposition"] || "");
  let name = (named ? named[1] : location.pathname.split("/").pop()) || "file";
  try { name = decodeURIComponent(name); } catch (_) { /* not encoded: as it is */ }
  const kind = type.split(/[/+;]/)[1];
  const made = /\.(aspx?|ashx|php|jsp|do|cgi)$/i; // the page that made the file, not the file's own ending
  if (made.test(name) || !/\.[a-z0-9]{1,5}$/i.test(name)) name = `${name.replace(made, "")}.${kind === "plain" ? "txt" : kind}`;
  const link = document.createElementNS("http://www.w3.org/1999/xhtml", "a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  return "saving";
}"""
_JOURNEY_HOSTS_MAX = 20  # hosts a sign-in window passes through; a loop must not grow the saved definition


def url_matches_pattern(url: str, pattern: str, *, exclude_prefix: str = "") -> bool:
    """True if `url` reaches the success page described by `pattern`.

    `pattern` may use a literal `{}` as a wildcard for "anything after this
    point" (e.g. "vercel.com/{}" matches any path under vercel.com/); a
    pattern with no `{}` is matched as an exact prefix. `exclude_prefix`, when
    given, rules out URLs that are just a variant of the starting page (e.g. a
    login page that appends ?returnUrl=... before auth completes).
    """
    if not pattern or not url:
        return False
    if exclude_prefix and url.startswith(exclude_prefix):
        return False
    prefix = pattern.split("{}", 1)[0]
    return bool(prefix) and url.startswith(prefix)


def _quiet_target_closed_exception_handler(loop: Any, context: dict[str, Any]) -> None:
    """asyncio exception handler for the sync-Playwright driver's own event loop.

    Swallows only TargetClosedError (matched by name, not isinstance — this loop's
    exceptions come from playwright._impl internals we don't want a hard import on)
    so a real bug still surfaces via the loop's default handler.
    """
    exc = context.get("exception")
    if exc is not None and type(exc).__name__ == "TargetClosedError":
        return
    loop.default_exception_handler(context)


def extract_visited_hosts(events: list[dict[str, Any]]) -> list[str]:
    """Every hostname a recording actually navigated to — main frame
    (ev.page.url) and any tab opened during the recording (ev.tab.url).

    Shared by the compiler (SkillMeta.visited_hosts, which feeds the manifest's
    unclaimed_hosts via group_store.unclaimed_hosts) and the recording save
    path (handlers/session.py persists it onto Workflow.visited_hosts so
    platform tags show before the first compile). Kept here so both callers
    derive identical hosts from identical events.
    """
    from urllib.parse import urlparse

    hosts: set[str] = set()
    for ev in events:
        for url in ((ev.get("page") or {}).get("url"), (ev.get("tab") or {}).get("url")):
            if not url:
                continue
            try:
                host = (urlparse(url).hostname or "").lower()
            except ValueError:
                host = ""
            if host:
                hosts.add(host)
    return sorted(hosts)


def _add_journey_host(hosts: list[str], host: str) -> None:
    """Each host once, in first-visit order, at most _JOURNEY_HOSTS_MAX: a redirect loop between two sign-in hosts
    once filled a saved definition with ~140 entries. The first (sign-in) host is always kept."""
    if host and host not in hosts:
        hosts.append(host)
        if len(hosts) > _JOURNEY_HOSTS_MAX:
            del hosts[1]


def _event_time(event: RecordedEvent) -> datetime:
    try:
        return datetime.fromisoformat(str(event.action.timestamp).replace("Z", "+00:00"))
    except ValueError:
        return datetime.min.replace(tzinfo=timezone.utc)
