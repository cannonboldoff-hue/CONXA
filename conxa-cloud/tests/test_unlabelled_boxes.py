"""BUILD-104 (1): two boxes with no id, name or placeholder hash alike; their captions still tell them apart, so a form
with two such boxes is not read as the same step done twice. A real repeat (same captions) still is."""

from __future__ import annotations

from conxa_compile.compiler.loop_suggestion import repeat_signature


def _box(caption: str) -> dict:
    return {"action": {"action": "type"}, "target": {},
            "identity_bundle": {"stable_hash": "same-for-every-plain-box", "fingerprint": {"label_text": caption}}}


def test_two_captioned_plain_boxes_differ_and_a_repeat_still_matches():
    first, last = repeat_signature([_box("First Name"), _box("Last Name")])
    assert first != last
    assert repeat_signature([_box("First Name"), _box("Last Name")] * 2)[:2] == \
           repeat_signature([_box("First Name"), _box("Last Name")] * 2)[2:]


def test_compiled_step_objects_work_too():
    from conxa_core.models.skill_spec import ElementFingerprint, IdentityBundle, SkillStep

    steps = [SkillStep(action={"action": "type"}, intent="x",
                       identity_bundle=IdentityBundle(stable_hash="h", fingerprint=ElementFingerprint(label_text=c)))
             for c in ("First Name", "Last Name")]
    assert len(set(repeat_signature(steps))) == 2
