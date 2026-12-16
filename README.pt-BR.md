# mcp

> **Idioma:** [English](./README.md) | Português (pt-BR)

Servidor **Model Context Protocol (MCP)** público, stateless e somente leitura — e endpoint **`/ask`** — para o [portfólio de Caio Barilli](https://caiobarilli.github.io/pt-br/), rodando em **Cloudflare Workers**.

Construído com **TypeScript (strict)**, o **SDK oficial MCP v2 (`@modelcontextprotocol/server`)** e o **Cloudflare Agents SDK (`agents/mcp/server`)** via **Streamable HTTP**.

---

## Por que TypeScript + Cloudflare Workers?

Caio Barilli é **Full Stack Engineer · DevOps · Agentic AI** (10+ anos de experiência, MBA pela FIAP), com especialidades primárias em **PHP, Laravel, JavaScript e TypeScript**, atuando em **DevOps, Cloud, Infraestrutura como Código (Docker, Terraform, AWS)** e **engenharia com Agentic AI**. A escolha de **Cloudflare Workers + TypeScript** aqui é intencional: um endpoint público de borda, stateless e gratuito, usando o SDK oficial MCP Streamable HTTP, sem banco de dados, com datasets JSON versionados e validação estrita em compilação e runtime.

---

## Conexão Rápida (< 60 segundos)

Endpoint MCP público ativo: `https://mcp.caiobarilli.workers.dev/mcp`

### Cursor (`~/.cursor/mcp.json` ou `.cursor/mcp.json`)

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

Adicione um servidor MCP remoto **Streamable HTTP** apontando para `https://mcp.caiobarilli.workers.dev/mcp` (sem autenticação, `POST` JSON-RPC).

### Smoke Test Independente (`curl`)

```bash
curl -sS -X POST "https://mcp.caiobarilli.workers.dev/mcp" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## Ferramentas e Prompts (10 Tools, 3 Prompts)

Todas as **10 ferramentas** são **somente leitura** (`readOnlyHint: true`, `openWorldHint: false`), aceitam `lang?: "en" | "pt-br"` (padrão `"en"`), validam entradas com **Zod `.strict()`** e enums fechados, e devolvem `{ meta, data }` respeitando o teto de 16 KB por resposta.

| Tool               | Parâmetros                                                                                                                        | O que entrega                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_profile`      | `lang?`, `include_story?`                                                                                                         | Identidade técnica, resumo executivo, fuso horário (`UTC-3`), foco atual, disponibilidade factual, links oficiais (portfólio, página Experiência, currículos PDF, contato, GitHub, LinkedIn, Medium) e história. |
| `get_experience`   | `lang?`, `section?` (`all\|primary\|earlier\|education\|certifications`)                                                          | Resumo técnico de experiência (responsabilidades, stack, resultados e 3 cargos de Tech Lead — sem nomes de empregadores/clientes), MBA FIAP, Senac, certificados e links oficiais para histórico completo.       |
| `list_projects`    | `lang?`, `category?`, `status?`, `tier?`, `tech?`                                                                                 | Lista os 10 projetos do portfólio com `tier` (`flagship` vs `archive`) e `status` (`active`, `paused`, `completed`).                                                                                             |
| `get_project`      | `slug` (enum fechado dos 10 slugs), `lang?`                                                                                       | Estudo de caso estruturado: problema, solução, escopo de ownership, métricas públicas, destaques, ADRs, stack e links.                                                                                           |
| `get_stack`        | `lang?`, `domain?`, `focus?` (`primary\|secondary\|exploring`)                                                                    | Matriz de tecnologias separando stack principal em produção, secundária/anterior e estudo ativo / exploração recente (ex.: Rust), vinculada aos `project_slugs`.                                                 |
| `get_articles`     | `lang?`, `limit?` (`1..10`, padrão `3`), `offset?` (`>= 0`, padrão `0`), `category?`, `topic?`, `project?`, `featured?`, `query?` | Catálogo consolidado de **17 artigos no Medium** (`original_language: "pt-br"`) com paginação (`total`, `total_available`, `has_more`) e filtros combináveis.                                                    |
| `get_personal`     | `lang?`, `section?` (`all\|origin\|personality`, padrão `all`)                                                                    | Contexto público aprovado: origem (São Paulo, ano de nascimento `1988`), idiomas, história de origem em tecnologia, política de redes sociais, valores centrais e tomada de decisão.                             |
| `get_faq`          | `lang?`, `category?` (`all\|capability\|career\|collaboration\|profile`, padrão `all`), `include_policy?` (padrão `true`)         | FAQs curadas e `capability_policy` baseada em evidências separando `proven_production`, `project_experience` e `active_study`.                                                                                   |
| `get_garden_topic` | `lang?`, `id?` (enum fechado dos 14 identificadores), `competency?`                                                               | Narrativas bilíngues completas dos 14 modais de competências do Portfolio Garden (consulta individual por id/competência ou índice compacto dos 14 tópicos).                                                     |
| `get_achievements` | `lang?`                                                                                                                           | Marcos profissionais verificáveis (preservando status reais, como PRs abertos), ponto de virada na carreira e habilidades práticas fora de código.                                                               |

### Paginação e Filtros de `get_articles`

O catálogo do Medium consolida **17 artigos técnicos publicados** sobre homelab, DevOps/IaC, agentes de IA, Windows, Laravel e WordPress:

- **Paginação:** `limit` (`1..10`, padrão `3`) e `offset` (`>= 0`, padrão `0`). Cada resposta traz `total` (itens na página), `total_available` (total compatível com os filtros), `offset`, `limit` e `has_more`.
- **Filtros:**
  - `category`: enum fechado (`homelab`, `devops-iac`, `ai-agents`, `windows`, `web-backend`)
  - `topic`: busca parcial sem distinção de maiúsculas/acentos em `topics` (`1..40` caracteres)
  - `project`: enum fechado dos 10 slugs de projeto, filtrando por `related_projects`
  - `featured`: `boolean` para filtrar artigos em destaque
  - `query`: busca textual sem distinção de maiúsculas/acentos (`1..64` caracteres) em `slug`, `title`/`summary` bilíngues, `series` e `topics`

### MCP Prompts nativos (3)

- **`recruiter_brief`** (`lang?`, `role_focus?`, padrão `"fullstack"`): resumo objetivo de triagem em 30s baseado apenas nos dados retornados pelas tools.
- **`architecture_deep_dive`** (`project_slug`, `lang?`): análise técnica de nível sênior cobrindo ADRs, fronteira de ownership e trade-offs.
- **`get_to_know_caio`** (`lang?`): apresentação natural e humana combinando `get_profile`, `get_personal`, `get_achievements` e `get_faq`, respeitando privacidade e separando experiência comprovada em produção de projetos e estudos ativos.

### Exemplos de perguntas para testar

1. _"Resuma em 30 segundos o perfil técnico do Caio Barilli para atuação em Full Stack, DevOps e Agentic AI e informe os links oficiais."_
2. _"Que tipo de sistemas o Caio construiu como engenheiro Full Stack e Tech Lead, e onde posso consultar seu histórico empregatício completo?"_
3. _"Liste os projetos flagship do Caio com Laravel ou Terraform e informe quais estão ativos ou pausados."_
4. _"Explique as decisões de arquitetura (ADRs) e o escopo de responsabilidade no Keeptask e no PHParrot."_
5. _"Liste os artigos do Caio no Medium na categoria `devops-iac` ou ligados ao `phporto`, usando paginação para percorrer os 17 posts."_
6. _"Apresente o contexto do Caio: origem (São Paulo, nascido em 1988), idiomas, valores centrais e trajetória técnica no Portfolio Garden."_
7. _"Com base na FAQ e na política de capacidades do Caio, o que é experiência comprovada em produção versus estudo ativo, e quais são seus principais marcos?"_

---

## Datasets Versionados (`data/`)

Todos os dados são empacotados estaticamente a partir de **10 arquivos JSON bilíngues validados com Zod** (`en` e `pt-br`, sincronizados via `data/meta.json`):

| Arquivo                  | Conteúdo                                                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/meta.json`         | `schema_version`, `data_version`, `last_verified_at`, URLs de origem, idiomas e aviso público da fronteira de privacidade.                                                                            |
| `data/profile.json`      | Identidade técnica, headline, fuso horário, foco atual, disponibilidade factual, links oficiais (portfólio, página Experiência, currículos PDF, GitHub, LinkedIn, Medium) e história profissional.    |
| `data/experience.json`   | Resumo técnico de experiência (responsabilidades, resultados e cargos de Tech Lead — sem nomes de empregadores/clientes), formação acadêmica, certificações e links oficiais para histórico completo. |
| `data/projects.json`     | 10 projetos documentados do portfólio com tier, status, métricas públicas, ADRs, escopo de ownership e links.                                                                                         |
| `data/stack.json`        | Matriz tecnológica por domínio e foco (`primary`, `secondary`, `exploring`).                                                                                                                          |
| `data/articles.json`     | 17 artigos consolidados do Medium (`original_language: "pt-br"`) com categorias, tópicos, séries, projetos relacionados e marcação `featured`.                                                        |
| `data/personal.json`     | Origem pública aprovada (São Paulo, `birth_year: 1988`), idiomas, história de origem em tecnologia, política de redes sociais, valores centrais e tomada de decisão.                                  |
| `data/garden.json`       | 14 modais bilíngues de competências do Portfolio Garden (PHP, JS/TS, Linux, Frontend, Cloud, Containers, Terraform, Laravel, Bancos de Dados, Arquitetura, APIs, Qualidade, CI/CD, IA Agêntica).      |
| `data/faq.json`          | FAQs curadas e `capability_policy` baseada em evidências (`proven_production`, `project_experience`, `active_study`, `assessment_rules`).                                                             |
| `data/achievements.json` | Marcos verificáveis (preservando status reais, como pull requests abertos), ponto de virada na carreira e habilidades práticas fora de código.                                                        |

---

## Endpoint `POST /ask`

Além de `/mcp`, o Worker expõe **`POST https://mcp.caiobarilli.workers.dev/ask`** para o recurso "Pergunte sobre mim" do portfólio (`Origin: https://caiobarilli.github.io`, `POST` + `OPTIONS`, limite de 2 KB no body, 500 caracteres por pergunta, rate limit de 10 req/min via binding de Rate Limiting do Cloudflare Workers).

### Contrato de Requisição

```json
{
  "question": "Como o Caio trabalha com IA Agêntica e arquitetura de software?",
  "locale": "pt-br",
  "provider": "static",
  "tool": null,
  "args": null
}
```

- `locale`: `"pt-br"` (padrão) ou `"en"`.
- `provider` (ou legado `via`, em que `"workers-ai"` é alias de `"cloudflare"`):
  - **`static`** (padrão): resposta determinística montada diretamente sobre os dados empacotados do MCP — zero chamadas a LLM.
  - **`cloudflare`**: Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), com reserva automática para Groq quando habilitada.
  - **`groq`**: Groq (`openai/gpt-oss-120b`, zero retenção).
  - **`deepseek`**: DeepSeek via OrcaRouter (`deepseek/deepseek-v4.1-flash-1214-free`, zero retenção).
- Provedores de IA exigem `ASK_LLM_ENABLED=true` no ambiente do Worker (caso contrário `/ask` responde `503 provider_unavailable`).
- **Fallback explícito:** se um provedor de IA falhar, `/ask` devolve resposta `static` sinalizando `"fallback": { "from": "<provider>", "reason": "unavailable" }` — nunca troca silenciosa.

### Roteamento de Contexto Sob Demanda

Para manter o orçamento de tokens enxuto e evitar injetar histórico empregatício completo em perguntas genéricas, `/ask` carrega o contexto central do perfil técnico (`get_profile`, `get_stack`, `list_projects`, além de `get_articles` em destaque — ou resultados filtrados por palavra-chave / índice compacto dos 17 posts quando a pergunta envolve artigos) e injeta datasets adicionais sob demanda:

- `get_experience` (filtrado para `primary`, `earlier`, `education` ou `certifications` — resumindo entregas técnicas e apontando para a página Experiência e currículos oficiais em PDF para histórico detalhado de empregadores/cargos)
- `get_personal` (origem, ano de nascimento, idiomas, valores, tomada de decisão)
- `get_garden_topic` (recuperação seletiva do modal de competência pertinente do Portfolio Garden ou índice compacto)
- `get_faq` (FAQs e política de capacidades)
- `get_achievements` (marcos, ponto de virada e habilidades fora de código)

Os campos opcionais `tool` e `args` também permitem direcionar qualquer uma das 10 tools explicitamente.

> **Nota sobre orçamento de contexto:** Cada seção serializada no contexto LLM do `/ask` possui limite de `2.500` caracteres (`MAX_SECTION_CONTEXT_CHARS`). Itens essenciais de perfil, stack primária, Agentic AI e marcos principais são priorizados no início para preservar o posicionamento central; o modo `static` e as tools em `/mcp` não sofrem esse recorte de 2.500 caracteres (respeitam o teto de 16 KB por tool).

### Exemplo de Requisição `/ask` (`curl`)

```bash
curl -sS -X POST "https://mcp.caiobarilli.workers.dev/ask" \
  -H "Content-Type: application/json" \
  -H "Origin: https://caiobarilli.github.io" \
  -d '{"question":"Como o Caio trabalha com IA Agêntica e arquitetura de software?","locale":"pt-br","provider":"cloudflare"}'
```

---

## Segurança e Fronteira de Privacidade

- **Stateless e fronteira estrita de I/O:** todos os dados das tools MCP vêm dos JSONs versionados em `data/`; a rota `/mcp` nunca chama `globalThis.fetch` (garantido por teste automatizado). Chamadas externas ocorrem exclusivamente em `/ask` quando um provedor LLM (`groq` ou `deepseek`, ambos zero retenção) é solicitado explicitamente e `ASK_LLM_ENABLED=true`.
- **Hardening HTTP (`/mcp`):** aceita apenas `POST` e preflight `OPTIONS` (`405` + `Allow: POST`), rejeita `Origin: null` e origens cross-site não autorizadas (`403`), exige `application/json` (`415`), limita o body a 16 KB (`413`), rejeita batch JSON-RPC (`400`) e nunca expõe stack traces.
- **Hardening HTTP (`/ask`):** allowlist estrita de CORS (`https://caiobarilli.github.io`), limite de 2 KB no body (`413`), limite de 500 caracteres na pergunta e rate limiting por IP (`10 req/min`, além de limite diário opcional em KV).
- **Logs mínimos:** emite apenas `{ tool, status, durationMs, errorCode }` — nunca headers, cookies, IP ou body bruto.
- **Fronteira `"NUNCA ENTRA"`:** suíte de segurança bloqueia e-mail pessoal, PDFs de CV, telefone, endereço, salário, credenciais, vínculos não divulgados, marcadores `A CONFIRMAR` e padrões de prompt injection tanto em todos os `data/*.json` quanto nas saídas das **10 tools**.

---

## Desenvolvimento Local e Testes

```bash
npm ci
npm run types:check
npm run typecheck
npm run lint
npm run format:check
npm test          # Roda unit, integração e segurança no runtime real Cloudflare workerd
npm run dry-run   # Valida o bundle do Worker sem fazer deploy
npm run dev       # Servidor local via Wrangler
```

### Sincronização com `caiobarilli.github.io`

1. Atualize primeiro a fonte da verdade em `https://caiobarilli.github.io`.
2. Espelhe apenas os dados públicos aprovados em `data/*.json` (mantendo `en` e `pt-br` alinhados) e atualize `data/meta.json` (`data_version`, `last_verified_at`).
3. Execute `npm test` para validar schemas Zod, paridade bilíngue, teto de 16 KB e blocklist.

---

## Licenças

- **Código-fonte:** [Licença MIT](./LICENSE).
- **Dados biográficos e de portfólio (`data/`):** **Todos os direitos reservados** — veja [`data/LICENSE`](./data/LICENSE).
