# splendor-claspendor-shadow-adapter

A transparent shadow proxy that sits between Splendor's CLASPION client and
the real CLASPION governance server. Every request is forwarded to CLASPION
verbatim, and concurrently classified through clasp-endor's pure-function
governance module. CLASPION's verdict is what Splendor receives; clasp-endor's
verdict is observed-only and written to a diff log.

This is a learning instrument, not a production replacement.

## Hard rules this repo obeys

- **Splendor is not modified.** Its `CLASPION_URL` env var is repointed at
  this adapter. No code in Splendor's repo changes.
- **CLASPION is not modified.** The adapter forwards the same payload to the
  same endpoint with the same bearer token.
- **clasp-endor is not modified.** It is consumed via `require()` of its
  exported `classifyExecutionIntent` function. The repo lives wherever
  `CLASPENDOR_PATH` points (a git submodule is the recommended pattern).
- **CLASPION remains the authority.** Splendor's enforcement behavior is
  byte-identical to what it would be calling CLASPION directly.

## Architecture

```
Splendor (CLASPION_URL → adapter)
       │
       ▼
POST /api/v1/governance/validate
       │
       ├──────────────┐
       ▼              ▼
   real CLASPION    clasp-endor.classifyExecutionIntent (in-process)
   (HTTP forward)   (intent translated via translate-intent.js)
       │              │
       │              ▼
       │          { admissible | requires_review | inadmissible }
       │              │
       └──────┬───────┘
              ▼
        diff-log.js (jsonl | stdout | postgres)
              │
              ▼
       Splendor receives CLASPION's verdict, unchanged
```

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Add clasp-endor as a submodule

The adapter `require()`s `<CLASPENDOR_PATH>/src/governance/index.js`. The
simplest setup is to add the official repo as a git submodule:

```bash
git submodule add https://github.com/fatguylilcoat98/clasp-endor.git
git submodule update --init --recursive
```

Pin the submodule to a specific commit (`git -C clasp-endor checkout <sha>`)
so the classifier surface is stable across deploys.

### 3. Configure environment

| Variable | Required | Default | Description |
|---|---|---|---|
| `CLASPION_UPSTREAM_URL` | yes | — | Base URL of the real CLASPION server, without trailing slash. |
| `CLASPENDOR_SHADOW_ENABLED` | no | `true` | Set to `false` to make the adapter a pure CLASPION pass-through (kill switch). |
| `CLASPENDOR_PATH` | no | `./clasp-endor` | Filesystem path to the clasp-endor checkout. |
| `DIFF_LOG_SINK` | no | `jsonl` | One of `jsonl`, `stdout`, `postgres`. |
| `DIFF_LOG_PATH` | no | `./diff.jsonl` | File path when `DIFF_LOG_SINK=jsonl`. |
| `DATABASE_URL` | only when `postgres` sink | — | Postgres connection string. The adapter writes to `claspendor_shadow_diff(entry JSONB)`; create this table manually. |
| `PORT` | no | `8080` | Listener port. |

### 4. Run

```bash
npm start
```

Health check: `GET /health` returns config snapshot.

### 5. Point Splendor at it

On Splendor's Render service, set `CLASPION_URL` to this adapter's URL.
Splendor's `CLASPION_API_KEY` stays unchanged — the adapter forwards the
`Authorization` header to real CLASPION untouched.

## Deploying to Render

`render.yaml` is included. Connect this repo to Render and it provisions a
single web service. Set `CLASPION_UPSTREAM_URL` as a manual env var in the
Render dashboard.

**Important — diff log on Render.** Render's filesystem is ephemeral; a
`jsonl` sink will lose entries on every restart. `render.yaml` overrides the
module default to `DIFF_LOG_SINK=stdout` for this reason — Render captures
stdout in its log stream. If you need durable storage, attach a Render Disk
and point `DIFF_LOG_PATH` there, or use the `postgres` sink with a Render
Postgres instance.

## What the diff log records

Every call produces one JSONL entry:

```json
{
  "ts": "2026-05-28T10:11:12.345Z",
  "correlation_id": "uuid",
  "splendor_intent_type": "send_chat_response",
  "claspendor_intent_type": "response.deliver",
  "claspion": {
    "status": 200,
    "decision": "ALLOW",
    "allow": true,
    "basis_state": "ESTABLISHED",
    "conscience_name": "<active>",
    "latency_ms": 14,
    "transport_error": false
  },
  "claspendor": {
    "decision": "admissible",
    "reason": "response_delivery_permitted",
    "policy_ref": "conversation-runtime-boundary.md §5",
    "would_have_shipped": {
      "decision": "ALLOW",
      "verdict_id": "uuid",
      "reason": "response_delivery_permitted",
      "basis_state": "CLASPENDOR_PURE",
      "conscience_name": "claspendor",
      "failed_axes": [],
      "suggested_action": null,
      "metadata": {
        "claspendor_intent_type": "response.deliver",
        "policy_ref": "conversation-runtime-boundary.md §5"
      },
      "timestamp": 1748430672.345,
      "allow": true
    },
    "latency_ms": 1
  },
  "agreement": "agree"
}
```

`agreement` is one of:

- `agree` — both said ALLOW, or both said BLOCK.
- `disagree` — opposing verdicts. This is the headline signal of the
  experiment.
- `claspendor_no_map` — Splendor's `intent.type` is not in
  `lib/translate-intent.js`'s `INTENT_MAP`. The disagreement here is at the
  taxonomy level: clasp-endor has not named this kind of action yet. This
  is expected for several of Splendor's middleware-synthesized intents.
- `claspion_no_decision` — CLASPION returned a non-200 status (e.g. 503
  GROUND halt). The clasp-endor classification still ran and is recorded
  for analysis.

## What this adapter does not do

- It does not modify, augment, or override CLASPION's verdict. Splendor's
  enforcement is unchanged.
- It does not add new intent types to clasp-endor. Mappings that aren't in
  `INTENT_MAP` are recorded as `claspendor_no_map`, not silently coerced
  into an admissible intent.
- It does not retry, cache, or batch.
- It does not forward any CLASPION endpoint other than
  `POST /api/v1/governance/validate`.
- It does not normalize `thought` or `intent` payloads — Splendor's client
  already wraps scalars to `{content: ...}` before sending. Whatever
  Splendor sends, CLASPION receives verbatim.

## Intent mapping

Splendor's `intent.type` → clasp-endor's `INTENT_TYPES`:

| Splendor | clasp-endor | Notes |
|---|---|---|
| `send_chat_response` | `response.deliver` | clean map |
| `response` | `response.deliver` | clean map |
| `memory_store` | `memory.candidate.create` | defaults `payload.provenance = "AI_INFERRED"` (clasp-endor returns `requires_review`) |
| `memory_update` | `memory.supersede` | clasp-endor currently returns `inadmissible` (no supersession infrastructure) |
| `memory_delete` | `memory.retract` | clasp-endor currently returns `inadmissible` (no retraction infrastructure) |
| `voice_session` | `external.side_effect` | clasp-endor returns `inadmissible` — the highest-friction case and the most useful disagreement signal |

Everything else (`memory_retrieve`, `chat_interaction`, `admin_operation`,
`governance_operation`, `file_upload`, `user_login`/`signup`/`logout`,
`http_*`) is reported as `claspendor_no_map`.

## Disabling the shadow

Set `CLASPENDOR_SHADOW_ENABLED=false`. The adapter becomes a pure CLASPION
proxy; no clasp-endor call, no diff log entries. Splendor's behavior remains
identical.
