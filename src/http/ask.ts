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
import { GetInterestsInputSchema, handleGetInterests } from "../tools/get-interests.js";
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
const ORCAROUTER_ALLOWED_MODEL = "deepseek/deepseek-v4.1-flash-free";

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
  | { tool: "get_interests"; data: ReturnType<typeof handleGetInterests> }
  | { tool: "get_faq"; data: ReturnType<typeof handleGetFaq> }
  | { tool: "get_garden_topic"; data: ReturnType<typeof handleGetGardenTopic> }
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
  get_interests: (input) => ({
    tool: "get_interests",
    data: handleGetInterests(GetInterestsInputSchema.parse(input)),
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
  if (!question || !/artigo|article|medium|texto|post/i.test(question)) {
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

function detectInterestsSection(
  question: string,
): "all" | "hobbies" | "sports" | "music" | "gastronomy" | "travel" | "culture" {
  if (/esporte|sport|skate|futebol|soccer|monociclo|muscula/i.test(question)) {
    return "sports";
  }
  if (/m[uú]sica|music|jazz|reggae|show|sertanejo|funk|gospel/i.test(question)) {
    return "music";
  }
  if (/comida|food|bebida|drink|cozinha|cook|prato|pizza|gastron|cogumelo/i.test(question)) {
    return "gastronomy";
  }
  if (/viage|travel|destino|resort|trist[aã]o/i.test(question)) {
    return "travel";
  }
  if (/filme|movie|s[eé]rie|livro|book|jogo|game|criador|canal|tiktok|aposta/i.test(question)) {
    return "culture";
  }
  if (/hobbi|passatempo|jardin|planta|calopsita|fim de semana/i.test(question)) {
    return "hobbies";
  }
  return "all";
}

function onDemandPersonalSections(lang: Locale, question?: string): Section[] {
  if (!question) {
    return [];
  }
  const extra: Section[] = [];
  if (
    /pessoal|personal|origem|origin|idioma|language|valor|value|personalidade|personality|rotina|routine|home office/i.test(
      question,
    )
  ) {
    extra.push({ tool: "get_personal", data: handleGetPersonal({ lang, section: "all" }) });
  }
  if (
    /hobbi|interesse|interest|esporte|sport|skate|futebol|soccer|m[uú]sica|music|comida|food|bebida|drink|viage|travel|filme|movie|s[eé]rie|livro|book|jogo|game|gosta|desgosta|like|dislike|jardin|planta/i.test(
      question,
    )
  ) {
    extra.push({
      tool: "get_interests",
      data: handleGetInterests({ lang, section: detectInterestsSection(question) }),
    });
  }
  if (
    /faq|consegue entregar|deliver|capacidade|capability|certifica[cç]|estuda|study|redes sociais|social media|agentic|agente|orquestra|orchestrat|swarm|neon|hydrogen|antigravity|opendesign|litellm|finops|context engineering|engenharia de contexto|guardrail|arquitetura|architecture|clean architecture|solid|ddd|tdd|devsecops|playwright|wcag|acessibilidade|accessibility|lakehouse|dbt|trino|oportunidade|opportunit|disponib|availab|vaga|role/i.test(
      question,
    )
  ) {
    extra.push({
      tool: "get_faq",
      data: handleGetFaq({ lang, category: "all", include_policy: true }),
    });
  }
  if (
    /conquista|achievement|marco|milestone|virada|turning point|curiosidade|open source|hermes|pagar\.?me|portfolio garden|larust|wordcamp|php day|laravel day|comunidade|community/i.test(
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
  if (/\b(mba|fiap|senac|forma[cç][aã]o|gradua[cç][aã]o|education|degree|academ)/i.test(question)) {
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

const GARDEN_TOPIC_MATCHERS: { id: GardenTopicId; match: RegExp }[] = [
  {
    id: "jiboia",
    match:
      /\bjiboia\b|\bpothos\b|litellm|finops|context engineering|engenharia de contexto|agent harness|orquestrador|executor|maintainer|workflow[s]? ag[eê]ntic|agentic workflow/i,
  },
  {
    id: "bromelia",
    match:
      /\bbrom[eé]lia\b|\bbromeliad\b|terraform|\bhcl\b|infraestrutura como c[oó]digo|infrastructure as code|\biac\b|estado remoto|remote state/i,
  },
  {
    id: "morango",
    match:
      /\bmorango\b|\bmorangueiro\b|strawberry|laravel rust|larust|taylor otwell|nuno maduro|laravel day|\blaravel\b|eloquent/i,
  },
  {
    id: "bordo",
    match:
      /\bbord[oô]\b|burgundy coleus|banco[s]? de dados|database[s]?|caching|\bcache\b|mariadb|postgresql|mongodb|sqlite|sql server|\bredis\b|horizon|lakehouse|medallion|\bdbt\b|trino|minio|prefect|c\.?\s*j\.?\s*date|impacta/i,
  },
  {
    id: "monstera",
    match:
      /\bmonstera\b|costela-de-ad[aã]o|arquitetura de software|software architecture|clean code|clean architecture|rodrigo branas|\bsolid\b|\bddd\b|\bcqrs\b|event sourcing|design pattern|\bsoap\b/i,
  },
  {
    id: "oregano",
    match:
      /\bor[eé]gano\b|\bapi[s]?\b|webhook|websocket|graphql|sanctum|\bhmac\b|zapier|google calendar|reverb|pagar\.?me|integra[cç][oõa][eã]?s?/i,
  },
  {
    id: "salvia",
    match:
      /\bs[aá]lvia\b|\bsage\b|qualidade de software|software quality|phpunit|\bpest\b|phpstan|larastan|php-cs-fixer|plopjs|husky|lint-staged|testing library|boilerplate|testes? automatizad/i,
  },
  {
    id: "espada",
    match:
      /\bespada\b|snake plant|ci\/cd|\bcicd\b|devsecops|observabil|jenkins|gitlab|github actions|azure web app|trivy|\bsbom\b/i,
  },
  {
    id: "coleus",
    match:
      /\bcoleus\b|container|conteiner|docker|orquestra[cç][aã]o|orchestration|hyper-v|whisper|digest/i,
  },
  {
    id: "tomate",
    match:
      /\btomate\b|cherry tomato|cloud computing|virtualiza[cç][aã]o|virtualization|vmware|hypervisor|nuvem|\baws\b/i,
  },
  {
    id: "orquidea",
    match:
      /\borqu[ií]dea\b|\borchid\b|frontend|front-end|\bcss3?\b|\bhtml5?\b|geocities|msn pages|kit\.net|blogger|\bsass\b|\bgulp\b|\bbem\b|storybook|styled components|tailwind|react native|opendesign/i,
  },
  {
    id: "rosa",
    match: /\brosa do deserto\b|desert rose|\blinux\b|\bdebian\b|digitalocean/i,
  },
  {
    id: "girassol",
    match:
      /\bgirassol\b|\bsunflower\b|javascript|typescript|jquery|chatbot|express\.js|next\.js|nestjs/i,
  },
  {
    id: "lavanda",
    match: /\blavanda\b|\blavender\b|\bphp\b|wordcamp|php day|codeigniter|maujor/i,
  },
];

function detectGardenTopicId(question: string): GardenTopicId | null {
  for (const matcher of GARDEN_TOPIC_MATCHERS) {
    if (matcher.match.test(question)) {
      return matcher.id;
    }
  }
  return null;
}

function isGardenIndexQuery(question: string): boolean {
  return /portfolio garden|jardim digital|modais do jardim|plantas do jardim|garden topic|garden modal/i.test(
    question,
  );
}

function onDemandGardenSection(lang: Locale, question?: string): Section[] {
  if (!question) {
    return [];
  }
  const topicId = detectGardenTopicId(question);
  if (topicId !== null) {
    return [{ tool: "get_garden_topic", data: handleGetGardenTopic({ lang, id: topicId }) }];
  }
  if (isGardenIndexQuery(question)) {
    return [{ tool: "get_garden_topic", data: handleGetGardenTopic({ lang }) }];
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
  const targeted = targetSection(lang, tool, rawArgs);
  if (targeted) {
    return {
      sections: [targeted, ...sections.filter((s) => s.tool !== targeted.tool)],
      targetedTool: targeted.tool,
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
  { match: /artigo|article|medium|texto|post/i, tool: "get_articles" },
  {
    match:
      /pessoal|personal|origem|origin|idioma|spoken language|valor|value|personalidade|personality|rotina|routine|home office/i,
    tool: "get_personal",
  },
  {
    match:
      /hobbi|interesse|interest|esporte|sport|skate|futebol|soccer|m[uú]sica|music|comida|food|bebida|drink|viage|travel|filme|movie|s[eé]rie|livro|book|jogo|game|gosta|desgosta|like|dislike|jardin|planta/i,
    tool: "get_interests",
  },
  {
    match:
      /faq|consegue entregar|deliver|capacidade|capability|certifica[cç]|estuda|study|redes sociais|social media|agentic|agente|orquestra|orchestrat|swarm|neon|hydrogen|antigravity|opendesign|litellm|finops|context engineering|engenharia de contexto|guardrail|arquitetura|architecture|clean architecture|solid|ddd|tdd|devsecops|wcag|acessibilidade|accessibility|lakehouse|dbt|trino|oportunidade|opportunit|disponib|availab/i,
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

function formatStaticSection(section: Section, lang: AskLocale): string {
  const isPt = lang === "pt-br";

  if (section.tool === "get_stack") {
    const items = section.data.data.items;
    if (items.length === 0) {
      return isPt
        ? "Nenhuma tecnologia encontrada para o filtro informado."
        : "No technologies matched the requested filter.";
    }
    const primary = items.filter((item) => item.focus === "primary");
    const secondary = items.filter((item) => item.focus === "secondary");
    const exploring = items.filter((item) => item.focus === "exploring");
    const lines: string[] = [];
    if (primary.length > 0) {
      lines.push(isPt ? "Tecnologias principais:" : "Primary technologies:");
      for (const item of primary) {
        lines.push(item.notes ? `- ${item.name}: ${item.notes}` : `- ${item.name}`);
      }
    }
    if (secondary.length > 0) {
      lines.push(isPt ? "Tecnologias secundárias:" : "Secondary technologies:");
      for (const item of secondary) {
        lines.push(item.notes ? `- ${item.name}: ${item.notes}` : `- ${item.name}`);
      }
    }
    if (exploring.length > 0) {
      lines.push(isPt ? "Em estudo / exploração:" : "Active study / exploration:");
      for (const item of exploring) {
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
      const summary = "summary" in article ? article.summary : undefined;
      lines.push(
        summary
          ? `- ${article.title} (${article.published_at}): ${summary} — ${article.url}`
          : `- ${article.title} (${article.published_at}) — ${article.url}`,
      );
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
    const origin = data["origin"] as
      { city: string; birth_year: number; city_relationship: string } | undefined;
    if (origin) {
      lines.push(
        `- ${isPt ? "Origem" : "Origin"}: ${origin.city} (${isPt ? "nascido em" : "born in"} ${String(origin.birth_year)}). ${origin.city_relationship}`,
      );
    }
    const languages = data["languages"] as { name: string; level: string }[] | undefined;
    if (languages && languages.length > 0) {
      lines.push(
        `- ${isPt ? "Idiomas" : "Languages"}: ${languages.map((l) => `${l.name} (${l.level})`).join(", ")}`,
      );
    }
    const personality = data["personality"] as
      { core_values: string[]; described_as: string[]; communication_style: string } | undefined;
    if (personality) {
      lines.push(`- ${isPt ? "Valores" : "Values"}: ${personality.core_values.join(", ")}`);
      lines.push(
        `- ${isPt ? "Personalidade" : "Personality"}: ${personality.described_as.join(", ")}`,
      );
      lines.push(`- ${isPt ? "Comunicação" : "Communication"}: ${personality.communication_style}`);
    }
    const lifestyle = data["lifestyle"] as { daily_rhythm: string } | undefined;
    if (lifestyle) {
      lines.push(`- ${isPt ? "Cotidiano" : "Lifestyle"}: ${lifestyle.daily_rhythm}`);
    }
    return lines.join("\n");
  }

  if (section.tool === "get_interests") {
    const data = section.data.data;
    const lines: string[] = [
      isPt ? "Interesses, gostos e desgostos:" : "Interests, likes & dislikes:",
    ];
    const sports = data["sports"] as
      { practiced: string[]; watched: string[]; dislikes: string[] } | undefined;
    if (sports) {
      lines.push(
        `- ${isPt ? "Esportes praticados" : "Practiced sports"}: ${sports.practiced.join(", ")}`,
      );
      lines.push(
        `- ${isPt ? "Esportes acompanhados" : "Watched sports"}: ${sports.watched.length === 0 ? (isPt ? "Nenhum" : "None") : sports.watched.join(", ")}`,
      );
      lines.push(
        `- ${isPt ? "Esportes que não gosta" : "Disliked sports"}: ${sports.dislikes.join(", ")}`,
      );
    }
    const hobbies = data["hobbies"] as { favorites: string[]; dislikes: string[] } | undefined;
    if (hobbies) {
      lines.push(`- ${isPt ? "Hobbies" : "Hobbies"}: ${hobbies.favorites.join("; ")}`);
      lines.push(
        `- ${isPt ? "Evita em lazer" : "Leisure dislikes"}: ${hobbies.dislikes.join("; ")}`,
      );
    }
    const music = data["music"] as { favorite_genres: string[]; dislikes: string[] } | undefined;
    if (music) {
      lines.push(
        `- ${isPt ? "Música" : "Music"}: ${music.favorite_genres.join(", ")} (${isPt ? "evita" : "avoids"}: ${music.dislikes.join(", ")})`,
      );
    }
    const gastronomy = data["gastronomy"] as
      { favorite_foods: string[]; disliked_foods: string[] } | undefined;
    if (gastronomy) {
      lines.push(
        `- ${isPt ? "Gastronomia (gosta)" : "Food likes"}: ${gastronomy.favorite_foods.join("; ")}`,
      );
      lines.push(
        `- ${isPt ? "Gastronomia (evita)" : "Food dislikes"}: ${gastronomy.disliked_foods.join("; ")}`,
      );
    }
    const travel = data["travel"] as { style_preferences: string } | undefined;
    if (travel) {
      lines.push(`- ${isPt ? "Viagens" : "Travel"}: ${travel.style_preferences}`);
    }
    const culture = data["culture"] as
      { movies_and_series: string[]; entertainment_dislikes: string[] } | undefined;
    if (culture) {
      lines.push(
        `- ${isPt ? "Cultura" : "Culture"}: ${culture.movies_and_series.join(", ")} (${isPt ? "evita" : "avoids"}: ${culture.entertainment_dislikes.join("; ")})`,
      );
    }
    return lines.join("\n");
  }

  if (section.tool === "get_faq") {
    const faqs = section.data.data.faqs;
    const lines: string[] = [isPt ? "Perguntas frequentes:" : "FAQ:"];
    for (const item of faqs) {
      lines.push(`- ${item.question} ${item.answer}`);
    }
    return lines.join("\n");
  }

  if (section.tool === "get_garden_topic") {
    const data = section.data.data;
    if (data.mode === "topic") {
      return [`${data.plant_name} — ${data.competency}`, ...data.paragraphs].join("\n\n");
    }
    if (data.mode === "index") {
      const lines: string[] = [
        isPt ? "Competências do Portfolio Garden:" : "Portfolio Garden competencies:",
      ];
      for (const topic of data.topics) {
        lines.push(`- ${topic.order}. ${topic.plant_name} (${topic.competency})`);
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
  const routed = SECTION_ROUTES.filter((r) => r.match.test(question)).map((r) => r.tool);
  if (
    (detectGardenTopicId(question) !== null || isGardenIndexQuery(question)) &&
    !routed.includes("get_garden_topic")
  ) {
    routed.push("get_garden_topic");
  }
  const used =
    targeted.length > 0
      ? targeted
      : routed.length > 0
        ? sections.filter((s) => routed.includes(s.tool))
        : sections.filter((s) => s.tool === "get_profile");
  const profile = sections.find(
    (s): s is Extract<Section, { tool: "get_profile" }> => s.tool === "get_profile",
  );
  const meta = getPortfolioData().meta;
  const contact = pickLocale(meta.source_urls, lang === "pt-br" ? "pt-br" : "en");

  const lines: string[] = [];
  if (profile) {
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
    const formatted = formatStaticSection(section, lang);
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
    slug: article.slug,
    title: article.title,
    published_at: article.published_at,
    ...(article.category !== undefined ? { category: article.category } : {}),
  }));

  const kept: typeof compactItems = [];
  for (const item of compactItems) {
    const candidate = JSON.stringify({
      meta: data.meta,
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
    meta: data.meta,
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
): string {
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
                    id: t.id,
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

function contextBlock(sections: Section[], question?: string): string {
  return sections
    .map((s) => {
      const body =
        s.tool === "get_articles"
          ? serializeArticlesContext(s.data)
          : s.tool === "get_garden_topic"
            ? serializeGardenContext(s.data, question)
            : JSON.stringify(s.data).slice(0, MAX_SECTION_CONTEXT_CHARS);
      return `### ${s.tool}\n${body}`;
    })
    .join("\n\n");
}

const SYSTEM_PROMPT: Record<AskLocale, string> = {
  "pt-br":
    "Você responde perguntas sobre o Caio Barilli usando EXCLUSIVAMENTE o contexto JSON fornecido. Não invente informações, níveis de proficiência ou nomes de empregadores e clientes. Não afirme que consultou links externos em tempo real quando apenas fornecer o endereço. Foque em competências, tecnologias, projetos e resultados técnicos. Para perguntas sobre empregadores, cargos específicos ou histórico empregatício detalhado, oriente o visitante à página Experiência ou ao currículo oficial (links no contexto). Mencione disponibilidade profissional apenas de forma factual quando perguntado. Se a resposta não estiver no contexto, diga que não sabe. Responda em português do Brasil, de forma direta e curta.",
  en: "You answer questions about Caio Barilli using ONLY the provided JSON context. Never invent facts, proficiency levels, or employer/client names. Never claim you accessed external URLs in real time when only sharing their link. Focus on competencies, technologies, projects, and technical outcomes. For questions about specific employers, job titles, or detailed employment history, direct the visitor to the official Experience page or résumé PDF links in the context. Keep professional availability factual only when relevant or asked. If the answer is not in the context, say you do not know. Answer in English, directly and briefly.",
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

async function llmAnswer(
  via: AskProvider,
  question: string,
  lang: AskLocale,
  sections: Section[],
  env: AskEnv,
): Promise<{ answer: string; provider: string } | null> {
  const system = SYSTEM_PROMPT[lang];
  const user = `Contexto:\n${contextBlock(sections, question)}\n\nPergunta: ${question}`;
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  try {
    if (via === "cloudflare") {
      if (!env.AI) {
        return null;
      }
      const result = await env.AI.run(WORKERS_AI_MODEL, { messages });
      const answer = extractLlmText(result);
      return answer ? { answer, provider: "cloudflare" } : null;
    }
    if (via === "deepseek") {
      if (!env.ORCAROUTER_API_KEY || env.ORCAROUTER_MODEL !== ORCAROUTER_ALLOWED_MODEL) {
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
        return null;
      }
      const answer = extractLlmText(await response.json());
      return answer ? { answer, provider: "deepseek" } : null;
    }
    if (!env.GROQ_API_KEY) {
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
      return null;
    }
    const answer = extractLlmText(await response.json());
    return answer ? { answer, provider: "groq" } : null;
  } catch {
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
          sources: sections.map((s) => ({ tool: s.tool, ref: s.data.meta.source_url })),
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
