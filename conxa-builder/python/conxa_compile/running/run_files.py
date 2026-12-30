"""Files attached in a run chat. Code decides what each one is for; the AI reads one only when asked.

A spreadsheet runs the workflow once per row (``run_list``). Up to three other files can be read for form
values. More than that are never opened: their paths go to the workflow's upload field.
"""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
from pathlib import Path
from typing import Any

MAX_READ = 3
MAX_FILES = 500
_MAX_TEXT = 8000
_LISTS = {".csv", ".tsv", ".xlsx"}
SPREADSHEETS = _LISTS | {".xls", ".xlsm", ".ods"}   # never uploaded without the person's press
FOLDER_LISTS = "folder_lists"   # where lists made from a folder are kept
VERSION_COLUMN = "File version"
_IMAGES = {".png", ".jpg", ".jpeg", ".webp"}
_TEXTS = {".txt", ".json", ".xml", ".md"}


class FileUnreadable(ValueError):
    pass


def plan(paths: list[str], flow: dict[str, Any], values: dict[str, str]) -> tuple[dict[str, Any], dict[str, str]]:
    """What to offer for these files, and the form values with the upload field filled in by code."""
    fields = flow.get("inputs") or []
    uploads = [n for n in flow.get("file_inputs") or [] if any(f["name"] == n for f in fields)]
    suffixes = [Path(p).suffix.lower() for p in paths]
    out: dict[str, Any] = {"paths": paths}
    if len(paths) == 1 and suffixes[0] in _LISTS and fields and not uploads:   # a workflow that takes a file gets this one
        out["list"] = paths[0]
        try:
            from conxa_compile.running import run_list

            out["rows"] = len(run_list.read_table(Path(paths[0]))[1])
        except Exception:  # noqa: BLE001 -- the count is only for the button; the list screen reports a bad file
            pass
    elif (len(paths) <= MAX_READ and all(s in _IMAGES | _TEXTS | {".pdf"} for s in suffixes)
          and any(_wanted(f, uploads, values) for f in fields)):
        out["read"] = True
    # With two upload fields there is no telling which file belongs where, so the person says.
    if len(uploads) == 1:
        out["upload"] = True
        values = {**values, uploads[0]: paths[0] if len(paths) == 1 else json.dumps(paths)}
    return out, values


def folder_files(folder: Path) -> list[Path]:
    """The files a person would see in the folder, by name; folders inside it are not opened."""
    return sorted((p for p in folder.iterdir() if p.is_file() and not p.name.startswith((".", "~$"))
                   and p.name.lower() not in ("desktop.ini", "thumbs.db")), key=lambda p: p.name.lower())


def version(path: Path) -> str:
    """The file's size and date: what tells a corrected file from the one already sent."""
    got = path.stat()
    return f"{got.st_size}-{got.st_mtime_ns}"


def folder_rows(found: list[Path], upload: str, values: dict[str, str]) -> list[dict[str, str]]:
    """One row for each file: its path, what the message said for the other fields, and the file's size and date, so
    a corrected file under the same name counts as a new one."""
    out = []
    for path in found:
        out.append({upload: str(path), **{k: str(v).strip() for k, v in values.items()},
                    VERSION_COLUMN: version(path)})
    return out


def folder_list(folder: Path, rows: list[dict[str, str]], into: Path) -> str:
    """The list made from a folder, for the list runner. Its name carries its content, so a list that is running or
    was run is never written over."""
    text = io.StringIO()
    writer = csv.DictWriter(text, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    data = text.getvalue().encode("utf-8-sig")
    into.mkdir(parents=True, exist_ok=True)
    out = into / f"{folder.name[:40] or 'folder'} {hashlib.sha256(data).hexdigest()[:12]}.csv"
    if not out.is_file():
        part = out.with_suffix(".part")
        part.write_bytes(data)
        part.replace(out)
    return str(out)


def _wanted(field: dict[str, Any], uploads: list[str], values: dict[str, str]) -> bool:
    return not field.get("sensitive") and field["name"] not in uploads and field["name"] not in values


def fields_to_read(flow: dict[str, Any]) -> list[dict[str, Any]]:
    return [f for f in flow.get("inputs") or [] if _wanted(f, flow.get("file_inputs") or [], {})]


def payload(path: str, fields: list[dict[str, Any]]) -> dict[str, Any]:
    """One file and the names of the fields to fill. Nothing else about the person or the workflow."""
    told: dict[str, Any] = {"fields": [{"name": f["name"], "label": f.get("label") or f["name"]} for f in fields]}
    file = Path(path)
    suffix = file.suffix.lower()
    extra: dict[str, str] = {}
    try:
        if suffix in _IMAGES:
            from PIL import Image

            with Image.open(file) as image:
                small = image.convert("RGB")
            small.thumbnail((1600, 1600))
            buffer = io.BytesIO()
            small.save(buffer, "JPEG", quality=85)
            extra = {"image_base64": base64.b64encode(buffer.getvalue()).decode(), "image_mime": "image/jpeg"}
        else:
            if suffix == ".pdf":
                from pypdf import PdfReader

                text = "\n".join(page.extract_text() or "" for page in PdfReader(file).pages[:10])
            elif suffix in _TEXTS:
                text = file.read_text(encoding="utf-8", errors="replace")
            else:
                raise FileUnreadable(f"{file.name} is not a kind of file Conxa can read.")
            if not text.strip():   # a scanned PDF has pictures of words and no words
                raise FileUnreadable(f"{file.name} has no text Conxa can read. Attach a picture of it instead.")
            told["file_text"] = text[:_MAX_TEXT]
    except FileUnreadable:
        raise
    except Exception as exc:  # noqa: BLE001 - a damaged, locked or missing file, whatever the library calls it
        raise FileUnreadable(f"{file.name} could not be opened.") from exc
    return {"user_text": json.dumps(told, ensure_ascii=False), **extra}


def merge(replies: list[Any], fields: list[dict[str, Any]]) -> dict[str, str]:
    """Only known fields. Two files that disagree about a value leave it empty for the person."""
    found: dict[str, set[str]] = {}
    for reply in replies:
        for field in fields:
            value = reply.get(field["name"]) if isinstance(reply, dict) else None
            if isinstance(value, (str, int, float)) and not isinstance(value, bool) and str(value).strip():
                found.setdefault(field["name"], set()).add(str(value).strip())
    return {name: values.pop() for name, values in found.items() if len(values) == 1}
