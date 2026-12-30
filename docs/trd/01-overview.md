# 1. System Overview

```
┌──────────────────────────── one computer ────────────────────────────┐
│  Conxa app (conxa-builder/, code name Build Studio)                  │
│    Electron window + React screens                                   │
│    Python backend: record, understand, compile, test, chat, lists    │
│        │ MCP over stdio (private to the app)                         │
│        ▼                                                             │
│  Runtime (runtime/): Node engine, runs steps in Conxa's own Chromium │
│    also started by the scheduler for scheduled runs                  │
└───────────────┬──────────────────────────────────────────────────────┘
                │ HTTPS: sign-in, approval, workflow sync, AI proxy,
                │ usage and audit lines, app and engine updates
┌───────────────▼──────────────────────────────────────────────────────┐
│  Conxa Cloud: FastAPI on Render + Next.js website on Vercel          │
└──────────────────────────────────────────────────────────────────────┘
```

**Key principle:** recording, compiling and running all happen on the person's own computer. The cloud coordinates (sign-in, approval, sync, audit, billing, AI proxy). It never records, compiles or executes, and it is never in the path of a running step.

**One app for everyone.** There is no separate run-only app, no per-company installer and no link to outside AI apps. The runtime still speaks MCP, but only to the Conxa app and the scheduler that start it. Windows is the shipped platform; Mac is built and has never been tested on a real Mac (§19).

**Names used in this reference**

| Name | Meaning |
|---|---|
| Build Studio, Studio | The Conxa desktop app (its code name) |
| Skill, skill package | A compiled workflow |
| Skill pack | All of one workspace's published workflows |
| Runtime, engine | The Node program that runs workflows |
| Tier A / Tier B | Recovery without AI / with AI (§11) |
