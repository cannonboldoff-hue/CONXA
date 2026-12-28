"""Every failed run gets a kind (docs/archive/design/Positioning-Local-First.md section 10). A code with no kind is
"unknown": the share of unknown failures is the work still to be turned into rules."""

from __future__ import annotations

_KINDS = {
    "element_moved": ("selector_missing", "entity_not_found", "loop_row_missing", "typed_box_changed",
                      "element_changed"),
    "popup": ("fork_decision_needed", "fork_choice_invalid", "fork_click_failed", "fork_dialog_still_open",
              "fork_resume_refused", "surface_loop"),
    "sign_in": ("auth_failure", "handover_timeout", "handover_revalidation_failed"),
    "wrong_tab": ("tab_not_found",),
    "slow_or_unreachable": ("timeout", "navigation_failed"),
    "layout": ("url_mismatch", "fault_page_size"),
    "unconfirmed": ("couldnt_confirm", "proof_failed", "sent_no_result", "verify_fail", "completion_failed",
                    "completion_timeout"),
    "stopped_safely": ("guard_inside_loop", "guard_resume_refused", "handover_resume_refused",
                       "recovery_resume_missing_override", "recovery_resume_refused",
                       "agent_span_before_irreversible"),
    "input": ("bad_input", "branch_no_match"),
    "ambiguous": ("pick_ambiguous",),
    "not_found": ("not_found", "frame_not_found"),
    "file_not_downloaded": ("file_not_downloaded",),
    "unanswered": ("question_unanswered",),
    "human_check": ("fault_human_check",),
    "stopped_by_person": ("cancelled", "fork_option_stop", "fork_stopped_by_user"),
}
_BY_CODE = {code: kind for kind, codes in _KINDS.items() for code in codes}


def kind_of(code: str) -> str:
    if code.startswith("agent_verdict_"):
        return "unconfirmed"
    return _BY_CODE.get(code) or ("website_fault" if code.startswith("fault_") else "unknown")
