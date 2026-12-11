from handlers.test_flow import _result_notice


def _step(action, **k):
    return {"action": action, **k}


def test_irreversible_step_without_a_read_after_it_gets_the_notice():
    steps = [_step("click"), _step("click", consequence="irreversible")]
    assert "does not read the result" in _result_notice(steps, ["Create"])


def test_a_read_after_the_irreversible_step_means_no_notice():
    steps = [_step("click", consequence="irreversible"), _step("extract")]
    assert _result_notice(steps, ["Create"]) == ""


def test_nothing_irreversible_means_no_notice():
    assert _result_notice([_step("click")], []) == ""
