# 6. Entity Relationship Diagrams

## 6.1 Workflow & SkillPack Domain

```mermaid
erDiagram
    SkillPack {
        string workspace_id PK
        string display_name
        string status
        float created_at
        float updated_at
    }
    Workflow {
        string id PK
        string slug
        string name
        string workspace_id FK
        string target_url
        string protected_url
        string status
        float created_at
        float updated_at
    }
    WorkflowAuth {
        string session_id
        float captured_at
        string storage_state_path
    }
    SkillPackBuild {
        float last_built_at
        string output_path
        string version
    }
    RecordingSession {
        string session_id PK
        string events_jsonl_path
        string screenshots_dir
    }
    SkillPackage {
        string skill_id PK
        string title
        int version
        string source_session_id FK
    }

    SkillPack ||--o| SkillPackBuild : "has one"
    SkillPack ||--o{ Workflow : "owns many"
    Workflow ||--o| WorkflowAuth : "has one"
    Workflow ||--o| RecordingSession : "captured from"
    Workflow ||--o| SkillPackage : "compiled to"
```

**Cardinality:** One workspace has exactly one SkillPack (identified by `workspace_id`). The SkillPack owns many Workflows. Each Workflow represents one recorded automation with one login session and one recording. Each workflow is built, versioned and released on its own.

## 6.2 Skill Package Domain

```mermaid
erDiagram
    SkillPackage {
        string id PK
        string title
        int version
        string source_session_id
        string compiler_policy_version
    }
    SkillBlock {
        string name
        int step_count
    }
    SkillStep {
        string action
        string intent
        string url
        string semantic_description
        string snapshot_ref
        float confidence
    }
    ElementFingerprint {
        string role
        string tag
        string inner_text
        string aria_label
        string data_testid
        list compiled_selectors
        dict position_hint
    }
    RecoveryBlock {
        string intent
        float confidence_threshold
        int max_attempts
        list anchors
    }
    Assertion {
        string type
        string target
        string expected
        int timeout_ms
        bool required
    }
    WorkflowIntentGraph {
        string goal
        dict expected_end_state
    }

    SkillPackage ||--|| WorkflowIntentGraph : "has one"
    SkillPackage ||--o{ SkillBlock : "has"
    SkillBlock ||--o{ SkillStep : "has many"
    SkillStep ||--|| ElementFingerprint : "has one"
    SkillStep ||--|| RecoveryBlock : "has one"
    SkillStep ||--o{ Assertion : "has many"
```

## 6.3 Cloud Platform Domain

```mermaid
erDiagram
    Workspace {
        string id PK
        string slug
        string name
        float created_at
    }
    User {
        string id PK
        string email
        string name
        string auth_provider
    }
    Membership {
        string user_id FK
        string workspace_id FK
        string role
        float created_at
    }
    PublishedSkillPack {
        string slug PK
        string workspace_id FK
        string owner_user_id FK
        string skill_pack_version
        float published_at
    }
    TrackingToken {
        string company PK
        string token
        string workspace_id FK
        string owner_user_id FK
    }
    RunRecord {
        string run_id PK
        string company FK
        string workspace_id FK
        string status
        int duration_ms
        int total_steps
        int recovered_steps
        float server_ts
    }

    Workspace ||--o{ Membership : "has"
    User ||--o{ Membership : "belongs to"
    Workspace ||--o{ PublishedSkillPack : "owns"
    PublishedSkillPack ||--|| TrackingToken : "has"
    TrackingToken ||--o{ RunRecord : "tracks"
```
