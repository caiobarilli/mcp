import { z } from "zod";
import { emitMinimalLog } from "./logger.js";
import { getPortfolioData } from "../data/loader.js";
import { pickLocale } from "../data/localize.js";
import type { GardenTopicId, Locale } from "../data/schemas.js";
import { GetAchievementsInputSchema, handleGetAchievements } from "../tools/get-achievements.js";
import { GetArticlesInputSchema } from "../tools/get-articles.js";
import { GetExperienceInputSchema } from "../tools/get-experience.js";
import { GetFaqInputSchema, handleGetFaq } from "../tools/get-faq.js";
import { GetGardenTopicInputSchema, handleGetGardenTopic } from "../tools/get-garden-topic.js";
import { GetPersonalInputSchema, handleGetPersonal } from "../tools/get-personal.js";
import { GetProfileInputSchema } from "../tools/get-profile.js";
import { GetStackInputSchema } from "../tools/get-stack.js";
import { handleGetProject, GetProjectInputSchema } from "../tools/get-project.js";
import { ListProjectsInputSchema } from "../tools/list-projects.js";
import { handleGetArticles, handleGetArticlesCompactIndex } from "../tools/get-articles.js";
import { handleGetExperience } from "../tools/get-experience.js";
import { handleGetProfile } from "../tools/get-profile.js";
import { handleGetStack } from "../tools/get-stack.js";
import { handleListProjects } from "../tools/list-projects.js";

/**
 * POST /ask — V2 "Pergunte sobre mim" answer endpoint.
 *
 * Visual/behavioral contract (Maintainer decision, 26/11/2026):
 * - Default path is static/deterministic (--via=static): V1 data, zero LLM.
 * - LLM providers: Cloudflare Workers AI (binding, main) then Groq
 *   openai/gpt-oss-120b (reserve). Zero-retention providers only.
 * - Final fallback is always the static answer, and every fallback is
 *   communicated in the response (never a silent provider swap).
 * - GEMINI_API_KEY is deliberately NOT part of this endpoint (cut by
 *   Maintainer decision: data retention / EEA restrictions on the free tier).
 */

const ALLOWED_ORIGIN = "https://caiobarilli.github.io";
const LOCAL_DEV_ORIGINS = new Set(["http://127.0.0.1:3000", "http://localhost:3000"]);
const MAX_ASK_BODY_BYTES = 2_048;
const MAX_QUESTION_CHARS = 500;
const RATE_LIMIT_MINUTE = 10;
const RATE_LIMIT_DAY = 100;
const LLM_TIMEOUT_MS = 15_000;
const WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const ORCAROUTER_URL = "https://api.orcarouter.ai/v1/chat/completions";
const ORCAROUTER_ALLOWED_MODEL = "deepseek/deepseek-v4.1-flash-1214-free";

type RateLimitBinding = { limit({ key }: { key: string }): Promise<{ success: boolean }> };
type KvBinding = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
};
type WorkersAiBinding = {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
};

export type AskEnv = {
  ASK_LLM_ENABLED?: string;
  ASK_DISABLE_RESERVE?: string;
  ASK_DEV_ALLOW_LOCALHOST?: string;
  GROQ_API_KEY?: string;
  ORCAROUTER_API_KEY?: string;
  ORCAROUTER_MODEL?: string;
  AI?: WorkersAiBinding;
  ASK_RATE_LIMIT_MINUTE?: RateLimitBinding;
  ASK_RATE_LIMIT_DAY?: KvBinding;
};

/* Provider ids follow the frontend vocabulary (providers.ts): the Workers AI
   binding is exposed as "cloudflare". "workers-ai" stays accepted on "via"
   as a legacy alias. */
type AskProvider = "static" | "cloudflare" | "groq" | "deepseek";

const PROVIDER_ENUM = ["static", "cloudflare", "groq", "deepseek"] as const;

const VIA_ENUM = ["static", "workers-ai", "cloudflare", "groq", "deepseek"] as const;

const AskBodySchema = z
  .object({
    question: z.string().min(1).max(MAX_QUESTION_CHARS),
    locale: z.enum(["pt-br", "en"]).default("pt-br"),
    via: z.enum(VIA_ENUM).optional(),
    provider: z.enum(PROVIDER_ENUM).optional(),
    tool: z.string().max(64).nullable().optional(),
    args: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict();

type AskBody = z.infer<typeof AskBodySchema>;
type AskLocale = AskBody["locale"];

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function resolveAllowedOrigin(request: Request, env?: AskEnv): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return null;
  }
  if (origin === ALLOWED_ORIGIN) {
    return origin;
  }
  const allowLocalDev =
    env?.ASK_DEV_ALLOW_LOCALHOST === "true" || env?.ASK_DEV_ALLOW_LOCALHOST === "1";
  if (allowLocalDev && LOCAL_DEV_ORIGINS.has(origin)) {
    return origin;
  }
  return null;
}

function json(status: number, body: unknown, allowedOrigin: string | null): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (allowedOrigin !== null) {
    Object.assign(headers, corsHeaders(allowedOrigin));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function handleAskPreflight(request: Request, env?: AskEnv): Response {
  const allowedOrigin = resolveAllowedOrigin(request, env);
  return new Response(null, {
    status: allowedOrigin !== null ? 204 : 403,
    headers: allowedOrigin !== null ? corsHeaders(allowedOrigin) : { Vary: "Origin" },
  });
}

function clientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

const minuteCounters = new Map<string, { windowStart: number; count: number }>();

async function rateLimited(request: Request, env: AskEnv, ip: string): Promise<boolean> {
  // Minute cap: native rate-limit binding when bound, in-isolate fallback otherwise.
  if (env.ASK_RATE_LIMIT_MINUTE) {
    const result = await env.ASK_RATE_LIMIT_MINUTE.limit({ key: ip });
    if (!result.success) {
      return true;
    }
  } else {
    const now = Date.now();
    const entry = minuteCounters.get(ip);
    if (!entry || now - entry.windowStart >= 60_000) {
      minuteCounters.set(ip, { windowStart: now, count: 1 });
    } else if (entry.count >= RATE_LIMIT_MINUTE) {
      return true;
    } else {
      entry.count += 1;
    }
  }

  // Daily cap (100/day): KV counter when bound; no fallback quota without it —
  // an isolate-local map cannot be trusted for a day-long window, so the cap is
  // enforced by the minute limiter only until the KV binding exists.
  if (env.ASK_RATE_LIMIT_DAY) {
    const dayKey = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const key = `ask:${ip}:${dayKey}`;
    const current = Number((await env.ASK_RATE_LIMIT_DAY.get(key)) ?? "0");
    if (current >= RATE_LIMIT_DAY) {
      return true;
    }
    await env.ASK_RATE_LIMIT_DAY.put(key, String(current + 1), {
      expirationTtl: 90_000,
    });
  }
  return false;
}

type ArticlesSectionData =
  ReturnType<typeof handleGetArticles> | ReturnType<typeof handleGetArticlesCompactIndex>;

type Section =
  | { tool: "get_profile"; data: ReturnType<typeof handleGetProfile> }
  | { tool: "get_experience"; data: ReturnType<typeof handleGetExperience> }
  | { tool: "get_stack"; data: ReturnType<typeof handleGetStack> }
  | { tool: "list_projects"; data: ReturnType<typeof handleListProjects> }
  | { tool: "get_articles"; data: ArticlesSectionData }
  | { tool: "get_project"; data: ReturnType<typeof handleGetProject> }
  | { tool: "get_personal"; data: ReturnType<typeof handleGetPersonal> }
  | { tool: "get_faq"; data: ReturnType<typeof handleGetFaq> }
  | {
      tool: "get_garden_topic";
      data: ReturnType<typeof handleGetGardenTopic>;
      explicitGarden?: boolean;
    }
  | { tool: "get_achievements"; data: ReturnType<typeof handleGetAchievements> };

type SectionTool = Section["tool"];

const TOOL_ROUTES: Record<SectionTool, (input: unknown) => Section> = {
  get_profile: (input) => ({
    tool: "get_profile",
    data: handleGetProfile(GetProfileInputSchema.parse(input)),
  }),
  get_experience: (input) => ({
    tool: "get_experience",
    data: handleGetExperience(GetExperienceInputSchema.parse(input)),
  }),
  get_stack: (input) => ({
    tool: "get_stack",
    data: handleGetStack(GetStackInputSchema.parse(input)),
  }),
  list_projects: (input) => ({
    tool: "list_projects",
    data: handleListProjects(ListProjectsInputSchema.parse(input)),
  }),
  get_articles: (input) => ({
    tool: "get_articles",
    data: handleGetArticles(GetArticlesInputSchema.parse(input)),
  }),
  get_project: (input) => ({
    tool: "get_project",
    data: handleGetProject(GetProjectInputSchema.parse(input)),
  }),
  get_personal: (input) => ({
    tool: "get_personal",
    data: handleGetPersonal(GetPersonalInputSchema.parse(input)),
  }),
  get_faq: (input) => ({
    tool: "get_faq",
    data: handleGetFaq(GetFaqInputSchema.parse(input)),
  }),
  get_garden_topic: (input) => ({
    tool: "get_garden_topic",
    data: handleGetGardenTopic(GetGardenTopicInputSchema.parse(input)),
  }),
  get_achievements: (input) => ({
    tool: "get_achievements",
    data: handleGetAchievements(GetAchievementsInputSchema.parse(input)),
  }),
};

function isSectionTool(tool: string): tool is SectionTool {
  return tool in TOOL_ROUTES;
}

function targetSection(
  lang: Locale,
  tool: string | null | undefined,
  rawArgs: unknown,
): Section | null {
  if (!tool || typeof tool !== "string" || !isSectionTool(tool)) {
    return null;
  }
  const args = { ...(typeof rawArgs === "object" && rawArgs !== null ? rawArgs : {}), lang };
  const route = TOOL_ROUTES[tool];
  try {
    return route(args);
  } catch {
    return null;
  }
}

const ARTICLE_QUERY_STOPWORDS = new Set([
  "artigo",
  "artigos",
  "article",
  "articles",
  "medium",
  "texto",
  "textos",
  "post",
  "posts",
  "caio",
  "barilli",
  "quais",
  "qual",
  "todos",
  "todas",
  "lista",
  "listar",
  "publicou",
  "publicados",
  "escreveu",
  "sobre",
  "voce",
  "seus",
  "suas",
  "what",
  "which",
  "all",
  "list",
  "wrote",
  "written",
  "published",
  "about",
  "your",
  "the",
  "for",
  "and",
  "com",
  "que",
  "uma",
  "uns",
  "dos",
  "das",
  "nos",
  "nas",
  "como",
  "mais",
  "tem",
]);

function extractArticleKeywords(question: string): string[] {
  return question
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9.+-]+/)
    .filter((token) => token.length >= 3 && !ARTICLE_QUERY_STOPWORDS.has(token));
}

function selectArticlesForAsk(lang: Locale, question?: string): ArticlesSectionData {
  if (!question) {
    return handleGetArticles({ lang, limit: 3, offset: 0, featured: true });
  }
  const mentionsArticles =
    /artigo|article|medium|post/i.test(question) ||
    (!isExplicitGardenQuery(question) && /\btextos?\b/i.test(question));
  if (!mentionsArticles) {
    return handleGetArticles({ lang, limit: 3, offset: 0, featured: true });
  }

  const keywords = extractArticleKeywords(question);
  for (const keyword of keywords) {
    const matched = handleGetArticles({
      lang,
      limit: 4,
      offset: 0,
      query: keyword.slice(0, 64),
    });
    if (matched.data.total_available > 0 && matched.data.total_available <= 4) {
      return matched;
    }
  }

  return handleGetArticlesCompactIndex(lang);
}

function detectSpecificFaqTag(question: string): string | null {
  if (isExplicitGardenQuery(question)) {
    return null;
  }
  if (/\blarust\b/i.test(question)) {
    return "larust-piano";
  }
  if (
    /qualidade d[eo] software|software quality|garante a qualidade|ensure.*quality/i.test(question)
  ) {
    return "software-quality";
  }
  if (
    /computa[cç][aã]o em nuvem|cloud computing|infraestrutura.*(nuvem|cloud)|infrastructure.*cloud|experi[eê]ncia.*(infraestrutura|cloud)/i.test(
      question,
    )
  ) {
    return "cloud-infrastructure";
  }
  if (/\bagentes? de ia\b|\bai agents?\b/i.test(question)) {
    return "agentic-ai";
  }
  if (
    /\bopen-?\s*source\b/i.test(question) &&
    /\b(projeto|projetos|project|projects|possui|have|particip\w*|contribui\w*)\b/i.test(question)
  ) {
    return "open-source";
  }
  if (/\b(e-?commerce|loja virtual|online store)\b/i.test(question)) {
    return "ecommerce";
  }
  if (/\b(quais projetos.*particip\w*|what projects.*involved)\b/i.test(question)) {
    return "project-participation";
  }
  return null;
}

function onDemandPersonalSections(lang: Locale, question?: string): Section[] {
  if (!question) {
    return [];
  }
  const extra: Section[] = [];
  if (
    /pessoal|personal|origem|origin|\bidiomas?\b|spoken language|valor|value|personalidade|personality/i.test(
      question,
    )
  ) {
    extra.push({ tool: "get_personal", data: handleGetPersonal({ lang, section: "all" }) });
  }
  const specificFaqTag = detectSpecificFaqTag(question);
  if (specificFaqTag !== null) {
    extra.push({
      tool: "get_faq",
      data: handleGetFaq({ lang, category: "all", tag: specificFaqTag, include_policy: false }),
    });
  } else if (
    /faq|consegue entregar|deliver|capacidade|capability|certifica[cç]|estuda|study|redes sociais|social media|agentic|agentes?|ai agents?|orquestra|orchestrat|swarm|neon|hydrogen|antigravity|opendesign|litellm|finops|context engineering|engenharia de contexto|guardrail|arquitetura|architecture|clean architecture|solid|ddd|tdd|devsecops|playwright|wcag|acessibilidade|accessibility|lakehouse|dbt|trino|oportunidade|opportunit|disponib|availab|vaga|role|open.?source|e-?commerce|larust|particip|involved|qualidade|quality|infraestrutura|infrastructure|cloud|nuvem/i.test(
      question,
    )
  ) {
    extra.push({
      tool: "get_faq",
      data: handleGetFaq({ lang, category: "all", include_policy: true }),
    });
  }
  if (
    /conquista|achievement|marco|milestone|virada|turning point|curiosidade|open.?source|hermes|pagar\.?me|portfolio garden|larust|wordcamp|php day|laravel day|comunidade|community/i.test(
      question,
    )
  ) {
    extra.push({ tool: "get_achievements", data: handleGetAchievements({ lang }) });
  }
  return extra;
}

function onDemandExperienceSection(lang: Locale, question?: string): Section[] {
  if (!question) {
    return [];
  }
  if (
    /\b(mba|fiap|senac|forma[cç][aã]o|gradua[cç][aã]o|education|educational|degree|academ)/i.test(
      question,
    )
  ) {
    return [{ tool: "get_experience", data: handleGetExperience({ lang, section: "education" }) }];
  }
  if (/certifica[cç]|certificado|certification|curso|course/i.test(question)) {
    return [
      { tool: "get_experience", data: handleGetExperience({ lang, section: "certifications" }) },
    ];
  }
  if (/tech lead|l[ií]der t[eé]cnic|anterior|earlier/i.test(question)) {
    return [{ tool: "get_experience", data: handleGetExperience({ lang, section: "earlier" }) }];
  }
  if (
    /experi[eê]ncia|experience|carreira|career|trajet[oó]ria|trajectory|empreg|trabalh|empresa|company|companies|employer|cliente|client|cargo|curr[ií]culo|\bcv\b|r[eé]sum[eé]|hist[oó]rico|history/i.test(
      question,
    )
  ) {
    return [{ tool: "get_experience", data: handleGetExperience({ lang, section: "primary" }) }];
  }
  return [];
}

const EXPLICIT_GARDEN_PLANT_MATCHERS: { id: GardenTopicId; match: RegExp }[] = [
  { id: "jiboia", match: /\bjiboia\b|\bpothos\b/i },
  { id: "bromelia", match: /\bbrom[eé]lia\b|\bbromeliad\b/i },
  { id: "morango", match: /\bmorango\b|\bmorangueiro\b|\bstrawberry\b/i },
  { id: "bordo", match: /\bcoleus\s+bord[oô]\b|\bburgundy\s+coleus\b|\bbord[oô]\b/i },
  { id: "monstera", match: /\bmonstera\b|\bcostela-de-ad[aã]o\b/i },
  { id: "oregano", match: /\bor[eé]gano\b/i },
  { id: "salvia", match: /\bs[aá]lvia\b|\bsage\b(?!\s*(?:11|theme|acorn))/i },
  { id: "espada", match: /\bespada-de-s[aã]o-jorge\b|\bespada\b|\bsnake\s+plant\b/i },
  { id: "coleus", match: /\bcoleus\s+azul\b|\bblue\s+coleus\b|\bcoleus\b/i },
  { id: "tomate", match: /\btomate-cereja\b|\btomate\b|\bcherry\s+tomato\b|\btomato\b/i },
  { id: "orquidea", match: /\borqu[ií]dea\b|\borchid\b/i },
  { id: "rosa", match: /\brosa\s+do\s+deserto\b|\bdesert\s+rose\b/i },
  { id: "girassol", match: /\bgirassol\b|\bsunflower\b/i },
  { id: "lavanda", match: /\blavanda\b|\blavender\b/i },
];

const TECHNICAL_GARDEN_REFERENCE_MATCHERS: { id: GardenTopicId; match: RegExp }[] = [
  {
    id: "jiboia",
    match:
      /litellm|finops|context engineering|engenharia de contexto|agent harness|orquestrador|executor|maintainer|workflow[s]? ag[eê]ntic|agentic workflow/i,
  },
  {
    id: "bromelia",
    match:
      /terraform|\bhcl\b|infraestrutura como c[oó]digo|infrastructure as code|\biac\b|estado remoto|remote state/i,
  },
  {
    id: "morango",
    match: /laravel rust|larust|taylor otwell|nuno maduro|laravel day|\blaravel\b|eloquent/i,
  },
  {
    id: "bordo",
    match:
      /banco[s]? de dados|database[s]?|caching|\bcache\b|mariadb|postgresql|mongodb|sqlite|sql server|\bredis\b|horizon|lakehouse|medallion|\bdbt\b|trino|minio|prefect|c\.?\s*j\.?\s*date|impacta/i,
  },
  {
    id: "monstera",
    match:
      /arquitetura de software|software architecture|clean code|clean architecture|rodrigo branas|\bsolid\b|\bddd\b|\bcqrs\b|event sourcing|design pattern|\bsoap\b|agentes? de ia|ai agents?/i,
  },
  {
    id: "oregano",
    match:
      /\bapi[s]?\b|webhook|websocket|graphql|sanctum|\bhmac\b|zapier|google calendar|reverb|pagar\.?me|integra[cç][oõa][eã]?s?/i,
  },
  {
    id: "salvia",
    match:
      /qualidade de software|software quality|qualidade do software|quality of the software|phpunit|\bpest\b|phpstan|larastan|php-cs-fixer|plopjs|husky|lint-staged|testing library|boilerplate|testes? automatizad/i,
  },
  {
    id: "espada",
    match:
      /ci\/cd|\bcicd\b|devsecops|devops|observabil|jenkins|gitlab|github actions|azure web app|trivy|\bsbom\b/i,
  },
  {
    id: "coleus",
    match: /container|conteiner|docker|orquestra[cç][aã]o|orchestration|hyper-v|whisper|digest/i,
  },
  {
    id: "tomate",
    match:
      /cloud computing|computa[cç][aã]o em nuvem|virtualiza[cç][aã]o|virtualization|vmware|hypervisor|nuvem|\bcloud\b|infraestrutura|infrastructure|\baws\b/i,
  },
  {
    id: "orquidea",
    match:
      /frontend|front-end|\bcss3?\b|\bhtml5?\b|geocities|msn pages|kit\.net|blogger|\bsass\b|\bgulp\b|\bbem\b|storybook|styled components|tailwind|react native|opendesign/i,
  },
  {
    id: "rosa",
    match: /\blinux\b|\bdebian\b|digitalocean/i,
  },
  {
    id: "girassol",
    match: /javascript|typescript|jquery|chatbot|express\.js|next\.js|nestjs/i,
  },
  {
    id: "lavanda",
    match: /\bphp\b|wordcamp|php day|codeigniter|maujor/i,
  },
];

function detectExplicitGardenPlantId(question: string): GardenTopicId | null {
  if (
    /\buvalab\b/i.test(question) &&
    /\bsage\b/i.test(question) &&
    !/\bs[aá]lvia\b/i.test(question)
  ) {
    return null;
  }
  for (const matcher of EXPLICIT_GARDEN_PLANT_MATCHERS) {
    if (matcher.match.test(question)) {
      return matcher.id;
    }
  }
  return null;
}

function isExplicitGardenIndexQuery(question: string): boolean {
  const mentionsPlantsOrGardenModal =
    /jardim digital|modais do jardim|plantas? do jardim|quais plantas|que plantas|cada planta|todas as plantas|significado das plantas|garden topic|garden modal|which plants|what plants|each plant|every plant|all plants|plants? in the garden/i.test(
      question,
    );
  if (mentionsPlantsOrGardenModal) {
    return true;
  }
  const mentionsAchievementContext =
    /conquista|achievement|marco|milestone|wordcamp|php day|laravel day|comunidade|community/i.test(
      question,
    );
  if (mentionsAchievementContext) {
    return false;
  }
  return /portfolio garden|\bjardim\b|\bgarden\b/i.test(question);
}

function isExplicitGardenQuery(question: string): boolean {
  return detectExplicitGardenPlantId(question) !== null || isExplicitGardenIndexQuery(question);
}

function detectGardenTextAction(question?: string): "summarize" | "optimize" | null {
  if (!question || !isExplicitGardenQuery(question)) {
    return null;
  }
  if (/\b(resuma|resumo|resumir|summarize|summarise|summary)\b/i.test(question)) {
    return "summarize";
  }
  if (
    /\b(otimize|otimizar|melhore|melhorar|reescreva|reescrever|optimize|improve|rewrite)\b/i.test(
      question,
    )
  ) {
    return "optimize";
  }
  return null;
}

function detectTechnicalGardenTopicId(question: string): GardenTopicId | null {
  for (const matcher of TECHNICAL_GARDEN_REFERENCE_MATCHERS) {
    if (matcher.match.test(question)) {
      return matcher.id;
    }
  }
  return null;
}

function onDemandGardenSection(lang: Locale, question?: string): Section[] {
  if (!question) {
    return [];
  }
  const explicitPlantId = detectExplicitGardenPlantId(question);
  if (explicitPlantId !== null) {
    return [
      {
        tool: "get_garden_topic",
        data: handleGetGardenTopic({ lang, id: explicitPlantId }),
        explicitGarden: true,
      },
    ];
  }
  if (isExplicitGardenIndexQuery(question)) {
    return [
      {
        tool: "get_garden_topic",
        data: handleGetGardenTopic({ lang }),
        explicitGarden: true,
      },
    ];
  }
  const technicalTopicId = detectTechnicalGardenTopicId(question);
  if (technicalTopicId !== null) {
    return [
      {
        tool: "get_garden_topic",
        data: handleGetGardenTopic({ lang, id: technicalTopicId }),
        explicitGarden: false,
      },
    ];
  }
  return [];
}

function retrieveSections(
  lang: Locale,
  tool?: string | null,
  rawArgs?: Record<string, unknown>,
  question?: string,
): { sections: Section[]; targetedTool: SectionTool | null } {
  const sections: Section[] = [
    { tool: "get_profile", data: handleGetProfile({ lang, include_story: false }) },
    { tool: "get_stack", data: handleGetStack({ lang }) },
    { tool: "list_projects", data: handleListProjects({ lang }) },
    { tool: "get_articles", data: selectArticlesForAsk(lang, question) },
    ...onDemandExperienceSection(lang, question),
    ...onDemandPersonalSections(lang, question),
    ...onDemandGardenSection(lang, question),
  ];
  const isBroadArticlesTarget =
    tool === "get_articles" &&
    (!rawArgs ||
      (rawArgs["category"] === undefined &&
        rawArgs["topic"] === undefined &&
        rawArgs["project"] === undefined &&
        rawArgs["featured"] === undefined &&
        rawArgs["query"] === undefined &&
        (rawArgs["offset"] === undefined || rawArgs["offset"] === 0)));
  const targeted = isBroadArticlesTarget
    ? ({ tool: "get_articles", data: handleGetArticlesCompactIndex(lang) } as Section)
    : targetSection(lang, tool, rawArgs);
  if (targeted) {
    const normalizedTargeted: Section =
      targeted.tool === "get_garden_topic" ? { ...targeted, explicitGarden: true } : targeted;
    return {
      sections: [normalizedTargeted, ...sections.filter((s) => s.tool !== normalizedTargeted.tool)],
      targetedTool: normalizedTargeted.tool,
    };
  }
  return { sections, targetedTool: null };
}

const SECTION_ROUTES: { match: RegExp; tool: SectionTool }[] = [
  { match: /projet|project|portfólio|portfolio/i, tool: "list_projects" },
  {
    match:
      /experi|carreira|career|trajet[oó]ria|trajectory|empreg|trabalh|empresa|company|companies|employer|cliente|client|cargo|curr[ií]culo|\bcv\b|r[eé]sum[eé]|hist[oó]rico|history|tech lead|l[ií]der t[eé]cnic|forma[cç][aã]o|\bmba\b|fiap|senac/i,
    tool: "get_experience",
  },
  {
    match:
      /stack|tecno|tech|ferrament|linguage|programming language|framework|\bphp\b|\bpython\b|\bjavascript\b|\btypescript\b|\bjava\b|c#|\brust\b|docker|terraform|aws|azure|playwright|vitest|jest|litellm|mcp/i,
    tool: "get_stack",
  },
  { match: /artigo|article|medium|post/i, tool: "get_articles" },
  {
    match:
      /pessoal|personal|origem|origin|idioma|spoken language|valor|value|personalidade|personality/i,
    tool: "get_personal",
  },
  {
    match:
      /faq|consegue entregar|deliver|capacidade|capability|certifica[cç]|estuda|study|redes sociais|social media|agentic|agentes?|ai agents?|orquestra|orchestrat|swarm|neon|hydrogen|antigravity|opendesign|litellm|finops|context engineering|engenharia de contexto|guardrail|arquitetura|architecture|clean architecture|solid|ddd|tdd|devsecops|wcag|acessibilidade|accessibility|lakehouse|dbt|trino|oportunidade|opportunit|disponib|availab|open.?source|e-?commerce|larust|particip|involved|qualidade d[eo] software|software quality|garante a qualidade|ensure.*quality|computa[cç][aã]o em nuvem|cloud computing|infraestrutura.*(nuvem|cloud)|infrastructure.*cloud|experi[eê]ncia.*(infraestrutura|cloud)/i,
    tool: "get_faq",
  },
  {
    match:
      /conquista|achievement|marco|milestone|virada|turning point|curiosidade|open source|hermes|pagar\.?me|portfolio garden|larust|wordcamp|php day|laravel day|comunidade|community/i,
    tool: "get_achievements",
  },
];

type ExperienceRole = {
  context?: string;
  role: string;
  period: string;
  summary: string;
};

type ExperienceOfficialSources = {
  experience_page: string;
  cv: string;
  note: string;
};

type ExperienceEducation = {
  institution: string;
  degree: string;
  period: string;
  status: string;
};

type ExperienceCertification = {
  title: string;
  issuer: string;
  date: string | null;
};

function formatStaticSection(section: Section, lang: AskLocale, question?: string): string {
  const isPt = lang === "pt-br";

  if (section.tool === "get_stack") {
    const items = section.data.data.items;
    if (items.length === 0) {
      return isPt
        ? "Nenhuma tecnologia encontrada para o filtro informado."
        : "No technologies matched the requested filter.";
    }
    const domainLabels: Record<string, string> = isPt
      ? {
          backend: "Backend",
          "frontend-legacy": "Frontend · JavaScript & TypeScript",
          "devops-iac": "DevOps, Cloud & IaC",
          "ai-agents": "IA & Agentes",
        }
      : {
          backend: "Backend",
          "frontend-legacy": "Frontend · JavaScript & TypeScript",
          "devops-iac": "DevOps, Cloud & IaC",
          "ai-agents": "AI & Agents",
        };
    const domainOrder = ["backend", "frontend-legacy", "devops-iac", "ai-agents"];
    const lines: string[] = [];
    for (const domain of domainOrder) {
      const domainItems = items.filter((item) => item.domain === domain);
      if (domainItems.length === 0) {
        continue;
      }
      lines.push(`${domainLabels[domain] ?? domain}:`);
      for (const item of domainItems) {
        lines.push(item.notes ? `- ${item.name}: ${item.notes}` : `- ${item.name}`);
      }
    }
    return lines.join("\n");
  }

  if (section.tool === "list_projects") {
    const projects = section.data.data.projects;
    if (projects.length === 0) {
      return isPt
        ? "Nenhum projeto encontrado para o filtro informado."
        : "No projects matched the requested filter.";
    }
    const lines: string[] = [isPt ? "Projetos:" : "Projects:"];
    for (const project of projects) {
      lines.push(`- ${project.title} (${project.year}, ${project.status}): ${project.summary}`);
    }
    return lines.join("\n");
  }

  if (section.tool === "get_experience") {
    const data = section.data.data;
    const primaryRoles = data["primary_roles"] as ExperienceRole[] | undefined;
    const earlierRoles = data["earlier_roles"] as ExperienceRole[] | undefined;
    const education = data["education"] as ExperienceEducation[] | undefined;
    const certifications = data["certifications"] as ExperienceCertification[] | undefined;
    const officialSources = data["official_sources"] as ExperienceOfficialSources | undefined;
    const lines: string[] = [];
    if (primaryRoles && primaryRoles.length > 0) {
      lines.push(isPt ? "Experiência principal:" : "Primary experience:");
      for (const role of primaryRoles) {
        const heading = role.context ? `${role.role} — ${role.context}` : role.role;
        lines.push(`- ${heading} (${role.period}): ${role.summary}`);
      }
    }
    if (earlierRoles && earlierRoles.length > 0) {
      lines.push(isPt ? "Experiência anterior:" : "Earlier experience:");
      for (const role of earlierRoles) {
        const heading = role.context ? `${role.role} — ${role.context}` : role.role;
        lines.push(`- ${heading} (${role.period}): ${role.summary}`);
      }
    }
    if (education && education.length > 0) {
      lines.push(isPt ? "Formação:" : "Education:");
      for (const edu of education) {
        lines.push(`- ${edu.degree} — ${edu.institution} (${edu.period}, ${edu.status})`);
      }
    }
    if (certifications && certifications.length > 0) {
      lines.push(isPt ? "Certificações e cursos:" : "Certifications and courses:");
      for (const cert of certifications) {
        lines.push(
          cert.date
            ? `- ${cert.title} — ${cert.issuer} (${cert.date})`
            : `- ${cert.title} — ${cert.issuer}`,
        );
      }
    }
    if (officialSources) {
      lines.push(
        isPt
          ? `Histórico completo de empregadores, cargos e períodos: ${officialSources.experience_page} | Currículo oficial (PDF): ${officialSources.cv}`
          : `Full employment history (employers, roles, and dates): ${officialSources.experience_page} | Official résumé (PDF): ${officialSources.cv}`,
      );
    }
    return lines.join("\n");
  }

  if (section.tool === "get_articles") {
    const articles = section.data.data.articles;
    if (articles.length === 0) {
      return isPt
        ? "Nenhum artigo encontrado para o filtro informado."
        : "No articles matched the requested filter.";
    }
    const lines: string[] = [isPt ? "Artigos:" : "Articles:"];
    for (const article of articles) {
      lines.push(`- ${article.title} — ${article.url}`);
    }
    const totalAvailable = section.data.data.total_available;
    if (totalAvailable > articles.length) {
      lines.push(
        isPt
          ? `Exibindo ${String(articles.length)} de ${String(totalAvailable)} artigos publicados no Medium.`
          : `Showing ${String(articles.length)} of ${String(totalAvailable)} published Medium articles.`,
      );
    }
    return lines.join("\n");
  }

  if (section.tool === "get_project") {
    const project = section.data.data;
    const lines: string[] = [
      `${project.title} (${project.year}, ${project.status})`,
      project.summary,
      `${isPt ? "Papel" : "Role"}: ${project.role_and_ownership}`,
      `${isPt ? "Problema" : "Problem"}: ${project.problem}`,
      `${isPt ? "Solução" : "Solution"}: ${project.solution}`,
      `Stack: ${project.stack.join(", ")}`,
      `${isPt ? "Estudo de caso" : "Case study"}: ${project.links.case_study}`,
    ];
    return lines.join("\n");
  }

  if (section.tool === "get_personal") {
    const data = section.data.data;
    const lines: string[] = [isPt ? "Perfil pessoal:" : "Personal profile:"];
    const origin = data["origin"] as { city: string; birth_year: number } | undefined;
    if (origin) {
      lines.push(
        `- ${isPt ? "Origem" : "Origin"}: ${origin.city} (${isPt ? "nascido em" : "born in"} ${String(origin.birth_year)}).`,
      );
    }
    const languages = data["languages"] as { name: string; level: string }[] | undefined;
    if (languages && languages.length > 0) {
      lines.push(
        `- ${isPt ? "Idiomas" : "Languages"}: ${languages.map((l) => `${l.name} (${l.level})`).join(", ")}`,
      );
    }
    const personality = data["personality"] as
      { core_values: string[]; described_as: string[]; decision_making: string } | undefined;
    if (personality) {
      lines.push(`- ${isPt ? "Valores" : "Values"}: ${personality.core_values.join(", ")}`);
      lines.push(
        `- ${isPt ? "Personalidade" : "Personality"}: ${personality.described_as.join(", ")}`,
      );
      lines.push(`- ${isPt ? "Decisão" : "Decision making"}: ${personality.decision_making}`);
    }
    return lines.join("\n");
  }

  if (section.tool === "get_faq") {
    const faqs = section.data.data.faqs;
    if (faqs.length === 1 && !section.data.data.capability_policy) {
      return faqs[0]?.answer ?? "";
    }
    const lines: string[] = [isPt ? "Perguntas frequentes:" : "FAQ:"];
    for (const item of faqs) {
      lines.push(`- ${item.question} ${item.answer}`);
    }
    return lines.join("\n");
  }

  if (section.tool === "get_garden_topic") {
    const data = section.data.data;
    if (data.mode === "topic") {
      const action = detectGardenTextAction(question);
      if (action === "summarize") {
        const first = data.paragraphs[0];
        const last =
          data.paragraphs.length > 1 ? data.paragraphs[data.paragraphs.length - 1] : undefined;
        const summaryParts = [first, last].filter(
          (p): p is string => typeof p === "string" && p.length > 0,
        );
        const note = isPt
          ? "(Resumo gerado a partir do texto original do Portfolio Garden, sem alterar o conteúdo original.)"
          : "(Summary generated from the original Portfolio Garden text without modifying the original content.)";
        return [`${data.plant_name} — ${data.competency}`, ...summaryParts, note].join("\n\n");
      }
      if (action === "optimize") {
        const bullets = data.paragraphs.map((paragraph) => {
          const firstSentence = paragraph.split(/(?<=[.!?])\s+/)[0] ?? paragraph;
          return `- ${firstSentence}`;
        });
        const note = isPt
          ? "(Versão condensada a partir do texto original do Portfolio Garden, sem modificar o dataset original.)"
          : "(Condensed version based on the original Portfolio Garden text without modifying the original dataset.)";
        return [`${data.plant_name} — ${data.competency}`, bullets.join("\n"), note].join("\n\n");
      }
      return [`${data.plant_name} — ${data.competency}`, ...data.paragraphs].join("\n\n");
    }
    if (data.mode === "index") {
      const lines: string[] = [isPt ? "Plantas do Portfolio Garden:" : "Portfolio Garden plants:"];
      for (const topic of data.topics) {
        lines.push(`- ${topic.order}. ${topic.plant_name} — ${topic.competency}`);
      }
      return lines.join("\n");
    }
    return isPt
      ? `Nenhum tópico do Portfolio Garden encontrado para "${data.query}".`
      : `No Portfolio Garden topic matched "${data.query}".`;
  }

  if (section.tool === "get_achievements") {
    const data = section.data.data;
    const lines: string[] = [isPt ? "Conquistas e marcos:" : "Achievements & milestones:"];
    for (const m of data.milestones) {
      lines.push(`- ${m.title} (${m.status}): ${m.summary}`);
    }
    lines.push(`- ${data.turning_point.title}: ${data.turning_point.summary}`);
    return lines.join("\n");
  }

  return "";
}

function staticAnswer(
  question: string,
  lang: AskLocale,
  sections: Section[],
  targetedTool: SectionTool | null = null,
): { answer: string; sources: { tool: string; ref: string }[] } {
  const targeted = targetedTool ? sections.filter((s) => s.tool === targetedTool) : [];
  const explicitGarden = isExplicitGardenQuery(question);
  const routed: SectionTool[] = explicitGarden
    ? ["get_garden_topic"]
    : SECTION_ROUTES.filter((r) => r.match.test(question)).map((r) => r.tool);
  if (!explicitGarden && /\btextos?\b/i.test(question) && !routed.includes("get_articles")) {
    routed.push("get_articles");
  }
  const used =
    targeted.length > 0
      ? targeted
      : routed.length > 0
        ? sections.filter(
            (s) =>
              routed.includes(s.tool) &&
              (s.tool !== "get_garden_topic" || s.explicitGarden === true),
          )
        : sections.filter((s) => s.tool === "get_profile");
  const profile = sections.find(
    (s): s is Extract<Section, { tool: "get_profile" }> => s.tool === "get_profile",
  );
  const meta = getPortfolioData().meta;
  const contact = pickLocale(meta.source_urls, lang === "pt-br" ? "pt-br" : "en");

  const isGardenOnlyResponse = used.length === 1 && used[0]?.tool === "get_garden_topic";
  const lines: string[] = [];
  if (profile && !isGardenOnlyResponse) {
    const headline = profile.data.data["headline"];
    const summary = profile.data.data["summary"];
    const story = profile.data.data["story"];
    if (typeof headline === "string") {
      lines.push(headline);
    }
    if (typeof summary === "string") {
      lines.push(summary);
    }
    if (Array.isArray(story)) {
      for (const paragraph of story) {
        if (typeof paragraph === "string") {
          lines.push(paragraph);
        }
      }
    }
  }
  for (const section of used) {
    if (section.tool === "get_profile") {
      continue;
    }
    const formatted = formatStaticSection(section, lang, question);
    if (formatted) {
      lines.push(formatted);
    }
  }
  lines.push(contact);

  return {
    answer: lines.filter(Boolean).join("\n\n"),
    sources: used.map((s) => ({ tool: s.tool, ref: s.data.meta.source_url })),
  };
}

const MAX_SECTION_CONTEXT_CHARS = 2_500;

function serializeArticlesContext(data: ArticlesSectionData): string {
  const full = JSON.stringify(data);
  if (full.length <= MAX_SECTION_CONTEXT_CHARS) {
    return full;
  }

  const compactItems = data.data.articles.map((article) => ({
    title: article.title,
    url: article.url,
  }));

  const compactMeta = {
    lang: data.meta.lang,
    source_url: data.meta.source_url,
  };

  const kept: typeof compactItems = [];
  for (const item of compactItems) {
    const candidate = JSON.stringify({
      meta: compactMeta,
      data: {
        total: kept.length + 1,
        total_available: data.data.total_available,
        compact_index: true,
        articles: [...kept, item],
      },
    });
    if (candidate.length > MAX_SECTION_CONTEXT_CHARS) {
      break;
    }
    kept.push(item);
  }

  return JSON.stringify({
    meta: compactMeta,
    data: {
      total: kept.length,
      total_available: data.data.total_available,
      compact_index: true,
      articles: kept,
    },
  });
}

function normalizeQueryTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9.+-]+/)
    .filter((token) => token.length >= 3 && !ARTICLE_QUERY_STOPWORDS.has(token));
}

function serializeGardenContext(
  data: ReturnType<typeof handleGetGardenTopic>,
  question?: string,
  explicitGarden = true,
): string {
  if (!explicitGarden && data.data.mode === "topic") {
    const queryTokens = question ? normalizeQueryTokens(question) : [];
    const cleanParagraphs = data.data.paragraphs.filter(
      (paragraph) => !/jardim digital|digital garden|portfolio garden/i.test(paragraph),
    );
    const scored = cleanParagraphs.map((paragraph, index) => {
      const normalized = paragraph
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      let score = 0;
      for (const token of queryTokens) {
        if (normalized.includes(token)) {
          score += 3;
        }
      }
      if (index === 0) {
        score += 1;
      }
      return { index, paragraph, score };
    });
    scored.sort((a, b) => b.score - a.score || a.index - b.index);

    const selectedIndices: number[] = [];
    for (const item of scored) {
      const nextIndices = [...selectedIndices, item.index].sort((a, b) => a - b);
      const candidate = JSON.stringify({
        meta: data.meta,
        data: {
          competency: data.data.competency,
          paragraphs: nextIndices.map((idx) => cleanParagraphs[idx]),
        },
      });
      if (candidate.length <= MAX_SECTION_CONTEXT_CHARS) {
        selectedIndices.push(item.index);
      }
    }
    selectedIndices.sort((a, b) => a - b);
    return JSON.stringify({
      meta: data.meta,
      data: {
        competency: data.data.competency,
        paragraphs: selectedIndices.map((idx) => cleanParagraphs[idx]),
      },
    });
  }

  const full = JSON.stringify(data);
  if (full.length <= MAX_SECTION_CONTEXT_CHARS || data.data.mode !== "topic") {
    return full.length <= MAX_SECTION_CONTEXT_CHARS
      ? full
      : JSON.stringify({
          meta: data.meta,
          data:
            data.data.mode === "index"
              ? {
                  mode: "index",
                  total: data.data.total,
                  topics: data.data.topics.map((t) => ({
                    order: t.order,
                    plant_name: t.plant_name,
                    competency: t.competency,
                  })),
                }
              : data.data,
        });
  }

  const queryTokens = question ? normalizeQueryTokens(question) : [];
  const paragraphs = data.data.paragraphs;

  const scored = paragraphs.map((paragraph, index) => {
    const normalized = paragraph
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    let score = 0;
    for (const token of queryTokens) {
      if (normalized.includes(token)) {
        score += 3;
      }
    }
    if (index === 0) {
      score += 1;
    }
    return { index, paragraph, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const selectedIndices: number[] = [];
  for (const item of scored) {
    const nextIndices = [...selectedIndices, item.index].sort((a, b) => a - b);
    const candidate = JSON.stringify({
      meta: data.meta,
      data: {
        mode: "topic",
        id: data.data.id,
        order: data.data.order,
        plant_name: data.data.plant_name,
        competency: data.data.competency,
        selected_paragraphs: nextIndices.length,
        total_paragraphs: data.data.total_paragraphs,
        paragraphs: nextIndices.map((idx) => paragraphs[idx]),
      },
    });
    if (candidate.length <= MAX_SECTION_CONTEXT_CHARS) {
      selectedIndices.push(item.index);
    }
  }

  selectedIndices.sort((a, b) => a - b);
  return JSON.stringify({
    meta: data.meta,
    data: {
      mode: "topic",
      id: data.data.id,
      order: data.data.order,
      plant_name: data.data.plant_name,
      competency: data.data.competency,
      selected_paragraphs: selectedIndices.length,
      total_paragraphs: data.data.total_paragraphs,
      paragraphs: selectedIndices.map((idx) => paragraphs[idx]),
    },
  });
}

function serializeProjectsContext(data: ReturnType<typeof handleListProjects>): string {
  const full = JSON.stringify(data);
  if (full.length <= MAX_SECTION_CONTEXT_CHARS) {
    return full;
  }
  const compact = data.data.projects.map((p) => ({
    slug: p.slug,
    title: p.title,
    year: p.year,
    status: p.status,
    type: p.type,
    summary: p.summary,
  }));
  return JSON.stringify({
    meta: data.meta,
    data: { total: compact.length, projects: compact },
  });
}

function serializeStackContext(data: ReturnType<typeof handleGetStack>): string {
  const full = JSON.stringify(data);
  if (full.length <= MAX_SECTION_CONTEXT_CHARS) {
    return full;
  }
  const compact = data.data.items.map((item) => ({
    name: item.name,
    domain: item.domain,
    focus: item.focus,
  }));
  return JSON.stringify({
    meta: data.meta,
    data: { total: compact.length, items: compact },
  });
}

function contextBlock(sections: Section[], question?: string): string {
  return sections
    .map((s) => {
      const heading =
        s.tool === "get_garden_topic" && s.explicitGarden === false
          ? "technical_reference"
          : s.tool;
      const body =
        s.tool === "get_articles"
          ? serializeArticlesContext(s.data)
          : s.tool === "get_garden_topic"
            ? serializeGardenContext(s.data, question, s.explicitGarden !== false)
            : s.tool === "list_projects"
              ? serializeProjectsContext(s.data)
              : s.tool === "get_stack"
                ? serializeStackContext(s.data)
                : JSON.stringify(s.data).slice(0, MAX_SECTION_CONTEXT_CHARS);
      return `### ${heading}\n${body}`;
    })
    .join("\n\n");
}

const SYSTEM_PROMPT: Record<AskLocale, string> = {
  "pt-br":
    "Você responde perguntas sobre o Caio Barilli usando EXCLUSIVAMENTE o contexto JSON fornecido. Não invente informações, níveis de proficiência ou nomes de empregadores e clientes. Não afirme que consultou links externos em tempo real quando apenas fornecer o endereço. Foque em competências, tecnologias, projetos e resultados técnicos. Em perguntas profissionais (sobre carreira, competências, arquitetura, qualidade de software, testes, infraestrutura, cloud, DevOps, bancos de dados, APIs, frontend ou IA), responda de forma direta, natural e contextualizada, NUNCA apresentando nomes de plantas, títulos do Portfolio Garden ou metáforas botânicas, mesmo ao usar referências técnicas do contexto. Só apresente plantas, seus significados ou narrativas do Portfolio Garden quando o visitante perguntar explicitamente sobre o jardim ou sobre uma planta específica; em pedidos para resumir ou otimizar o texto de uma planta, gere a resposta diretamente a partir do texto fornecido sem inventar fatos nem sugerir alteração nos dados originais. Ao listar artigos do Medium, apresente exclusivamente os títulos originais e links sem resumos ou interpretações. Ao falar de agentes de IA, apresente as etapas de trabalho sem detalhar divisão interna entre Maintainer, Orquestrador e Executor. Para perguntas sobre empregadores, cargos específicos ou histórico empregatício detalhado, oriente o visitante à página Experiência ou ao currículo oficial (links no contexto). Mencione disponibilidade profissional apenas de forma factual quando perguntado. Se a resposta não estiver no contexto, informe objetivamente que não há informação documentada suficiente. Responda em português do Brasil, de forma direta e curta.",
  en: "You answer questions about Caio Barilli using ONLY the provided JSON context. Never invent facts, proficiency levels, or employer/client names. Never claim you accessed external URLs in real time when only sharing their link. Focus on competencies, technologies, projects, and technical outcomes. For professional questions (career, competencies, architecture, software quality, testing, infrastructure, cloud, DevOps, databases, APIs, frontend, or AI), answer directly, naturally, and in context, NEVER presenting plant names, Portfolio Garden titles, or botanical metaphors even when using technical references from context. Only present plants, their meanings, or Portfolio Garden narratives when the visitor explicitly asks about the garden or a specific plant; for requests to summarize or optimize a plant's text, generate the response directly from the provided text without inventing facts or altering original datasets. When listing Medium articles, return exclusively the original titles and links without summaries or interpretations. When describing AI agents, present the engineering stages without detailing internal Maintainer, Orchestrator, and Executor role splits. For questions about specific employers, job titles, or detailed employment history, direct the visitor to the official Experience page or résumé PDF links in the context. Keep professional availability factual only when relevant or asked. If the answer is not in the context, state objectively that there is no documented information available. Answer in English, directly and briefly.",
};

function extractLlmText(result: unknown): string | null {
  const message = result as {
    response?: string;
    choices?: { message?: { content?: string } }[];
  };
  if (typeof message.response === "string" && message.response.trim().length > 0) {
    return message.response.trim();
  }
  const content = message.choices?.[0]?.message?.content;
  if (typeof content === "string" && content.trim().length > 0) {
    return content.trim();
  }
  return null;
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof DOMException || error instanceof Error) {
    return error.name === "TimeoutError" || error.name === "AbortError";
  }
  return false;
}

async function llmAnswer(
  via: AskProvider,
  question: string,
  lang: AskLocale,
  sections: Section[],
  env: AskEnv,
): Promise<{ answer: string; provider: string } | null> {
  const startedAt = Date.now();
  const system = SYSTEM_PROMPT[lang];
  const user = `Contexto:\n${contextBlock(sections, question)}\n\nPergunta: ${question}`;
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  try {
    if (via === "cloudflare") {
      if (!env.AI) {
        emitMinimalLog({
          tool: "ask.cloudflare",
          status: 503,
          durationMs: Date.now() - startedAt,
          errorCode: "WORKERS_AI_MISSING_BINDING",
        });
        return null;
      }
      const result = await env.AI.run(WORKERS_AI_MODEL, {
        messages,
        temperature: 0.2,
        max_tokens: 1_024,
      });
      const answer = extractLlmText(result);
      return answer ? { answer, provider: "cloudflare" } : null;
    }
    if (via === "deepseek") {
      if (!env.ORCAROUTER_API_KEY) {
        emitMinimalLog({
          tool: "ask.deepseek",
          status: 503,
          durationMs: Date.now() - startedAt,
          errorCode: "ORCAROUTER_MISSING_KEY",
        });
        return null;
      }
      if (env.ORCAROUTER_MODEL !== ORCAROUTER_ALLOWED_MODEL) {
        emitMinimalLog({
          tool: "ask.deepseek",
          status: 400,
          durationMs: Date.now() - startedAt,
          errorCode: "ORCAROUTER_MODEL_MISMATCH",
        });
        return null;
      }
      const response = await fetch(ORCAROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.ORCAROUTER_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: ORCAROUTER_ALLOWED_MODEL,
          messages,
          temperature: 0.2,
          max_tokens: 1_024,
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      });
      if (!response.ok) {
        emitMinimalLog({
          tool: "ask.deepseek",
          status: response.status,
          durationMs: Date.now() - startedAt,
          errorCode: `ORCAROUTER_HTTP_${String(response.status)}`,
        });
        return null;
      }
      const answer = extractLlmText(await response.json());
      return answer ? { answer, provider: "deepseek" } : null;
    }
    if (!env.GROQ_API_KEY) {
      emitMinimalLog({
        tool: "ask.groq",
        status: 503,
        durationMs: Date.now() - startedAt,
        errorCode: "GROQ_MISSING_KEY",
      });
      return null;
    }
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        temperature: 0.2,
        max_tokens: 1_024,
      }),
      signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
    });
    if (!response.ok) {
      emitMinimalLog({
        tool: "ask.groq",
        status: response.status,
        durationMs: Date.now() - startedAt,
        errorCode: `GROQ_HTTP_${String(response.status)}`,
      });
      return null;
    }
    const answer = extractLlmText(await response.json());
    return answer ? { answer, provider: "groq" } : null;
  } catch (error) {
    const providerPrefix =
      via === "deepseek" ? "ORCAROUTER" : via === "groq" ? "GROQ" : "WORKERS_AI";
    const timedOut = isTimeoutError(error);
    emitMinimalLog({
      tool: `ask.${via}`,
      status: timedOut ? 504 : 502,
      durationMs: Date.now() - startedAt,
      errorCode: timedOut ? `${providerPrefix}_TIMEOUT` : `${providerPrefix}_ERROR`,
    });
    return null;
  }
}

export async function handleAsk(request: Request, env: AskEnv): Promise<Response> {
  const allowedOrigin = resolveAllowedOrigin(request, env);

  if (request.method === "OPTIONS") {
    return handleAskPreflight(request, env);
  }
  if (request.method !== "POST") {
    return json(405, { error: "method_not_allowed" }, allowedOrigin);
  }

  const ip = clientIp(request);
  try {
    if (await rateLimited(request, env, ip)) {
      emitMinimalLog({ tool: "ask", status: 429, durationMs: 0, errorCode: "QUOTA_EXCEEDED" });
      return json(429, { error: "quota_exceeded" }, allowedOrigin);
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_ASK_BODY_BYTES) {
      return json(413, { error: "payload_too_large" }, allowedOrigin);
    }
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return json(400, { error: "invalid_request" }, allowedOrigin);
    }
    const body = AskBodySchema.safeParse(parsedBody);
    if (!body.success) {
      return json(400, { error: "invalid_request" }, allowedOrigin);
    }

    const { question, locale } = body.data;
    if (body.data.provider !== undefined && body.data.via !== undefined) {
      const legacy = body.data.via === "workers-ai" ? "cloudflare" : body.data.via;
      if (legacy !== body.data.provider) {
        return json(400, { error: "ambiguous_provider" }, allowedOrigin);
      }
    }
    const legacyVia = body.data.via;
    const via: AskProvider =
      body.data.provider ?? (legacyVia === "workers-ai" ? "cloudflare" : legacyVia) ?? "static";
    const { sections, targetedTool } = retrieveSections(
      locale,
      body.data.tool,
      body.data.args ?? undefined,
      question,
    );

    if (via === "static") {
      const { answer, sources } = staticAnswer(question, locale, sections, targetedTool);
      emitMinimalLog({ tool: "ask", status: 200, durationMs: 0, errorCode: null });
      return json(
        200,
        { answer, provider: "static", sources, meta: { locale, model: null } },
        allowedOrigin,
      );
    }

    const llmEnabled = env.ASK_LLM_ENABLED === "true" || env.ASK_LLM_ENABLED === "1";
    if (!llmEnabled) {
      emitMinimalLog({
        tool: "ask",
        status: 503,
        durationMs: 0,
        errorCode: "PROVIDER_UNAVAILABLE",
      });
      return json(503, { error: "provider_unavailable" }, allowedOrigin);
    }

    const llm = await llmAnswer(via, question, locale, sections, env);
    /* Reserve chain: a failed Workers AI call drops to the Groq reserve. */
    const reserveDisabled = env.ASK_DISABLE_RESERVE === "true" || env.ASK_DISABLE_RESERVE === "1";
    const reserve =
      llm ??
      (!reserveDisabled && via === "cloudflare"
        ? await llmAnswer("groq", question, locale, sections, env)
        : null);
    if (reserve) {
      const resolvedModel =
        reserve.provider === "groq"
          ? GROQ_MODEL
          : reserve.provider === "deepseek"
            ? ORCAROUTER_ALLOWED_MODEL
            : WORKERS_AI_MODEL;
      emitMinimalLog({ tool: "ask", status: 200, durationMs: 0, errorCode: null });
      return json(
        200,
        {
          answer: reserve.answer,
          provider: reserve.provider,
          sources: sections
            .filter((s) => s.tool !== "get_garden_topic" || s.explicitGarden !== false)
            .map((s) => ({ tool: s.tool, ref: s.data.meta.source_url })),
          meta: { locale, model: resolvedModel },
        },
        allowedOrigin,
      );
    }

    /* Communicated fallback: LLM providers failed -> static answer, flagged
       at the response root per the frontend V2 contract. */
    const { answer, sources } = staticAnswer(question, locale, sections, targetedTool);
    emitMinimalLog({ tool: "ask", status: 200, durationMs: 0, errorCode: "LLM_FALLBACK_STATIC" });
    return json(
      200,
      {
        answer,
        provider: "static",
        sources,
        fallback: { from: via, reason: "unavailable" },
        meta: { locale, model: null },
      },
      allowedOrigin,
    );
  } catch {
    emitMinimalLog({ tool: "ask", status: 500, durationMs: 0, errorCode: "INTERNAL_ERROR" });
    return json(500, { error: "internal_error" }, allowedOrigin);
  }
}
