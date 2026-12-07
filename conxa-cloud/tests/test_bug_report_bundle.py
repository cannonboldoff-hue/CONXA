import base64
import io
import zipfile

from pydantic import BaseModel

from conxa_core.config import settings


class _Wf(BaseModel):
    id: str = "w1"
    name: str = "N"
    session_id: str = "s1"
    skill_id: str = ""


def test_bundle_skips_secrets_and_leaves_out_what_does_not_fit(tmp_path, monkeypatch):
    from handlers import cloud_sync

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    (tmp_path / "workflows/w1").mkdir(parents=True)
    (tmp_path / "workflows/w1/thread.jsonl").write_text("chat")
    (tmp_path / "sessions/s1/auth").mkdir(parents=True)
    (tmp_path / "sessions/s1/events.jsonl").write_text("e")
    (tmp_path / "sessions/s1/auth/auth.json").write_text("SECRET")
    (tmp_path / "sessions/s1/rec.webm").write_bytes(b"x" * 500_000)

    bundle, note = cloud_sync._workflow_bundle(_Wf(), 300_000)
    names = zipfile.ZipFile(io.BytesIO(base64.b64decode(bundle["content_base64"]))).namelist()
    assert "workflow/thread.jsonl" in names and "recording/events.jsonl" in names and "workflow.json" in names
    assert not any("auth" in n for n in names) and "recording/rec.webm" not in names
    assert "rec.webm" in note
