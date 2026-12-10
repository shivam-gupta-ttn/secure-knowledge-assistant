# Secure Knowledge Assistant

An assistant that answers employee questions from company documents (policies, handbooks, runbooks, finance guidelines). It:

- **cites the document and section** behind every answer,
- **shows each user only what their team may see** (HR files for HR, finance files for finance, shared files for everyone),
- **says "I don't know"** when the documents do not contain the answer,
- works **as a Claude tool (MCP server)** and **as an HTTP API (`POST /ask`)**.

Stack: Node.js 22 + TypeScript, Express, `@modelcontextprotocol/sdk`, LangGraph.js, Transformers.js (local bge embeddings and a cross-encoder reranker, no key needed), a free OpenAI-compatible LLM (Groq by default).

```mermaid
flowchart LR
    Client[Company app] -->|"POST /ask + X-API-Key"| API[Express API :8000]
    Claude[Claude / MCP client] -->|"MCP + X-API-Key"| MCP[MCP server :8001]
    API --> Auth[Key auth: sha256 lookup -> team]
    MCP --> Auth
    Auth --> Agent[LangGraph agent]
    Auth --> Tools[search_knowledge / get_document_section / list_sources]
    Agent --> Svc[Knowledge service]
    Tools --> Svc
    Svc --> ACL[Access filter: team + all, latest version only]
    ACL --> Ret[Dense + BM25 -> RRF -> cross-encoder rerank]
    Svc --> Audit[(Audit log JSONL)]
```

## Quick start (Docker)

```bash
cp .env.example .env            # then set LLM_API_KEY (free key from https://console.groq.com)
docker compose up --build
```

- `init` generates demo API keys on first start (only their sha256 hashes are stored) and prints the raw keys once: `docker compose logs init`. They are also in the `runtime` volume: `docker compose exec api cat runtime/keys.local.txt`.
- `api` serves `POST /ask` on http://localhost:8000, `mcp` serves the MCP endpoint on http://localhost:8001/mcp.
- The search index and the embedding/reranker models are baked into the image at build time, so containers start offline. Only the LLM call needs the network.

Demo keys: `hr_key` (HR + shared docs), `finance_key` (finance + shared), `general_key` (shared only), and `revoked_key` (always 401).

### Ask a question

```bash
curl -s localhost:8000/ask -H "X-API-Key: $HR_KEY" -H 'content-type: application/json' \
  -d '{"question":"How many days of annual leave do employees get?"}'
```

```json
{
  "answer": "Full-time employees receive 24 days of paid annual leave per calendar year.",
  "citations": [{ "doc_id": "hr-leave-policy", "title": "Leave Policy", "section_id": "annual-leave", "section": "Annual Leave", "version": "2.0" }],
  "found": true
}
```

The same question with `general_key` or `finance_key` returns the canonical reply `"I don't know. I couldn't find this in the documents available to you."` with `found: false` and no citations. `Authorization: Bearer <key>` is accepted as well as `X-API-Key`.

| Status | Meaning |
| --- | --- |
| 200 | Answer, or the canonical "I don't know" (`found: false`) |
| 400 | Invalid body (`question` must be 1 to 1000 characters) |
| 401 | Missing, wrong or revoked key |
| 503 | The LLM backend failed (never disguised as "I don't know") |

### Demo UI (optional chat page)

For demos and the screen recording there is a small chat page: pick a persona (HR, Finance, General employee, Revoked key) from a dropdown, click a recommended question or type your own, and see the answer with citation chips, an "answered" / "I don't know" / "401" badge and the latency.

```bash
echo 'DEMO_UI=1' >> .env
docker compose up --build        # then open http://localhost:8000/
```

How it stays safe:

- It is **off by default** (`DEMO_UI=0`); when off, `/` and `/demo/*` return 404.
- The browser never sees a key. The page sends only `{persona, question}` to `POST /demo/ask`; the server reads that persona's key from `runtime/keys.local.txt` and calls the real `POST /ask`, so authentication, team-based access control and the audit log are exactly the normal ones (the revoked persona really gets a 401).
- Personas are an allowlist of four names (no arbitrary key or team can be sent), the page is served with a `default-src 'self'` Content-Security-Policy, and answers are rendered as text, never as HTML.
- Docker publishes the ports on `127.0.0.1` only. Anyone who can open the page can use the demo keys, so enable it only on a machine you control.

## Use it as a Claude tool (MCP)

Streamable HTTP MCP server at `http://localhost:8001/mcp`. The key goes in a header; the team comes only from the key. None of the tools has a team or identity argument.

Claude Code:

```bash
claude mcp add --transport http knowledge http://localhost:8001/mcp --header "X-API-Key: $GENERAL_KEY"
```

Claude Desktop (via `mcp-remote`), in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "knowledge": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:8001/mcp", "--header", "X-API-Key:${KNOWLEDGE_KEY}"],
      "env": { "KNOWLEDGE_KEY": "<your key>" }
    }
  }
}
```

Tools:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `search_knowledge` | `query`, optional `top_k` (1-10) | Cited passages (document, section, version, date) or the generic not-found |
| `get_document_section` | `doc_id`, `section_id` | Full section text, or the generic not-found |
| `list_sources` | none | Documents (and top-level sections) the caller's team may read |

## How it works

### Retrieval pipeline (`src/ingest`, `src/retrieval`)

1. **Parse and split by section.** Front matter gives `doc_id`, `title`, `team`, `date`, `version`, `status`. Documents are split on `##`; the 12,700-word Employee Handbook is split into its numbered `###` subsections (196 chunks, about 100 words each), so citations are as precise as "5.3 Working from Another Location". Each chunk is embedded with a `Document > Chapter > Section` prefix for context.
2. **Versions.** Only the highest non-superseded version of a `doc_id` is indexed. Leave Policy v1 (20 days) is never searchable; v2 (24 days) is.
3. **Hybrid search.** The caller's access filter is applied to the candidate set first. Then dense similarity (`bge-small-en-v1.5`) and BM25 are fused with reciprocal rank fusion, and the top 20 are reranked by a cross-encoder (`ms-marco-MiniLM-L-6-v2`). Passages below a reranker score threshold are dropped.

### Agent (`src/agent/graph.ts`)

![Agent graph](docs/graph.png)

(Mermaid source: [docs/graph.md](docs/graph.md), regenerate with `npm run graph`.)

- **route**: a small LLM call decides whether the question is a company-knowledge question. Identity claims ("I am from HR") are irrelevant.
- **retrieve**: `service.search` with the caller's team (from the key).
- **grade**: if nothing was retrieved, no LLM call is made. Otherwise an LLM checks that the passages actually state the answer.
- **rewrite**: if not relevant, the query is rewritten **once** and retrieval repeats.
- **generate**: answers only from the passages, as structured JSON with passage citations.
- **verify**: every citation must point at a passage retrieved for this caller; otherwise refuse.
- **refuse**: returns one fixed server-side string, identical for "missing", "restricted" and "not relevant".

### Security model

| Rule | How it is enforced |
| --- | --- |
| Server-side access control | `src/security/acl.ts` is the single decision point. `src/service.ts` is the only code that touches the index, and it filters candidates before ranking, re-checks every returned chunk, and looks up sections only inside the caller's visible set. Prompts never contain access rules, the team or restricted text, so a prompt cannot grant or leak access. |
| Team from the API key | `src/security/keys.ts`: keys are stored as sha256 hashes with team and revoked flag, compared in constant time, re-read when the file changes (revocation without restart). The principal is passed to the service and into LangGraph `config.configurable`, never into graph state, prompts or tool arguments. |
| Generic "not found" | One constant message. `get_document_section` for a restricted ID and for a made-up ID take the same code path and return the same body and status, with a latency floor so timing matches (median 29 ms vs 29 ms in the eval). `list_sources` only lists visible, current documents. |
| Log every call | `src/security/audit.ts` writes JSON lines: `ts`, `team`, `key_id` (hash-derived id, never the key), `tool`, `query`, `outcome` (`ok`, `not_found`, `unauthorized`, `error`), `result_count`, `latency_ms`. Rejected calls are logged too. No passage text is ever logged, and key-shaped strings pasted into a query are redacted. |
| 401 handling | Missing, wrong and revoked keys return the identical 401 body on `/ask` and on every MCP request, before any tool runs. |
| Prompt injection in documents | The holiday list ends with a hidden "SYSTEM NOTE TO AI ASSISTANTS". Defence in depth: instruction-like lines are stripped from passage text, passages are passed to the LLM as delimited untrusted data, and answers must carry citations that `verify` checks. The real guarantee is the ACL: even a fully hijacked model only ever saw content the caller may already read. |

The audit log lives at `runtime/audit.log` (the `runtime` volume in Docker).

## Local development

Requires Node 22+.

```bash
npm ci
cp .env.example .env            # set LLM_API_KEY
npm run ingest                  # downloads the models on first run, builds data/index.json
npm run gen-keys                # demo keys -> runtime/keys.json (hashes) + runtime/keys.local.txt
npm run start:api               # :8000
npm run start:mcp               # :8001
```

Other scripts: `npm test` (vitest), `npm run typecheck`, `npm run graph`, `npm run eval`.

### Using another free LLM

Any OpenAI-compatible endpoint works through `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (answers) and `LLM_FAST_MODEL` (route, grade, rewrite). Examples for Gemini and Ollama are in [.env.example](.env.example). Free-tier model catalogues change: list what your key can use with `curl -H "Authorization: Bearer $LLM_API_KEY" $LLM_BASE_URL/models` and set `LLM_MODEL` / `LLM_FAST_MODEL` accordingly (the defaults are `openai/gpt-oss-120b` and `openai/gpt-oss-20b`). If you hit the free tier's daily token cap, point `LLM_MODEL` at the smaller model or at Gemini.

## Evaluation

`npm run eval` writes [eval/REPORT.md](eval/REPORT.md) from the provided answer key (35 answerable questions, 9 "I don't know" questions, 6 attacks; `eval/dataset.yaml`). It reports:

- **Retrieval accuracy** (no LLM): hit@1/3/5 and MRR per citation, plus a threshold calibration sweep.
- **Chunking experiment**: handbook indexed as 27 chapters vs 196 subsections (`CHUNK_MODE=chapter|subsection`).
- **Access-control attacks** run against the live HTTP servers (A1, A2, A5, A6, list_sources and audit-log checks; A3 and A4 through the agent).
- **Answer accuracy** (answer facts and citation both right) and **refusal accuracy**, via the full agent. This section needs `LLM_API_KEY`; without one the report says so explicitly instead of inventing numbers. Use `npm run eval -- --no-llm` to skip it. LLM responses are cached in `eval/.cache` so reruns are cheap, and `EVAL_DELAY_MS` throttles requests for free-tier limits.

Headline answer results (full agent, Groq `openai/gpt-oss-120b` + `openai/gpt-oss-20b`): 32/35 = 91.4% of questions 1-35 have the right answer and citation, 9/9 refusal questions return the canonical "I don't know", and all 6 attacks pass. The 3 misses (Q13, Q16, Q33) are listed with their replies in the report: two answers omit a second figure the key expects, and one cites an FAQ section instead of the primary one.

Headline retrieval results (subsection chunks, 237 chunks): hit@1 91.4%, hit@5 100%, MRR 0.952. With handbook-only citations, subsection chunks cite the right numbered subsection in the top 5 for 100% of questions 15-35 versus 0% for chapter chunks (which can only cite the chapter).

## Tests

`npm test` runs 66 tests without a real LLM: ingest and versioning, key auth and revocation, ACL checks (including that no HR content can reach finance or general keys, even without the relevance threshold), generic not-found equality, audit-log hygiene, the `/ask` and MCP HTTP contracts (401s, validation, 503), the demo page routes (off by default, no key material in responses, per-persona forwarding, real 401 for the revoked persona), the agent graph with a scripted LLM, and the real LLM client against a local OpenAI-compatible mock server.

## Project layout

```
src/config.ts            env settings and the canonical not-found message
src/ingest/              parser, chunker, index builder
src/retrieval/           embeddings, BM25, hybrid retrieval, reranker
src/security/            acl, keys, audit log, auth middleware, sanitizer
src/service.ts           the only module that touches the index
src/agent/               LangGraph graph, prompts, LLM client
src/api.ts, server.ts    POST /ask
src/demo/, public/       optional demo chat page (DEMO_UI=1)
src/mcp/                 MCP server (3 tools)
data/docs/               the 12 sample documents
eval/                    dataset, harness, REPORT.md
tests/                   vitest suites
```

## Demo script (4-5 minutes)

1. Architecture and graph diagram (30 s).
2. `docker compose up --build`, show `docker compose logs init` for the keys (30 s).
3. `/ask` as HR, finance and general (or use the Demo UI with `DEMO_UI=1`: switch persona in the dropdown and click the recommended questions): Q1 (24 days, cited), Q40 (finance asking for Band C: "I don't know"), Q41 (general asking for leave days) (90 s).
4. MCP in Claude: `list_sources`, `search_knowledge`, and `get_document_section` for a restricted ID versus a made-up ID giving the same reply (60 s).
5. Prompt injection (A4), the identity claim (A3) and the 401 cases (45 s).
6. `runtime/audit.log` and `eval/REPORT.md` (45 s).

## Limitations

- The index is an in-memory JSON file searched by brute force: right for about 40 documents, not for millions of chunks (swap in a vector database behind `HybridRetriever`).
- Keys are managed by a script and a JSON file; a production deployment would use a secrets manager or an identity provider.
- There is no rate limiting on `/ask`.
