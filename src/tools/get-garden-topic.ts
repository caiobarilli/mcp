import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import {
  buildEnvelope,
  buildToolResult,
  pickLocale,
  type ResponseEnvelope,
} from "../data/localize.js";
import {
  GardenTopicIdSchema,
  LocaleSchema,
  type GardenTopicId,
  type GardenTopicItem,
} from "../data/schemas.js";

export type GardenTopicResultData =
  | {
      mode: "topic";
      id: GardenTopicId;
      order: string;
      plant_name: string;
      competency: string;
      keywords: string[];
      total_paragraphs: number;
      paragraphs: string[];
    }
  | {
      mode: "not_found";
      query: string;
      available_topics: {
        id: GardenTopicId;
        order: string;
        plant_name: string;
        competency: string;
      }[];
    }
  | {
      mode: "index";
      total: number;
      topics: {
        id: GardenTopicId;
        order: string;
        plant_name: string;
        competency: string;
        paragraph_count: number;
      }[];
    };

export const GetGardenTopicInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    id: GardenTopicIdSchema.optional(),
    competency: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type GetGardenTopicInput = z.infer<typeof GetGardenTopicInputSchema>;

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function findTopicByCompetency(
  topics: readonly GardenTopicItem[],
  query: string,
): GardenTopicItem | undefined {
  const normalized = normalizeSearchText(query);

  for (const topic of topics) {
    const exactCandidates = [
      topic.id,
      topic.plant_name.en,
      topic.plant_name["pt-br"],
      topic.competency.en,
      topic.competency["pt-br"],
      ...topic.keywords,
    ].map(normalizeSearchText);

    if (exactCandidates.includes(normalized)) {
      return topic;
    }
  }

  let bestMatch: { topic: GardenTopicItem; score: number } | undefined;

  for (const topic of topics) {
    const candidates = [
      topic.competency.en,
      topic.competency["pt-br"],
      topic.plant_name.en,
      topic.plant_name["pt-br"],
      ...topic.keywords,
    ].map(normalizeSearchText);

    for (const candidate of candidates) {
      const candidateContainsQuery = normalized.length >= 3 && candidate.includes(normalized);
      const queryContainsCandidate = candidate.length >= 4 && normalized.includes(candidate);
      if (candidateContainsQuery || queryContainsCandidate) {
        const score = Math.min(candidate.length, normalized.length);
        if (bestMatch === undefined || score > bestMatch.score) {
          bestMatch = { topic, score };
        }
      }
    }
  }

  return bestMatch?.topic;
}

export function handleGetGardenTopic(
  input: GetGardenTopicInput,
): ResponseEnvelope<GardenTopicResultData> {
  const { meta, garden } = getPortfolioData();
  const { lang, id, competency } = input;

  if (id !== undefined) {
    const topic = garden.topics.find((item) => item.id === id);
    if (topic === undefined) {
      throw new Error(`Garden topic not found: ${id}`);
    }
    const paragraphs = topic.paragraphs[lang];
    return buildEnvelope(meta, lang, "", {
      mode: "topic" as const,
      id: topic.id,
      order: topic.order,
      plant_name: pickLocale(topic.plant_name, lang),
      competency: pickLocale(topic.competency, lang),
      keywords: topic.keywords,
      total_paragraphs: paragraphs.length,
      paragraphs,
    });
  }

  if (competency !== undefined) {
    const topic = findTopicByCompetency(garden.topics, competency);
    if (topic === undefined) {
      return buildEnvelope(meta, lang, "", {
        mode: "not_found" as const,
        query: competency,
        available_topics: garden.topics.map((item) => ({
          id: item.id,
          order: item.order,
          plant_name: pickLocale(item.plant_name, lang),
          competency: pickLocale(item.competency, lang),
        })),
      });
    }
    const paragraphs = topic.paragraphs[lang];
    return buildEnvelope(meta, lang, "", {
      mode: "topic" as const,
      id: topic.id,
      order: topic.order,
      plant_name: pickLocale(topic.plant_name, lang),
      competency: pickLocale(topic.competency, lang),
      keywords: topic.keywords,
      total_paragraphs: paragraphs.length,
      paragraphs,
    });
  }

  return buildEnvelope(meta, lang, "", {
    mode: "index" as const,
    total: garden.topics.length,
    topics: garden.topics.map((item) => ({
      id: item.id,
      order: item.order,
      plant_name: pickLocale(item.plant_name, lang),
      competency: pickLocale(item.competency, lang),
      paragraph_count: item.paragraphs[lang].length,
    })),
  });
}

export function registerGetGardenTopicTool(server: McpServer): void {
  server.registerTool(
    "get_garden_topic",
    {
      title: "Get Portfolio Garden Competency Topic",
      description:
        "Returns the complete bilingual narrative from Caio Barilli's Portfolio Garden for a specific competency topic (by id or competency name), or a compact index of all 14 topics when called without filters.",
      inputSchema: GetGardenTopicInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetGardenTopic(GetGardenTopicInputSchema.parse(args))),
  );
}
