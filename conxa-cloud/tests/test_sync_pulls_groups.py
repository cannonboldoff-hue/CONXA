"""Company groups reach a computer even when draft sync is switched off (the production default)."""

import pytest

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
