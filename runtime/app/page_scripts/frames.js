"use strict";
// In-page: frames, tabs and saving a file a tab shows.

// The file this tab is showing (a .txt report a link opened), saved as if the link had been a download (PG-02). The site
// is never asked again: a one-time link or a form would answer with something else. The bytes are the browser's own copy
// of the answer (`get`: a plain request made it, `headers`: what it said) or `body`, the same answer read by the caller.
// "saving" | "blank" (still loading) | "page" (a web page or an error, not a file) | "unreadable" (no exact copy here) |
// "reading" (a PDF with no kept copy, yet).
// The recorder runs the same function when it records the step (recorder/session_common.py::_SAVE_OPEN_FILE_JS).
async function saveOpenFile({ url, get, headers, body }) {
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
}

function tabName() {
  return window.name;
}

/** A frame element as the recorder describes it (recorder/session.py): what names it, and where it is. */
function frameAttrs(el) {
  const out = {};
  for (const name of ["id", "data-test-id", "data-selenium-test", "name", "title", "aria-label", "src"]) out[name] = el.getAttribute(name) || "";
  return out;
}
function frameRect(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left || 0, y: r.top || 0, w: r.width || 0, h: r.height || 0 };
}

module.exports = { frameAttrs, frameRect, saveOpenFile, tabName };
