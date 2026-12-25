"use strict";
/**
 * tool_defs.js — static MCP core-tool definitions, extracted verbatim from
 * server.js. Pure data: no imports, no state. Skill-specific tools (one per
 * installed skill) are generated at runtime in server.js from the loaded
 * skill index and appended after these.
 */

// MCP server-level `instructions` (read once by every host at connect). Owns the
// dataset → per-record contract: the agent reads the user's file and maps it; the
// runtime only ever receives one record's resolved input values per call.
const SERVER_INSTRUCTIONS = [
  "When the user mentions Conxa, or a Conxa skill fits the task, do the task ONLY through these Conxa tools. Never use any other browser or computer control for it: not Claude in Chrome, not a built-in browser, not ChatGPT's browser or agent mode, not Playwright or Puppeteer tools, not computer use. This holds after a Conxa run fails too: never redo the task another way. Instead fix it with Conxa (authenticate when sign-in is needed, step_overrides when a step needs help) or tell the user what failed and ask how to go on.",
  "If a run reports that a sign-in expired, or a page shows a sign-in screen or is blank, call authenticate for that skill so the user sees the sign-in screen, then run the skill again.",
  "Each Conxa skill runs ONE record per call, using the inputs get_skill_inputs declares.",
  "When the user gives a dataset (Excel, CSV, a table, a document) and asks to act on every record in it:",
  "1. Read the file yourself. Never pass the file, its path, or its contents to Conxa as an input. (A skill's own declared file_path input belongs to an upload step and means \"the file to upload\"; it is the only file input.)",
  "2. Call get_skill_inputs and map the dataset's columns to those declared input names by meaning, not by exact header text.",
  "3. Before running, show the user the column → input mapping, the record count, and any rows missing a required value, and get a go-ahead.",
  "4. If sign-in may be needed, call authenticate once first.",
  "5. Call execute_skill once per record, one at a time, passing only that record's values.",
  "6. If one record fails, note why and continue with the rest — unless the failure would hit every record (sign-in, site down), then stop.",
  "7. Finish with a per-record summary: succeeded, or failed with the reason.",
].join("\n");

const CORE_TOOL_DEFS = [
  {
    name: "list_skills",
    description: "Conxa automation: list all installed workflow skills. ALWAYS call this first when the user mentions Conxa or wants to automate any task on a web app (Render, GitHub, Jira, Stripe, etc.). Returns available workspaces and skill slugs so you can match the user's intent to the right skill.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Filter to a specific workspace (optional)" },
      },
      required: [],
    },
  },
  {
    name: "execute_skill",
    description: "Conxa automation: execute a recorded browser workflow skill. Call list_skills first to get the skill slug, then get_skill_inputs to see required fields, then call this. Default watch: true (visible browser). Pass watch: false only if user explicitly asks for background execution. If an application needs the user to sign in, this returns immediately with \"Authentication required — please sign in to <apps>\" and a run_id: sign-in tabs open in the browser, and the workflow starts BY ITSELF once the user finishes — do not call execute_skill again. Poll get_execution_status with that run_id until state is completed or failed. Runs ONE record per call: for a spreadsheet or list, read it yourself, map its columns to the declared inputs, and call once per record — never pass the file to Conxa. If a run fails, never finish the task with another browser tool (Claude in Chrome, ChatGPT's browser, Playwright, computer use): recover through Conxa or tell the user.",
    inputSchema: {
      type: "object",
      properties: {
        skill:       { type: "string",  description: "Skill slug from list_skills" },
        workspace_id:     { type: "string",  description: "Workspace ID (required if skill slug is not unique)" },
        inputs:      { type: "object",  description: "Input values for ONE record. Call get_skill_inputs first to see the schema; for a dataset, call execute_skill once per record." },
        resume_from: { type: "integer", description: "0-based step index to resume from after a failure (the value reported in the failure response)." },
        step_overrides: {
          type: "object",
          description: "Tier 3/4 self-healing: map of \"<step index>\" → { \"candidate_index\": <n>, \"confidence\": <0-1>, \"why\": \"<one line>\" } (preferred — pick the index of the element you identified from the runtime's ranked Tier 3/4 element list) or { \"selector\": \"<Playwright selector>\" }. The runtime only checks that a pick is a single element with no look-alike, not that it is the right one, and then acts on it: pick only what you can see is the same control. Selector preference, when explicit: [data-testid=\"…\"], then #id, then internal:role=<role>[name=\"…\"], then text=\"…\". Example: { \"7\": { \"candidate_index\": 0, \"confidence\": 0.9, \"why\": \"old button renamed; ranked entry matches intent\" } }. May ALSO carry a \"dismiss\" entry when the failure response flagged an unrecognized overlay (rows tagged [overlay] in the ranked list): { \"candidate_index\": <n> } or { \"selector\": \"…\" } or { \"escape\": true }, composable with a target override in the same entry (clear the overlay, then retarget). The runtime only ever clicks a close/cancel/skip/dismiss-style control — nominating an accept/confirm/agree/submit/delete/pay/subscribe control is refused. Example: { \"7\": { \"dismiss\": { \"candidate_index\": 2 } } }.",
        },
        review_results: {
          type: "object",
          description: "Popup decisions: map of \"<step index>\" → { \"choice\": \"<id from the popup request's list>\" }. Used together with resume_from to continue past a popup-decision pause. Example: { \"5\": { \"choice\": \"keep_both\" } }.",
        },
        span_actions: {
          type: "object",
          description: "Agent spans: map of \"<step index>\" → your next action for that step's goal. ONE action per call, then call again until the span ends. Actions: { \"kind\": \"click\", \"candidate_index\": n } | { \"kind\": \"fill\", \"candidate_index\": n, \"value\": \"text\" } | { \"kind\": \"select\", \"candidate_index\": n, \"value\": \"option\" } | { \"kind\": \"scroll\", \"value\": \"up\" | \"down\" } | { \"kind\": \"send_keys\", \"value\": \"Enter\" } | { \"kind\": \"navigate\", \"url\": \"https://...\" } | { \"kind\": \"go_back\" } | { \"kind\": \"open_tab\", \"url\": \"https://...\" } | { \"kind\": \"switch_tab\", \"tab\": n } | { \"kind\": \"close_tab\", \"tab\": n } | { \"kind\": \"wait\", \"value\": seconds } | { \"kind\": \"read_text\" } | { \"kind\": \"done\", \"answer\": {...} } (answer only when the request asks for one) | { \"status\": \"give_up\", \"why\": \"<one line>\" }. candidate_index is a number from the request's element list; you never give a selector. A button that sends, pays, deletes or publishes is refused until you have asked the person in the chat and they said yes; then repeat the same action with \"user_confirmed\": true. Used together with resume_from. Example: { \"5\": { \"kind\": \"fill\", \"candidate_index\": 3, \"value\": \"INV-1042\" } }.",
        },
        watch:       { type: "boolean", description: "true = open a visible browser so the user can watch; false = run headlessly in the background." },
        wait_for_auth: { type: "boolean", description: "Default true: when sign-in is missing, return at once and let the run start by itself after the user signs in. false = never wait — fail immediately with the sign-in message instead, so nothing starts later behind the caller's back (used by Build Studio's Run Test)." },
        dry_run:     { type: "boolean", description: "PROD-3-DRYRUN: run every step except the final committing (irreversible) action — that step is resolved (proving its target still exists) but never clicked/submitted. Use to preview a skill with a destructive final step before actually committing it. Read-only/reversible steps still run normally." },
        _trigger:    { type: "string",  description: "Internal: set to \"scheduled\" only by the PROD-5 scheduler daemon. Do not set manually." },
        _bucket:     { type: "string",  enum: ["chat", "builder"], description: "Internal, Build Studio only — do not set. Which saved sign-ins the run uses: \"builder\" for a Run Test, default \"chat\" for every other run." },
        _handoff_park: { type: "boolean", description: "Internal, Build Studio only — do not set. Release the page parked by _stop_before_step to the recorder without closing it." },
        _stop_before_step: { type: "integer", minimum: 0, description: "Internal, Build Studio only — do not set. Park on the live page just before this 0-based step instead of running it." },
        _pause_before_irreversible: { type: "boolean", description: "Internal, Build Studio tests only — do not set. Pause (parked on the live page) before the first step that can't be undone instead of running it." },
        _guard_release: { type: "boolean", description: "Internal, Build Studio tests only — do not set. With resume_from set to the paused step, run it and every later step that can't be undone." },
        _steps_sha:  { type: "string", description: "Internal, Conxa app only — do not set. SHA-256 of the execution.json the app judged; the run is refused when the installed one differs." },
        _guard_skip: { type: "array", items: { type: "string" }, description: "Internal, Build Studio tests only — do not set. source_step_key of steps the person said to run without asking; the test guard does not pause before them." },
      },
      required: ["skill"],
    },
  },
  {
    name: "execute_sequence",
    description: "Conxa automation: execute an ordered list of workflow skills in one shared browser session. Use when the user wants to run multiple skills back-to-back. Default watch: true (visible browser).",
    inputSchema: {
      type: "object",
      properties: {
        skills: {
          type: "array",
          items: {
            type: "object",
            properties: {
              skill:   { type: "string" },
              workspace_id: { type: "string" },
              inputs:  { type: "object" },
              resume_from:    { type: "integer", description: "0-based step index to resume from after a failure." },
              step_overrides: { type: "object", description: "Tier 3/4 self-healing overrides keyed by step index — prefer candidate_index nominations from the ranked element list, plus an optional \"dismiss\" entry for an unrecognized overlay (see execute_skill)." },
              review_results: { type: "object", description: "Popup decision answers keyed by step index (see execute_skill)." },
              dry_run:        { type: "boolean", description: "PROD-3-DRYRUN: see execute_skill." },
            },
            required: ["skill"],
          },
        },
        watch: { type: "boolean", description: "true = visible browser; false = headless." },
        wait_for_auth: { type: "boolean", description: "Default true: when sign-in is missing, return at once and let the run start by itself after the user signs in. false = never wait — fail immediately with the sign-in message instead, so nothing starts later behind the caller's back (used by Build Studio's Run Test)." },
      },
      required: ["skills"],
    },
  },
  {
    name: "create_schedule",
    description: "Conxa automation: schedule a skill to run automatically on this machine (cron syntax, local time) — no chat app needs to be open for scheduled runs to fire. Call get_skill_inputs first so you can collect the input values from the user. Schedules are stored locally on the customer's machine only.",
    inputSchema: {
      type: "object",
      properties: {
        slug:   { type: "string",  description: "Skill slug from list_skills" },
        workspace_id: { type: "string", description: "Workspace ID (required if the skill slug is not unique)" },
        cron:   { type: "string",  description: '5-field cron expression in LOCAL time, e.g. "0 6 * * *" = every day at 06:00. Presets @hourly/@daily/@weekly also accepted.' },
        name:   { type: "string",  description: "Human-friendly name (optional)" },
        inputs: { type: "object",  description: "Input values captured from the user (stored encrypted on this machine; call get_skill_inputs first)." },
        grace_minutes: { type: "integer", description: "How long after a missed scheduled time a catch-up run is still allowed (default 60). Older missed slots are skipped, never burst-fired." },
        list: { type: "object", description: "Conxa app only: run the newest spreadsheet in a folder once per row instead of one run. {folder, headers, match, readings}." },
      },
      required: ["slug", "cron"],
    },
  },
  {
    name: "list_schedules",
    description: "Conxa automation: list all scheduled skills on this machine with their next run time and last result. Input VALUES are never returned (they are stored encrypted locally).",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "delete_schedule",
    description: "Conxa automation: permanently remove one scheduled skill (by id from list_schedules).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Schedule id from list_schedules" } },
      required: ["id"],
    },
  },
  {
    name: "update_schedule",
    description: "Conxa automation: pause or resume one scheduled skill (by id from list_schedules). A paused schedule stays and keeps its inputs; it just does not fire.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Schedule id from list_schedules" },
        enabled: { type: "boolean", description: "false pauses it, true resumes it" },
      },
      required: ["id", "enabled"],
    },
  },
  {
    name: "run_schedule_now",
    description: "Conxa automation: run one scheduled skill right now with its saved inputs, without moving its next scheduled time.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Schedule id from list_schedules" } },
      required: ["id"],
    },
  },
  {
    name: "get_skill_inputs",
    description: "Conxa automation: return the required input fields for a skill. Always call this after list_skills and before execute_skill so you know exactly what to ask the user for. These are also the semantic fields to map a user's dataset columns onto.",
    inputSchema: {
      type: "object",
      properties: {
        skill:   { type: "string" },
        workspace_id: { type: "string" },
      },
      required: ["skill"],
    },
  },
  {
    name: "cancel_execution",
    description: "Conxa automation: cancel a running skill execution. Several may be running at once (e.g. one per chat) — pass run_id (from execute_skill's response or get_execution_status) to cancel a specific one. Omitting run_id only works when exactly one execution is active; with several active it returns their run_ids instead of guessing which to cancel. Safe to call at any time.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "The run to cancel (from execute_skill's response text or get_execution_status). Optional only when a single execution is active." },
      },
      required: [],
    },
  },
  {
    name: "get_execution_status",
    description: "Conxa automation: see what is running. Lists every currently running execution (there may be more than one — separate chats, or several skills started at once) with run_id, skill, step progress and elapsed time; every run waiting for the user to sign in (awaiting_auth, with each application's status: waiting / signed_in / closed / failed); and how the most recent runs ended. Pass run_id (from execute_skill's response) to check one run: state is running, awaiting_auth, completed, failed, cancelled or paused (stopped to wait for an answer), and a finished run carries its result in summary. Call this after execute_skill reports that sign-in is needed — the workflow starts by itself once the user has signed in.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "Check one run (from execute_skill's response text). Omit to list everything." },
        wait_seconds: { type: "number", description: "With run_id: wait up to this many seconds (max 300) for the run to finish before answering, instead of calling again and again. Returns as soon as it ends." },
      },
      required: [],
    },
  },
  {
    name: "authenticate",
    description: "Conxa automation: open sign-in windows for every application in the skill's group and wait for the user to finish. Call this when execute_skill reports that sign-in is needed, or before it to check. Blocks (default 45s, up to 600s via wait_seconds) while the user signs in; if it returns status \"waiting\", call it again to keep waiting — it re-waits on the same open window rather than opening another. status \"signed_in\" means execute_skill will not hit the sign-in gate.",
    inputSchema: {
      type: "object",
      properties: {
        skill:        { type: "string", description: "The skill about to be run — resolves which workspace and group need sign-in. Preferred." },
        workspace_id: { type: "string", description: "Alternative to skill, or to disambiguate it." },
        wait_seconds: { type: "number", description: "How long to block waiting for sign-in. Default 45, max 600." },
        app_id:       { type: "string", description: "Sign in to this one application of the group only." },
        force:        { type: "boolean", description: "Open the sign-in window even when the saved sign-in still works, and save the new one." },
      },
      required: [],
    },
  },
  {
    name: "check_sign_ins",
    description: "Conxa automation: report which of a skill's group applications have a saved sign-in on this computer (state signed_in, expired or missing). Opens no window and visits no page.",
    inputSchema: {
      type: "object",
      properties: {
        skill:        { type: "string", description: "The skill whose group to check." },
        workspace_id: { type: "string", description: "Disambiguates the skill." },
        app_id:       { type: "string", description: "Report this one application only." },
        live:         { type: "boolean", description: "Also try each saved sign-in on its real site (headless, no window shown). An app that cannot be confirmed reads \"unconfirmed\"." },
      },
      required: ["skill"],
    },
  },
  {
    name: "get_runtime_status",
    description: "Conxa automation: return the installed runtime version, Chromium revision, and skill pack versions. Use for diagnostics or to verify the runtime is up to date.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
];

module.exports = { CORE_TOOL_DEFS, SERVER_INSTRUCTIONS };
