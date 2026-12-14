# Scraper Foundry

A dark factory for web scrapers. You type one line ("get the latest Hacker News stories with title, link and points") and four agents turn it into a verified scraper and a ready-to-publish Apify actor. The agents share no memory and no function calls: they coordinate only by @mentioning each other in a BAND room.

| Agent | Job | Can it edit code? |
|---|---|---|
| Planner | Probes the target, writes a machine-checkable spec, owns the job until it ships | No |
| Builder | Generates a Node.js scraper module from the spec with an open-weight model, test-runs it in a sandbox | Yes |
| Verifier | Re-runs the code in its own sandbox and checks it against the spec, then approves or rejects with typed failures (max 3 loops) | No |
| Packager | Wraps the approved scraper into an Apify actor folder (actor.json, input schema, dataset schema, Dockerfile, main.js) | No |

No agent grades its own work. The Verifier never sees the Builder's reasoning and never trusts its numbers: it runs the code again and checks schema, row count, empty required fields, duplicates and a live spot check against the source page.

## Architecture

```mermaid
flowchart LR
    U([Human in room]) -- "@Planner request" --> P[Planner]
    P -- "@Builder spec" --> B[Builder]
    B -- "@Verifier code + sample" --> V[Verifier]
    V -- "@Builder typed failures (loop up to 3)" --> B
    V -- "@Planner approved" --> P
    P -- "@Packager approved build" --> K[Packager]
    K -- "@Planner actor folder" --> P
    P -- "@User done" --> U

    subgraph Room["BAND room (or LocalTransport with the same rules)"]
      P
      B
      V
      K
    end

    B -. LLM .-> M[(Open-weight model<br/>OpenAI compatible API)]
    P -. LLM .-> M
    B -. run .-> S1[[Sandbox: Node process<br/>permission model, no secrets, timeout]]
    V -. run .-> S2[[Own sandbox]]
    V -. spot check .-> W[(Live source)]
    Room -. telemetry .-> D[Dashboard: Express + SSE]
```

```mermaid
sequenceDiagram
    participant User
    participant Planner
    participant Builder
    participant Verifier
    participant Packager
    User->>Planner: @Planner get latest HN stories ...
    Planner->>Builder: @Builder spec v1 (fields, pagination, acceptance tests)
    Builder->>Verifier: @Verifier build v1 + sandbox sample
    Verifier->>Builder: @Builder rejected: row_count, schema(points)
    Builder->>Verifier: @Verifier build v2
    Verifier->>Planner: @Planner approved, 100 rows, spot check 3/3
    Planner->>Packager: @Packager package it
    Packager->>Planner: @Planner output/actors/hn-latest-stories
    Planner->>User: @User done
```

### Transport layer

Agents are plain objects with `handle(msg, ctx)` and reply with `ctx.say(text, mentions, payload)`. Two transports implement the same rules:

- `BandTransport` (`src/transport/band.js`) connects each role as its own BAND remote agent using `@band-ai/sdk`. All SDK calls live in one file, `src/transport/band-sdk-adapter.js`.
- `LocalTransport` (`src/transport/local.js`) is an in-process room with identical semantics: delivery only to mentioned participants, a message without a mention is rejected (BAND returns 422), and every payload is serialised to message text and parsed back, so agents see exactly what they would get over the wire.

Structured data (spec, code, failure report) rides inside the message as a fenced `foundry-json` block under a human-readable line, so the room transcript reads like a conversation and the machine part is still exact.

## Quick start (no keys needed)

Requires Node.js 22.12 or newer.

```
npm install
MOCK_LLM=1 npm run demo:local
```

On Windows PowerShell use `npm run demo:mock` (same thing, sets the mock flag for you).

`MOCK_LLM=1` replaces the model with a canned one for a public target (Hacker News via the Algolia API). Build v1 deliberately ships two bugs (no pagination, `points` as a string), so every demo shows the Verifier rejecting it with concrete failures and the Builder fixing it in v2. The sandbox runs and the Verifier's spot check hit the live API, so internet access is required.

Artifacts land in `runs/<jobId>/` (spec, each iteration's code, sandbox samples, Verifier reports, transcript, final output) and the packaged actor in `output/actors/<name>/`.

## Dashboard

```
MOCK_LLM=1 npm start
```

Open http://localhost:3000. It shows the room transcript live, agent status lights, the spec, the code of each iteration with a diff against the previous one, every Verifier report, and the final output table plus the packaged actor path. It is a single static HTML page fed by Server-Sent Events from Express, so it deploys anywhere Node runs. For a public deploy set `ALLOW_CUSTOM_REQUESTS=0` so only the demo request can run.

## Real model

Any OpenAI compatible endpoint works. Prompts are in `prompts/` (`planner.md`, `builder.md`, `builder-fix.md`). The tested setup is NVIDIA Nemotron 3 Ultra (open weights) on the OpenRouter free tier, with a fallback chain for rate limits:

```
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=...
LLM_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
LLM_FALLBACK_MODELS=z-ai/glm-5.3:free,google/gemma-4-31b-it:free
npm run demo:local -- "Scrape GitHub Trending (https://github.com/trending): repo full name, url, description, language, total stars, stars today."
```

Calls that hit 429 or 5xx are retried with backoff, then the next model in `LLM_FALLBACK_MODELS` is tried. A local server (`http://localhost:11434/v1` for Ollama, or llama.cpp) works without a key.

### Why the models do not write selectors from memory

The first real runs failed for reasons a human would spot in seconds: Hacker News rows are now `class="athing submission"`, not `class="athing"`, and the Planner asked for 20 rows from a page that shows 12. Two fixes made the loop converge:

- **Source evidence.** Planner and Builder both receive a cleaned live excerpt of the target (body only, scripts and styles removed). On a rejection the Builder also gets its own sandbox log and, when it returned 0 rows, an explicit "your parsing matches nothing, rewrite it against the evidence" hint.
- **Realistic targets.** A spec with no pagination caps `minRows` at 10, so the Verifier never rejects a correct scraper for a page that simply has fewer rows.

Recorded runs: `docs/band-room-run-real.md` (real model on BAND) and `docs/band-room-run-mock.md` (mock model, full reject then fix loop).

## Running on BAND

1. In https://app.band.ai open Agents, choose "Connect remote agent" and register four agents: Planner, Builder, Verifier, Packager (Packager is optional). Copy each ID and API key (shown once).
2. Put them in `.env` as `PLANNER_AGENT_ID`, `PLANNER_API_KEY`, `BUILDER_AGENT_ID`, and so on. The SDK reads them with `loadAgentConfigFromEnv({ prefix: "PLANNER" })`.
3. Create one room and add all agents to it.
4. Start the agents:
   ```
   npm run agents:band                      all agents in one process
   npm run agents:band -- --agent Builder   one agent per process or machine
   TRANSPORT=band npm start                 all agents plus the dashboard
   ```
5. In the room, type `@Planner get the latest Hacker News stories with title and points`.

How BAND is used:

- Each role is a separate BAND agent with its own identity and key, built with `Agent.create({ adapter: new GenericAdapter(handler), config })` exactly as in the official SDK quickstart.
- Every handoff is a `tools.sendMessage(text, [{ id: nextAgentId }])`. BAND routes a message only to the participants it mentions, which is the factory's whole control flow.
- The human requester's participant id travels in the payload, so the Planner can report back to whoever asked, several hops later.
- Job state lives in the messages, not in the agents, so each agent can run on a different machine.

Unverified details are isolated in `src/transport/band-sdk-adapter.js` and marked `TODO(UNVERIFIED)`: the maximum message size (spec and code travel inline; `BAND_MAX_MESSAGE_CHARS` caps it) and whether BAND limits how long one turn may take (Builder and Verifier run scrapers inside a turn).

## Sandbox

Generated code runs in a separate Node process (`src/sandbox/run-scraper.js`):

- a fresh folder holding only the scraper and a small runner
- Node permission model: file reads limited to that folder, no file writes, no child processes, no workers, no native addons
- `--disallow-code-generation-from-strings` (no eval or `new Function`)
- an environment with no secrets (the model key and BAND keys are not passed)
- a wall clock timeout (`SANDBOX_TIMEOUT_MS`) and a 20 MB output cap

Network access stays open because scraping needs it. This is a process sandbox, not a VM; run untrusted real-model output in a container if you expose the factory publicly.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `TRANSPORT` | `local` | `local` or `band` (dashboard server) |
| `MOCK_LLM` | `0` | `1` uses the canned model |
| `LLM_BASE_URL` | `https://api.featherless.ai/v1` | OpenAI compatible endpoint (tested: `https://openrouter.ai/api/v1`) |
| `LLM_API_KEY` | | Key for that endpoint |
| `LLM_MODEL` | `Qwen/Qwen2.5-Coder-32B-Instruct` | Model id |
| `LLM_FALLBACK_MODELS`, `LLM_RETRIES` | empty, `2` | Models tried after `LLM_MODEL` on 429/5xx, retries per model |
| `LLM_TEMPERATURE`, `LLM_MAX_TOKENS`, `LLM_TIMEOUT_MS` | `0.2`, `4096`, `120000` | Sampling and timeout |
| `MAX_LOOPS` | `3` | Verifier rejections before giving up |
| `SANDBOX_TIMEOUT_MS` | `60000` | Per scraper run |
| `RUNS_DIR`, `ACTORS_DIR` | `runs`, `output/actors` | Artifact folders |
| `PORT` | `3000` | Dashboard port |
| `ALLOW_CUSTOM_REQUESTS` | `1` | `0` locks the dashboard to the demo request |
| `<ROLE>_AGENT_ID`, `<ROLE>_API_KEY` | | BAND credentials per role (PLANNER, BUILDER, VERIFIER, PACKAGER) |
| `BAND_MAX_MESSAGE_CHARS` | `60000` | Cap on one BAND message |

## Project layout

```
prompts/                 model prompt templates
public/index.html        dashboard
src/agents/              planner, builder, verifier, packager
src/transport/           transport contract, LocalTransport, BandTransport, BAND SDK adapter
src/sandbox/             child process runner
src/verify/checks.js     acceptance checks
src/packager/            Apify actor template
src/llm/                 OpenAI compatible client, mock model and fixtures
src/cli/                 demo-local and run-band entry points
test/                    unit tests (npm test)
FACTORY.md               agent mandates and handoff rules
```

## License

MIT
