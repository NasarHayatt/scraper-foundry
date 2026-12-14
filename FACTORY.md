# FACTORY.md

How the Scraper Foundry factory floor works: who does what, what each agent may and may not do, and how work moves between them. All coordination happens in one BAND room. There is no shared memory, queue or database between agents.

## Room rules

1. An agent acts only on messages that @mention it.
2. Every message mentions at least one participant. A handoff is a message that mentions the next agent.
3. Everything the next agent needs is inside the message: a one-line human summary followed by a `foundry-json` block with the structured payload (spec, code, sample, failures). Agents keep no state between messages.
4. The human requester's participant id travels with the job, so the final answer goes back to whoever asked.
5. No agent approves its own work.
6. At most 3 build and verify loops per job (`MAX_LOOPS`). After that the Verifier stops the job and the Planner reports the last failure report to the human.

## Seats and mandates

### Planner
- **Receives:** a free-text request from a human; `approve`, `packaged`, `give_up` and `error` messages from other agents.
- **Does:** probes the first URL in the request, then asks the model for a spec: target URLs, source type, pagination, fields with JSON types, acceptance tests (minimum rows, required non-empty fields, unique key, live spot check field), input schema.
- **Hands off:** `@Builder` with `{ type: "spec", spec, iteration: 1 }`. After approval, `@Packager` with the approved code. At the end, `@User` with the result.
- **May not:** write or edit code, or judge output.

### Builder
- **Receives:** `spec` from the Planner, `reject` from the Verifier.
- **Does:** asks the model for one ES module with `export default async function scrape({ maxItems, log })`, using only `fetch` and `node:` built-ins. On a rejection it gets the previous code, the typed failure list and a sample of its own output. It test-runs every build in the sandbox before handing it over.
- **Hands off:** `@Verifier` with `{ type: "build", code, iteration, builderRun, sample }`.
- **May not:** approve a build, change the spec, or skip the Verifier.

### Verifier
- **Receives:** `build` from the Builder.
- **Does:** runs the code again in its own sandbox (it never trusts the Builder's numbers), derives its own JSON Schema from the spec fields, and checks:
  - `runtime`: the module ran without throwing
  - `row_count`: at least `minRows` (capped by `maxItems`) and at most `maxRows`
  - `schema`: every row matches the declared JSON types
  - `non_empty`: required fields are never empty
  - `unique`: no duplicate values of the unique key
  - `spot_check`: sampled values appear on the live source page (fetched independently)
- **Hands off:** on pass, `@Planner` with `{ type: "approve", report }`. On fail, `@Builder` with `{ type: "reject", failures, iteration: n + 1 }`, each failure carrying a check name, the evidence and a concrete fix hint. On the last loop, `@Planner` with `{ type: "give_up" }`.
- **May not:** edit code, relax the spec, or approve with a failing check.

### Packager
- **Receives:** `package` from the Planner (only for approved builds).
- **Does:** writes an Apify actor folder: `.actor/actor.json`, `.actor/input_schema.json`, `.actor/dataset_schema.json`, `Dockerfile`, `package.json`, `src/main.js`, `src/scraper.js`, `README.md`, and syntax checks the entry files.
- **Hands off:** `@Planner` with `{ type: "packaged", dir, files }`.
- **May not:** change the scraper code or publish anything. Publishing (`apify push`) is a human decision.

## Message types

| type | from | to | meaning |
|---|---|---|---|
| (none) | Human | Planner | new request in plain text |
| `spec` | Planner | Builder | build this |
| `build` | Builder | Verifier | check this code |
| `reject` | Verifier | Builder | typed failures, fix and resend |
| `approve` | Verifier | Planner | all checks passed |
| `give_up` | Verifier | Planner | loop limit reached |
| `package` | Planner | Packager | wrap the approved build |
| `packaged` | Packager | Planner | actor folder written |
| `done` / `failed` | Planner | Human | final answer |
| `error` | any | sender of the message being handled | internal error, never answered with another error |

## Safety

- Generated code runs only inside the sandbox (separate process, Node permission model, no secrets in its environment, no eval, timeout, output cap).
- The model and BAND keys are never sent to generated code.
- Nothing is published automatically.

## Seat summary

| Seat | BAND handle | Harness | Model | Mandate |
|---|---|---|---|---|
| Planner | foundry-planner | BAND remote agent, @band-ai/sdk | Nemotron 3 Ultra (open weights) | `mandates/planner.md` |
| Builder | foundry-builder | BAND remote agent, @band-ai/sdk | Nemotron 3 Ultra (open weights) | `mandates/builder.md` |
| Verifier | foundry-verifier | BAND remote agent, @band-ai/sdk | deterministic checks | `mandates/verifier.md` |
| Packager | foundry-packager | BAND remote agent, @band-ai/sdk | deterministic template | `mandates/packager.md` |

## Costs

- Model: OpenRouter free tier for open-weight models, so $0 per job. A job uses 2 to 4 model calls (1 spec, 1 to 3 builds).
- BAND: free plan (one user, up to 250 rooms).
- Sandbox runs are local Node processes, a few seconds each.

## Failure handling

| Failure | What happens |
|---|---|
| Model rate limited (429/5xx) | retry with backoff, then the next model in `LLM_FALLBACK_MODELS` |
| Model returns no code or an unclosed fence | extraction recovers a module with `export default`, else the build fails in the sandbox and the Verifier rejects it |
| Scraper throws, hangs or floods output | sandbox kills it (timeout, output cap) and the Verifier rejects with a `runtime` failure |
| Parsing matches nothing (0 rows) | rejection carries the sandbox log and a "rewrite against the source evidence" hint |
| Still failing after 3 loops | Verifier sends `give_up`, Planner reports the last failure list to the human |
| An agent crashes on a message | it replies with an `error` payload to the sender; errors are never answered with errors, so loops cannot form |
