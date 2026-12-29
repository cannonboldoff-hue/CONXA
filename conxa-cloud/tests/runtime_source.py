"""The runtime's source as text, for tests that hold a rule equal to it. A module split into a folder is read whole."""

import textwrap
from pathlib import Path

APP = Path(__file__).resolve().parents[2] / "runtime" / "app"


def app_source(name: str) -> str:
    """``app/<name>.js`` followed by every file under ``app/<name>/``, sorted."""
    files = [APP / f"{name}.js", *sorted((APP / name).rglob("*.js"))]
    return "\n".join(f.read_text(encoding="utf-8") for f in files)


def js_function(src: str, name: str) -> str:
    """One function, from its ``function`` line to the closing brace at the same indent, dedented."""
    start = src.index(f"function {name}(")
    line_start = src.rfind("\n", 0, start) + 1
    body = src[line_start:]
    indent = start - line_start
    end = body.index("\n" + " " * indent + "}\n") + indent + 2
    return textwrap.dedent(body[:end])
