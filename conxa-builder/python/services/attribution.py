"""Labels on cloud calls so usage can be shown by workflow, group and compile.

Reporting only: the cloud decides who may call and what is charged from the signed-in token,
never from these.
"""

from __future__ import annotations

from typing import Any

# Studio's per-machine "Default" group has a different id on every computer; the cloud has one.
CLOUD_DEFAULT_GROUP_ID = "_default"


def cloud_group_id(group_id: str) -> str:
    """The id Conxa Cloud knows a local group by."""
    from conxa_core.storage.group_store import DEFAULT_GROUP_NAME, get_group

    group = get_group(group_id) if group_id else None
    if group is None:
        return group_id or CLOUD_DEFAULT_GROUP_ID
    return CLOUD_DEFAULT_GROUP_ID if group.name == DEFAULT_GROUP_NAME else group.id


def headers_for(workflow_id: str = "", compile_id: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    if workflow_id:
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        out["X-Conxa-Workflow"] = workflow_id
        if workflow is not None:
            out["X-Conxa-Group"] = cloud_group_id(workflow.group_id)
    if compile_id:
        out["X-Conxa-Compile"] = compile_id
    return out


def workflow_id_of(workflow: Any) -> str:
    """``workflow`` is a record, an id, or nothing."""
    return str(getattr(workflow, "id", workflow) or "")
