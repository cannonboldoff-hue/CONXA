"""BUILD-116 (1): a form box known only by a caption the page ties to it is a start-page landmark, in its own key."""

from __future__ import annotations

from conxa_compile.compiler.build_identity import _build_structural_fingerprint
from conxa_core.models.skill_spec import ElementFingerprint, IdentityBundle, SkillStep


def _box(seq: int, caption: str, tag: str = "input", **fp) -> SkillStep:
    return SkillStep(action={"action": "type"}, intent="x", source_event=seq,
                     identity_bundle=IdentityBundle(fingerprint=ElementFingerprint(tag=tag, label_text=caption, **fp)))


def _events(*nearby: bool) -> list[dict]:
    return [{"extras": {"sequence": n}, "target": {"label_nearby": v}} for n, v in enumerate(nearby, 1)]


def test_a_tied_caption_is_a_landmark_and_a_guessed_one_is_not():
    got = _build_structural_fingerprint([_box(1, "First Name"), _box(2, "Number")], _events(False, True))
    assert got == {"landmarks": [], "landmark_count": 0, "label_landmarks": [{"label_text": "First Name", "tag": "input"}]}


def test_named_landmarks_are_unchanged_and_come_first():
    named = _box(1, "Email", aria_label="Email")
    got = _build_structural_fingerprint([named, _box(2, "First Name"), _box(3, "Last Name"), _box(4, "City")],
                                        _events(False, False, False, False))
    assert got["landmark_count"] == 1 and [c["label_text"] for c in got["label_landmarks"]] == ["First Name", "Last Name"]


def test_without_a_caption_nothing_changes():
    assert _build_structural_fingerprint([_box(1, "")], _events(False)) == {"landmarks": [], "landmark_count": 0}
    assert _build_structural_fingerprint([_box(1, "First Name")]) == {"landmarks": [], "landmark_count": 0}
