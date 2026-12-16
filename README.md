# mcp

> **Language:** English | [Português (pt-BR)](./README.pt-BR.md)

Public, stateless, read-only **Model Context Protocol (MCP)** server and **`/ask` Q&A endpoint** for [Caio Barilli's portfolio](https://caiobarilli.github.io/en/), running on **Cloudflare Workers**.

Built with **TypeScript (strict)**, the official **MCP Server SDK v2 (`@modelcontextprotocol/server`)**, and the **Cloudflare Agents SDK (`agents/mcp/server`)** over **Streamable HTTP**.

---

## Why TypeScript + Cloudflare Workers?

Caio Barilli is a **Full Stack Engineer · DevOps · Agentic AI** (10+ years of experience, MBA from FIAP), with core specialties in **PHP, Laravel, JavaScript, and TypeScript**, alongside **DevOps, Cloud, Infrastructure as Code (Docker, Terraform, AWS)**, and **Agentic AI engineering**. This repository uses **Cloudflare Workers + TypeScript** intentionally: a public, zero-cost, stateless edge endpoint with official MCP Streamable HTTP SDK support, zero database, versioned JSON datasets, and strict compile-time + runtime validation.

---

## Quick Connect (< 60 seconds)

Live public MCP endpoint: `https://mcp.caiobarilli.workers.dev/mcp`

### Cursor (`~/.cursor/mcp.json` or `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "caio-barilli": {
      "url": "https://mcp.caiobarilli.workers.dev/mcp"
    }
  }
}
```

### Claude Code (CLI)

```bash
claude mcp add --transport http caio-barilli https://mcp.caiobarilli.workers.dev/mcp
```

### Claude Desktop / Hermes

Add a remote **Streamable HTTP** MCP server pointing to `https://mcp.caiobarilli.workers.dev/mcp` (no authentication required, `POST` JSON-RPC).

### Independent Smoke Test (`curl`)

```bash
curl -sS -X POST "https://mcp.caiobarilli.workers.dev/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## Tools & Prompts (10 Tools, 3 Prompts)

All **10 tools** are **read-only** (`readOnlyHint: true`, `openWorldHint: false`), accept `lang?: "en" | "pt-br"` (default `"en"`), validate inputs with **Zod `.strict()`** and closed enums, and return `{ meta, data }` within a 16 KB response budget.

| Tool               | Parameters                                                                                                                          | Purpose                                                                                                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_profile`      | `lang?`, `include_story?`                                                                                                           | Technical identity, executive summary, timezone (`UTC-3`), current focus, factual availability, official links (portfolio, Experience page, résumé PDFs, contact page, GitHub, LinkedIn, Medium), and story. |
| `get_experience`   | `lang?`, `section?` (`all\|primary\|earlier\|education\|certifications`)                                                            | Technical experience summary (responsibilities, stack, outcomes, 3 Tech Lead roles — without employer/client names), FIAP MBA, Senac, certifications, and links to official Experience page and résumé PDFs. |
| `list_projects`    | `lang?`, `category?`, `status?`, `tier?`, `tech?`                                                                                   | Lists all 10 portfolio projects with `tier` (`flagship` vs `archive`) and `status` (`active`, `paused`, `completed`).                                                                                        |
| `get_project`      | `slug` (closed enum of 10 slugs), `lang?`                                                                                           | Structured case study: problem, solution, ownership scope, public metrics, highlights, ADRs, stack, and links.                                                                                               |
| `get_stack`        | `lang?`, `domain?`, `focus?` (`primary\|secondary\|exploring`)                                                                      | Technology matrix separating primary production stack, secondary/earlier stack, and active study / recent exploration (e.g., Rust), linked to `project_slugs`.                                               |
| `get_articles`     | `lang?`, `limit?` (`1..10`, default `3`), `offset?` (`>= 0`, default `0`), `category?`, `topic?`, `project?`, `featured?`, `query?` | Consolidated catalog of **17 Medium articles** (`original_language: "pt-br"`) with pagination (`total`, `total_available`, `has_more`) and filtering.                                                        |
| `get_personal`     | `lang?`, `section?` (`all\|origin\|personality`, default `all`)                                                                     | Approved public background: origin (São Paulo, birth year `1988`), languages, tech origin story, social media policy, core values, and decision-making approach.                                             |
| `get_faq`          | `lang?`, `category?` (`all\|capability\|career\|collaboration\|profile`, default `all`), `include_policy?` (default `true`)         | Curated FAQs plus an evidence-based `capability_policy` separating `proven_production`, `project_experience`, and `active_study`.                                                                            |
| `get_garden_topic` | `lang?`, `id?` (closed enum of 14 topic ids), `competency?`                                                                         | Complete bilingual narratives from the 14 Portfolio Garden competency modals (individually by id/competency, or a compact index of all 14 topics).                                                           |
| `get_achievements` | `lang?`                                                                                                                             | Verifiable professional milestones (preserving accurate status such as open PRs), career turning point, and practical non-coding skills.                                                                     |

### `get_articles` Pagination & Filters

The Medium catalog consolidates **17 published technical articles** covering homelab, DevOps/IaC, AI agents, Windows, Laravel, and WordPress:

- **Pagination:** `limit` (`1..10`, default `3`) and `offset` (`>= 0`, default `0`). Every response includes `total` (returned in page), `total_available` (matching filter), `offset`, `limit`, and `has_more`.
- **Filters:**
  - `category`: closed enum (`homelab`, `devops-iac`, `ai-agents`, `windows`, `web-backend`)
  - `topic`: case/accent-insensitive substring match against article `topics` (`1..40` chars)
  - `project`: closed enum of the 10 project slugs, matching `related_projects`
  - `featured`: `boolean` to filter highlighted articles
  - `query`: case/accent-insensitive substring search (`1..64` chars) across `slug`, bilingual `title`/`summary`, `series`, and `topics`

### Native MCP Prompts (3)

- **`recruiter_brief`** (`lang?`, `role_focus?`, default `"fullstack"`): 30-second recruiting brief grounded strictly in tool outputs.
- **`architecture_deep_dive`** (`project_slug`, `lang?`): senior interview deep dive covering ADRs, ownership boundaries, and trade-offs.
- **`get_to_know_caio`** (`lang?`): natural, human introduction combining `get_profile`, `get_personal`, `get_achievements`, and `get_faq` while respecting privacy and distinguishing proven production experience from projects and active studies.

### Example Prompts to Try

1. _"Give me a 30-second summary of Caio Barilli's technical profile for Full Stack, DevOps, and Agentic AI work and share his official links."_
2. _"What kind of systems has Caio built as a Full Stack engineer and Tech Lead, and where can I check his full employment history?"_
3. _"List Caio's flagship projects using Laravel or Terraform and tell me which ones are active vs. paused."_
4. _"Walk me through the architecture decisions (ADRs) and ownership scope on Keeptask and PHParrot."_
5. _"List Caio's Medium articles in the `devops-iac` category or related to `phporto`, using pagination to browse all 17 posts."_
6. _"Tell me about Caio's background: his origin (São Paulo, born in 1988), languages, core values, and technical trajectory in the Portfolio Garden."_
7. _"Based on Caio's FAQ and capability policy, what is proven in production versus what is active study, and what are his main milestones?"_

---

## Versioned Datasets (`data/`)

All data is bundled statically from **10 Zod-validated bilingual JSON files** (`en` and `pt-br`, synced via `data/meta.json`):

| File                     | Scope                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/meta.json`         | `schema_version`, `data_version`, `last_verified_at`, source URLs, locales, and public privacy boundary notice.                                                                               |
| `data/profile.json`      | Technical identity, headline, timezone, current focus, factual availability, official links (portfolio, Experience page, résumé PDFs, GitHub, LinkedIn, Medium), and career story.            |
| `data/experience.json`   | Technical experience summary (responsibilities, outcomes, Tech Lead roles — without employer/client names), formal education, certifications, and official links for full employment history. |
| `data/projects.json`     | 10 documented portfolio projects with tier, status, metrics, ADRs, ownership scope, and links.                                                                                                |
| `data/stack.json`        | Technology matrix by domain and focus (`primary`, `secondary`, `exploring`).                                                                                                                  |
| `data/articles.json`     | 17 consolidated Medium articles (`original_language: "pt-br"`) with categories, topics, series, related projects, and featured flags.                                                         |
| `data/personal.json`     | Approved public origin (São Paulo, `birth_year: 1988`), languages, tech origin story, social media policy, core values, and decision-making approach.                                         |
| `data/garden.json`       | 14 bilingual competency modals from the Portfolio Garden (PHP, JS/TS, Linux, Frontend, Cloud, Containers, Terraform, Laravel, Databases, Architecture, APIs, Quality, CI/CD, Agentic AI).     |
| `data/faq.json`          | Curated FAQs and the evidence-based `capability_policy` (`proven_production`, `project_experience`, `active_study`, `assessment_rules`).                                                      |
| `data/achievements.json` | Verifiable milestones (preserving real status such as open pull requests), career turning point, and practical non-coding skills.                                                             |

---

## `POST /ask` Endpoint

In addition to `/mcp`, the Worker exposes **`POST https://mcp.caiobarilli.workers.dev/ask`** for the portfolio's "Ask about me" experience (`Origin: https://caiobarilli.github.io`, `POST` + `OPTIONS`, 2 KB max body, 500-char max question, rate-limited at 10 req/min via Workers Rate Limiting binding).

### Request Contract

```json
{
  "question": "How does Caio work with Agentic AI and software architecture?",
  "locale": "en",
  "provider": "static",
  "tool": null,
  "args": null
}
```

- `locale`: `"pt-br"` (default) or `"en"`.
- `provider` (or legacy `via`, where `"workers-ai"` aliases `"cloudflare"`):
  - **`static`** (default): deterministic response built directly from bundled MCP data — zero LLM calls.
  - **`cloudflare`**: Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), with automatic reserve fallback to Groq when enabled.
  - **`groq`**: Groq (`openai/gpt-oss-120b`, zero-retention).
  - **`deepseek`**: DeepSeek via OrcaRouter (`deepseek/deepseek-v4.1-flash-1214-free`, zero-retention).
- LLM providers require `ASK_LLM_ENABLED=true` in the Worker environment (otherwise `/ask` returns `503 provider_unavailable`).
- **Explicit fallback:** if an LLM provider fails, `/ask` returns a `static` answer and flags `"fallback": { "from": "<provider>", "reason": "unavailable" }` — never a silent swap.

### On-Demand Context Routing

To stay within token and latency budgets and avoid injecting full employment timelines into generic questions, `/ask` loads the core technical profile context (`get_profile`, `get_stack`, `list_projects`, plus `get_articles` featured posts — or keyword-filtered matches / a compact 17-post index when asking about articles) and dynamically injects additional datasets on demand:

- `get_experience` (scoped to `primary`, `earlier`, `education`, or `certifications` — summarizing technical outcomes and pointing to the official Experience page and résumé PDFs for employer/role timelines)
- `get_personal` (origin, birth year, languages, values, decision-making)
- `get_garden_topic` (selective retrieval of the relevant Portfolio Garden competency modal or compact index)
- `get_faq` (FAQs and capability policy)
- `get_achievements` (milestones, turning point, non-coding skills)

Explicit `tool` and `args` fields can also target any of the 10 tools directly.

> **Context budget note:** Each section serialized into the `/ask` LLM context is capped at `2,500` characters (`MAX_SECTION_CONTEXT_CHARS`). Essential profile, primary stack, Agentic AI, and key milestone entries are ordered first to avoid losing core positioning details; `static` mode and `/mcp` tools are not subject to this 2,500-character slice (they follow the 16 KB tool budget).

### Example `/ask` Request (`curl`)

```bash
curl -sS -X POST "https://mcp.caiobarilli.workers.dev/ask" \
  -H "Content-Type: application/json" \
  -H "Origin: https://caiobarilli.github.io" \
  -d '{"question":"How does Caio work with Agentic AI and software architecture?","locale":"en","provider":"cloudflare"}'
```

---

## Security & Privacy Boundary

- **Stateless & strict I/O boundary:** all MCP tool data is bundled from versioned `data/*.json` files; the `/mcp` route never calls `globalThis.fetch` (enforced by automated tests). External API calls happen exclusively on `/ask` when an LLM provider (`groq` or `deepseek`, both zero-retention) is explicitly requested and `ASK_LLM_ENABLED=true`.
- **HTTP hardening (`/mcp`):** `POST` + preflight `OPTIONS` only (`405` + `Allow: POST`), rejects `Origin: null` and unauthorized cross-site origins (`403`), requires `application/json` (`415`), enforces a 16 KB request body limit (`413`), rejects JSON-RPC batches (`400`), and never leaks stack traces.
- **HTTP hardening (`/ask`):** strict CORS allowlist (`https://caiobarilli.github.io`), 2 KB body cap (`413`), 500-char question cap, and per-IP rate limiting (`10 req/min`, plus optional daily KV cap).
- **Minimal structured logging:** logs only `{ tool, status, durationMs, errorCode }` — never headers, cookies, IPs, or raw request bodies.
- **Privacy boundary ("NUNCA ENTRA"):** automated security tests block personal email, CV PDFs, phone numbers, residential address, salary, credentials, unpublished roles, `A CONFIRMAR` markers, and prompt injection patterns across all `data/*.json` files and all **10 tools**.

---

## Local Development & Testing

```bash
npm ci
npm run types:check
npm run typecheck
npm run lint
npm run format:check
npm test          # Runs unit, integration & security suites inside Cloudflare workerd
npm run dry-run   # Validates Worker bundle without deploying
npm run dev       # Local dev server via Wrangler
```

### Syncing Data with `caiobarilli.github.io`

1. Update the source of truth at `https://caiobarilli.github.io` first.
2. Mirror approved public changes into `data/*.json` (keeping `en` and `pt-br` in sync) and update `data/meta.json` (`data_version`, `last_verified_at`).
3. Run `npm test` to verify Zod schemas, bilingual parity, 16 KB response budgets, and the blocklist.

---

## Licensing

- **Source code:** [MIT License](./LICENSE).
- **Biographical & portfolio data (`data/`):** **All Rights Reserved** — see [`data/LICENSE`](./data/LICENSE).
