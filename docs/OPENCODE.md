# OpenCode Integration Reference

This document covers how Openode Agent integrates with [OpenCode](https://opencode.ai) -- the AI agent runtime that powers everything behind the dashboard.

## Overview

OpenCode is the runtime layer. Openode Agent is the UI layer. The separation is deliberate:

| Layer | Responsibility | Repository |
|-------|---------------|------------|
| **OpenCode** | Agent execution, gateway API, cron scheduling, memory management, CLI | [opencode.ai](https://opencode.ai) |
| **Openode Agent** | Dashboard UI, visualization, chat interface, settings, theming | [oc-ui](https://github.com/JohnRiceML/oc-ui) |

Openode Agent never executes agents directly. It reads workspace data, calls gateway endpoints, and invokes CLI commands to present information and relay user actions.

## How Openode Agent Reads Workspace Data

Openode Agent uses `$WORKSPACE_PATH` to read agent and operational data from the OpenCode workspace on disk:

| Data | Source | Openode Agent usage |
|------|--------|----------------|
| Agents | `$WORKSPACE_PATH/agents/*/SOUL.md` | Agent discovery, org map, profiles |
| Root agent | `$WORKSPACE_PATH/SOUL.md`, `IDENTITY.md` | Root orchestrator node |
| Memory | `$WORKSPACE_PATH/memory/` | Memory browser |
| Cron runs | `$WORKSPACE_PATH/cron-runs/` | Cost dashboard, activity logs |
| Agent registry override | `$WORKSPACE_PATH/opencode/agents.json` | Custom agent names, colors, hierarchy |
| Pipeline config | `$WORKSPACE_PATH/opencode/pipelines.json` | Cron pipeline DAG |
| OpenCode config | `$WORKSPACE_PATH/../opencode.json` | Memory status, gateway settings |

## Gateway HTTP Endpoints

Openode Agent routes all AI calls through the OpenCode gateway (default `localhost:18789`):

| Endpoint | Method | Purpose | Openode Agent usage |
|----------|--------|---------|----------------|
| `/v1/chat/completions` | POST | Text chat (streaming SSE) | Agent chat, health check, cost analysis, pipeline wizard |
| `/v1/audio/transcriptions` | POST | Whisper transcription | Voice message transcription |

The gateway proxies requests to Claude using the workspace's configured API key. Openode Agent authenticates with `OPENCODE_GATEWAY_TOKEN`.

## CLI Commands

For operations that require device keypair signing or aren't exposed via HTTP, Openode Agent shells out to the `opencode` CLI:

| Command | Purpose | Openode Agent usage |
|---------|---------|----------------|
| `opencode cron list --json` | List all cron jobs | Cron monitor, pipeline graph |
| `opencode logs --follow --json` | Stream live logs | Live stream widget |
| `opencode gateway call chat.send` | Send message with attachments | Vision pipeline (image chat) |
| `opencode gateway call chat.history` | Get conversation history | Vision pipeline (poll for response) |
| `opencode gateway call health` | Check gateway health | Status check, debugging |

**Why CLI for vision?** The gateway's HTTP endpoint strips `image_url` content from messages. The CLI has device keys for `operator.write` scope, which `chat.send` requires. Openode Agent sends the image via CLI, then polls `chat.history` for the response.

## Agent Client Protocol (ACP)

ACP is OpenCode's protocol for external tools to interact with running agent sessions. Key concepts:

- **Sessions** -- identified by a `sessionKey` (e.g., `agent:main:opencode`), sessions scope conversations between a client and an agent
- **Device keys** -- keypair-based authentication for write operations; the CLI manages these automatically
- **Scopes** -- `operator.read` (via HTTP) and `operator.write` (via CLI with device keys)

Openode Agent uses ACP implicitly through the gateway endpoints and CLI commands listed above. The vision pipeline is the primary ACP consumer, using `chat.send` and `chat.history` methods.

## Recent OpenCode Features

Features shipped in recent OpenCode versions that are relevant to Openode Agent:

### v2026.3.7 -- Context Engine Plugins

- Pluggable context engine that agents can extend with custom providers
- Agents can register context plugins in their SOUL.md configuration
- Openode Agent surfaces this via the agent detail view (tools and capabilities)

### v2026.3.8 -- Backup & Provenance

- `opencode backup create` / `opencode backup restore` -- workspace backup commands
- Provenance tracking for agent outputs (which agent produced what, when)
- Openode Agent's activity console can display provenance metadata in log entries

### ACP Sessions

- Persistent conversation sessions between clients and agents
- Session history survives gateway restarts
- Openode Agent's chat persistence (localStorage) complements server-side ACP session history

### TUI Workspace Inference

- OpenCode TUI auto-infers the active workspace from the current directory
- `opencode setup` leverages the same detection logic for `WORKSPACE_PATH`

## Scope Boundaries for Contributors

Understanding what belongs where prevents misrouted contributions:

### Belongs in Openode Agent (this repo)

- Dashboard UI components and pages
- Data visualization (charts, graphs, org map)
- Chat interface and message rendering
- Theme system and settings
- Client-side slash commands
- Reading and displaying workspace data

### Belongs in OpenCode (upstream)

- Agent execution and orchestration
- Gateway protocol and endpoints
- Cron scheduling and execution
- Memory management and storage
- CLI commands and flags
- ACP protocol changes
- New agent capabilities or tools

### Grey area (discuss first)

- New API routes that invoke CLI commands not currently used
- Features that require new OpenCode CLI flags or gateway endpoints
- Changes to how workspace data is structured or discovered

When in doubt, open an issue describing what you want to build and we'll help determine the right place for it.
