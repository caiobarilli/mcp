import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult, pickLocale } from "../data/localize.js";
import {
  ArticleCategorySchema,
  LocaleSchema,
  ProjectSlugSchema,
  type Locale,
} from "../data/schemas.js";

export const GetArticlesInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    limit: z.number().int().min(1).max(10).default(3),
    offset: z.number().int().min(0).default(0),
    category: ArticleCategorySchema.optional(),
    topic: z.string().min(1).max(40).optional(),
    project: ProjectSlugSchema.optional(),
    featured: z.boolean().optional(),
    query: z.string().min(1).max(64).optional(),
  })
  .strict();

export type GetArticlesInput = z.infer<typeof GetArticlesInputSchema>;

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function handleGetArticles(input: GetArticlesInput) {
  const { meta, articles } = getPortfolioData();
  const { lang, limit, offset, category, topic, project, featured, query } = input;

  const normalizedTopic = topic ? normalizeSearch(topic) : null;
  const normalizedQuery = query ? normalizeSearch(query) : null;

  const filtered = articles.articles.filter((article) => {
    if (category !== undefined && article.category !== category) {
      return false;
    }
    if (
      normalizedTopic !== null &&
      !article.topics.some((t) => normalizeSearch(t).includes(normalizedTopic))
    ) {
      return false;
    }
    if (project !== undefined && !article.related_projects?.includes(project)) {
      return false;
    }
    if (featured !== undefined && Boolean(article.featured) !== featured) {
      return false;
    }
    if (normalizedQuery !== null) {
      const haystack = normalizeSearch(
        [
          article.slug,
          article.title.en,
          article.title["pt-br"],
          article.summary.en,
          article.summary["pt-br"],
          article.series ?? "",
          ...article.topics,
        ].join(" "),
      );
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });

  const selected = filtered.slice(offset, offset + limit).map((article) => ({
    slug: article.slug,
    title: pickLocale(article.title, lang),
    summary: pickLocale(article.summary, lang),
    published_at: article.published_at,
    url: article.url,
    original_language: article.original_language,
    topics: article.topics,
    ...(article.category !== undefined ? { category: article.category } : {}),
    ...(article.series !== undefined ? { series: article.series } : {}),
    ...(article.related_projects !== undefined
      ? { related_projects: article.related_projects }
      : {}),
    ...(article.featured !== undefined ? { featured: article.featured } : {}),
    ...(article.word_count !== undefined ? { word_count: article.word_count } : {}),
  }));

  return buildEnvelope(meta, lang, "", {
    total: selected.length,
    total_available: filtered.length,
    offset,
    limit,
    has_more: offset + selected.length < filtered.length,
    articles: selected,
  });
}

export function handleGetArticlesCompactIndex(lang: Locale) {
  const { meta, articles } = getPortfolioData();
  const items = articles.articles.map((article) => ({
    slug: article.slug,
    title: pickLocale(article.title, lang),
    published_at: article.published_at,
    url: article.url,
    ...(article.category !== undefined ? { category: article.category } : {}),
  }));

  return buildEnvelope(meta, lang, "", {
    total: items.length,
    total_available: items.length,
    compact_index: true,
    articles: items,
  });
}

export function registerGetArticlesTool(server: McpServer): void {
  server.registerTool(
    "get_articles",
    {
      title: "Get Caio Barilli Medium Articles",
      description:
        "Returns Caio Barilli's published technical articles on Medium (17 consolidated posts covering homelab, DevOps/IaC, AI agents, Windows, Laravel and WordPress), with pagination (limit default 3, max 10; offset) and optional filters (category, topic, project, featured, query). Explicitly notes original_language: pt-br.",
      inputSchema: GetArticlesInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetArticles(GetArticlesInputSchema.parse(args))),
  );
}
