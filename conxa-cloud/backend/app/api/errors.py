"""One error response shape for every route, with a human-readable message and a
request id every failure can be traced to a log line by.

Additive, not a replacement: ``detail`` keeps carrying exactly what each
``raise HTTPException(..., detail=...)`` call site already sent — both a bare
string code and the one dict-valued ``llm_all_providers_failed`` body (see
llm_proxy_routes.py) — because it is a real wire contract two shipped clients
parse directly: the frontend's ``apiBase.ts`` and Build Studio's
``services/llm_proxy_client.py`` (LLMProxyClient._post reads
``error_body.get("detail")`` and does string/dict inspection on it). Neither
gets touched by this change. ``message`` and ``request_id`` are new, additive
fields a client may use instead.
"""

from __future__ import annotations

import logging

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

logger = logging.getLogger(__name__)

# Machine code -> one human sentence. An unmapped code falls through to the
# code itself (snake_case, readable enough, never a crash) — the gap is then
# visible in the response instead of silently swallowed, so it's easy to spot
# and add here.
ERROR_MESSAGES: dict[str, str] = {
    "admin_role_required": "You need admin access in this workspace to do that.",
    "computer_limit": "Your company has used all its computers. Ask your admin.",
    "not_invited": "This email has not been given access to Conxa. Ask your admin to invite you.",
    "employee_email": "This email belongs to a person on a company's team. Use the Conxa app to sign in.",
    "email_is_admin": "That email belongs to an admin. Use a different email.",
    "email_exists": "That person is already on your list.",
    "group_not_found": "One of the groups does not exist any more.",
    "group_name_taken": "A group with this name already exists.",
    "group_name_required": "Please give the group a name.",
    "groups_admin_only": "Only your admin can add or rename groups, on the Conxa website.",
    "group_required": "Pick which group gets this workflow.",
    "cannot_change_admin": "The admin always has every group. Nothing to change here.",
    "profile_incomplete": "Please finish your company details first.",
    "fix_not_found": "That fix was not found.",
    "fix_cannot_be_undone": "This fix can no longer be undone from here.",
    "ai_fix_failure_step_out_of_range": "The fix points at a step that is not in this workflow.",
    "popup_answer_not_released": "This workflow has not been released yet, so there is nothing to add the answer to.",
    "popup_signature_required": "That popup could not be read.",
    "popup_choice_not_on_popup": "That button was not on the popup.",
    "popup_choice_cannot_be_repeated": "An answer that deletes, pays or sends is asked about every time.",
    "compile_credit_limit_exceeded": "You're out of builds for this billing period. They reset next period, or you can add more.",
    "human_edit_pool_exceeded": "You're out of AI credits for this billing period.",
    "ai_credits_exceeded": "You're out of AI credits for this billing period.",
    "account_revoked": "Your access was removed. Ask your workspace admin.",
    "builder_seat_required": "You can't build workflows here. Ask your admin.",
    "group_permission_denied": "You don't have permission for this group. Ask your workspace admin.",
    "group_deleted": "Your admin removed this group.",
    "sync_disabled": "Workspace sync isn't turned on yet.",
    "sync_local_only": "Your company keeps workflows on each computer, so there is nothing to sync.",
    "sync_conflict": "Someone else changed this first.",
    "sync_storage_not_configured": "Your company's storage isn't set up yet.",
    "invalid_storage_settings": "Check the storage address (https), bucket and keys.",
    "customer_storage_requires_enterprise": "Your own storage is part of the Enterprise plan.",
    "group_not_approved": "Approve the group before releasing a workflow in it.",
    "skill_slug_taken": "Another workflow already uses this name. Rename this one and send it again.",
    "organization_required": "Create an organization before inviting people.",
    "person_not_found": "That person is not on your People page yet.",
    "role_required": "Pick at least one role.",
    "cannot_revoke_self": "You can't remove your own access.",
    "cannot_revoke_admin": "A workspace admin can't be removed here.",
    "confirm_name_mismatch": "Type the group name exactly to confirm.",
    "impact_changed": "Something changed since you looked. Check the list again.",
    "group_protected": "The Default group can't be deleted.",
    "agent_access_denied": "This account doesn't have access to this company's workflows.",
    "sign_in_required": "Sign in to Conxa to get your workflows.",
    "company_ai_required": "Your company uses its own AI. Update Conxa so this computer can reach it.",
    "plan_required": "Your own AI comes with the Business and Enterprise plans.",
    "invalid_ai_config": "Enter a web address that starts with http:// or https:// and ends in /v1, and a model name.",
    "key_storage_not_configured": "The server can't store AI keys yet. Contact Conxa support.",
    "desktop_app_required": "Open this in the Conxa app.",
    "account_not_member": "Ask your admin to add you to the company first.",
    "invalid_sync_token": "This computer's sign-in isn't valid here. Sign in again.",
    "ai_user_limit_exceeded": "You've reached your personal AI limit for this month. Ask your admin.",
    "ai_channel_limit_exceeded": "The AI limit for this app is used up for this month. Ask your admin.",
    "trial_expired": "Your trial has ended. Upgrade to keep going.",
    "entitlements_unavailable": "We couldn't check your plan limits just now. Try again in a moment.",
    "invalid_usage_class": "That request wasn't recognized. Try again, or contact support if it keeps happening.",
    "invalid_slug": "That name isn't valid — use only letters, numbers, hyphens and underscores.",
    "invalid_file_path": "One of the uploaded file paths isn't valid.",
    "unknown_job_id": "We couldn't find that job. It may have already finished or been removed.",
    "unsupported_installer_version": "That installer generation isn't supported.",
    "pack_json_corrupted": "This workspace's skill pack data is corrupted and needs attention. Contact support.",
    "workspace_concurrency_limit": "Another request from this workspace is still running. Try again in a few seconds.",
    "llm_all_providers_failed": "Every AI provider we tried is unavailable right now. Try again shortly.",
    "llm_unavailable": "The AI service is unavailable right now. Try again shortly.",
    "cashfree_plan_create_failed": "We couldn't set up billing for that plan right now. Try again, or contact support.",
    "cashfree_addon_verify_failed": "We couldn't verify that payment right now. If you were charged, it will be credited automatically shortly — contact support if it isn't within a few minutes.",
    "quota_exceeded": "The monthly usage limit for this workspace has been reached.",
    "legal_version_mismatch": "Our terms have been updated since you last accepted them. Please review and accept the new version.",
    "policy_invalid": "That policy setting isn't valid.",
    "api_origin_not_configured": "The service isn't configured correctly. Contact support.",
    "backend_unavailable": "We couldn't reach the server. Check your connection and try again.",
    "clerk_auth_not_configured": "Sign-in isn't configured correctly. Contact support.",
    "pyjwt_dependency_missing": "Sign-in isn't configured correctly. Contact support.",
    "invalid_clerk_token": "Your session has expired. Please sign in again.",
    "invalid_authorized_party": "Your session isn't valid for this application. Please sign in again.",
    "missing_bearer_token": "You need to be signed in to do that.",
    "request_body_too_large": "That upload is too large.",
    "credits_unavailable": "We couldn't check your remaining credits just now.",
    "customer_email_required": "We need an email address on file to set up billing. Add one to your account and try again.",
    "webhook_billing_update_failed": "We received your payment but couldn't update your plan yet. This will retry automatically.",
    "webhook_cancel_failed": "We couldn't process your subscription cancellation yet. This will retry automatically.",
    "workspace_forbidden": "That belongs to a different workspace.",
    "subscription_forbidden": "That subscription belongs to a different workspace.",
    "subscription_not_active": "That subscription isn't active yet, so your plan wasn't changed.",
    "webhook_not_configured": "Payment notifications aren't set up on this server.",
    "invalid_signature": "That payment notification couldn't be verified.",
    "webhook_grant_failed": "We received your payment but couldn't grant your credits yet. This will retry automatically.",
}


def message_for(code: str) -> str:
    return ERROR_MESSAGES.get(code, code)


def _request_id(request: Request) -> str:
    rid = getattr(request.state, "request_id", None)
    return rid if isinstance(rid, str) and rid else "unknown"


def _human_message(detail: object) -> str:
    if isinstance(detail, str):
        return message_for(detail)
    if isinstance(detail, dict):
        # The one dict-detail shape in use (llm_all_providers_failed) carries its
        # own code under "message" — reuse it rather than stringifying the dict.
        inner = detail.get("message")
        if isinstance(inner, str):
            return message_for(inner)
    return "Something went wrong. Please try again."


async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    rid = _request_id(request)
    body = {
        "detail": exc.detail,
        "message": _human_message(exc.detail),
        "request_id": rid,
    }
    headers = dict(exc.headers) if exc.headers else {}
    headers["x-request-id"] = rid
    return JSONResponse(body, status_code=exc.status_code, headers=headers)


async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    rid = _request_id(request)
    logger.error(
        "unhandled_error path=%s method=%s request_id=%s",
        request.url.path,
        request.method,
        rid,
        exc_info=exc,
    )
    body = {
        "detail": "internal_error",
        "message": "Something went wrong on our side. Quote this reference if you contact support.",
        "request_id": rid,
    }
    return JSONResponse(body, status_code=500, headers={"x-request-id": rid})
