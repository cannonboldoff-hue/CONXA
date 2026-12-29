"""Company groups reach a computer even when draft sync is switched off (the production default)."""

from types import SimpleNamespace

import pytest

from conxa_compile.packaging import release_state
from conxa_compile.sign_in import shared_google
from handlers import cloud_sync
from handlers.protocol import _CommandError
from services import event_outbox


@pytest.mark.parametrize("code", ["sync_disabled", "sync_local_only", "builder_seat_required"])
def test_groups_are_pulled_when_draft_sync_is_off(monkeypatch, code):
    pulled = []
    monkeypatch.setattr(shared_google, "pull_groups", lambda cloud: pulled.append(1) or 2)
    monkeypatch.setattr(shared_google, "pull_group_apps", lambda cloud: 0)
    monkeypatch.setattr(shared_google, "push_group_apps", lambda cloud: None)
    monkeypatch.setattr(event_outbox, "flush", lambda cloud: None)

    class Off:
        def run(self, progress):
            raise _CommandError(code, "off")

    class App(cloud_sync.CloudSyncMixin):
        _cloud_json = None

        def _studio_sync(self):
            return Off()

        def _resubmit_approved(self, rid):
            pass

    got = App().cmd_sync_now({}, "1")
    assert pulled == [1] and got["state"] == "done" and got["downloaded"] == 2


def test_a_sync_learns_what_the_admin_released_and_sent_back(monkeypatch, tmp_path):
    """The lookup swallows its errors, so only its effects show that it still runs."""
    monkeypatch.setattr(release_state, "settings", SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr("conxa_core.storage.workflow_store.list_workflows", lambda: [
        SimpleNamespace(id="wf1", slug="a", name="File GST"), SimpleNamespace(id="wf2", slug="b", name="Pay TDS")])
    release_state.write_ids(release_state._path(), set())   # an earlier sync has answered
    asked, told = [], []

    class App(cloud_sync.CloudSyncMixin):
        def _cloud_json(self, path):
            asked.append(path)
            return {"workflows": {"wf1": {"live_version": "1.0.1", "latest_version": "1.0.1"},
                                  "wf2": {"latest_version": "1.0.0", "latest_status": "rejected", "reason": "wrong period"}}}

        def _notify(self, kind, *_rest):
            told.append(kind)

    App()._pull_released()
    assert asked == ["/api/v1/me/submissions"]
    assert release_state.is_released("wf1") and not release_state.is_released("wf2")
    assert release_state.rejected_reason("wf2") == "wrong period"
    assert told == ["workflow_released", "workflow_rejected"]
