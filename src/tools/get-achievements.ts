import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult, pickLocale } from "../data/localize.js";
import { LocaleSchema } from "../data/schemas.js";

export const GetAchievementsInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
  })
  .strict();

export type GetAchievementsInput = z.infer<typeof GetAchievementsInputSchema>;

export function handleGetAchievements(input: GetAchievementsInput) {
  const { meta, achievements } = getPortfolioData();
  const { lang } = input;

  return buildEnvelope(meta, lang, "", {
    total_milestones: achievements.milestones.length,
    milestones: achievements.milestones.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: pickLocale(item.title, lang),
      summary: pickLocale(item.summary, lang),
      status: item.status,
      ...(item.evidence_url !== undefined ? { evidence_url: item.evidence_url } : {}),
      ...(item.related_project_slug !== undefined
        ? { related_project_slug: item.related_project_slug }
        : {}),
    })),
    turning_point: {
      title: pickLocale(achievements.turning_point.title, lang),
      summary: pickLocale(achievements.turning_point.summary, lang),
    },
    non_coding_skills: achievements.non_coding_skills.map((skill) => ({
      area: pickLocale(skill.area, lang),
      summary: pickLocale(skill.summary, lang),
    })),
  });
}

export function registerGetAchievementsTool(server: McpServer): void {
  server.registerTool(
    "get_achievements",
    {
      title: "Get Caio Barilli Achievements & Milestones",
      description:
        "Returns Caio Barilli's verifiable professional milestones (preserving accurate status such as open pull requests), career turning point, and practical non-coding skills (design, music, photography).",
      inputSchema: GetAchievementsInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetAchievements(GetAchievementsInputSchema.parse(args))),
  );
}
