import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult, pickLocale } from "../data/localize.js";
import { LocaleSchema, PersonalSectionSchema } from "../data/schemas.js";

export const GetPersonalInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    section: PersonalSectionSchema.default("all"),
  })
  .strict();

export type GetPersonalInput = z.infer<typeof GetPersonalInputSchema>;

export function handleGetPersonal(input: GetPersonalInput) {
  const { meta, personal } = getPortfolioData();
  const { lang, section } = input;

  const data: Record<string, unknown> = {};

  if (section === "all" || section === "origin") {
    data["origin"] = {
      city: pickLocale(personal.origin.city, lang),
      birth_year: personal.origin.birth_year,
      city_relationship: pickLocale(personal.origin.city_relationship, lang),
    };
    data["languages"] = personal.languages.map((item) => ({
      code: item.code,
      name: pickLocale(item.name, lang),
      level: pickLocale(item.level, lang),
    }));
    data["background"] = {
      formative_experiences: pickLocale(personal.background.formative_experiences, lang),
      tech_origin_story: pickLocale(personal.background.tech_origin_story, lang),
      public_positioning: pickLocale(personal.background.public_positioning, lang),
      social_media_policy: pickLocale(personal.background.social_media_policy, lang),
    };
  }

  if (section === "all" || section === "personality") {
    data["personality"] = {
      core_values: personal.personality.core_values.map((v) => pickLocale(v, lang)),
      described_as: personal.personality.described_as.map((v) => pickLocale(v, lang)),
      communication_style: pickLocale(personal.personality.communication_style, lang),
      decision_making: pickLocale(personal.personality.decision_making, lang),
      behavioral_dislikes: personal.personality.behavioral_dislikes.map((v) => pickLocale(v, lang)),
    };
  }

  if (section === "all" || section === "lifestyle") {
    data["lifestyle"] = {
      daily_rhythm: pickLocale(personal.lifestyle.daily_rhythm, lang),
      favorite_environment: pickLocale(personal.lifestyle.favorite_environment, lang),
      small_pleasures: pickLocale(personal.lifestyle.small_pleasures, lang),
      situational_dislikes: pickLocale(personal.lifestyle.situational_dislikes, lang),
      rest_style: pickLocale(personal.lifestyle.rest_style, lang),
    };
  }

  return buildEnvelope(meta, lang, "", data);
}

export function registerGetPersonalTool(server: McpServer): void {
  server.registerTool(
    "get_personal",
    {
      title: "Get Caio Barilli Personal Background & Values",
      description:
        "Returns Caio Barilli's approved public personal background: origin (São Paulo), languages (Portuguese native, English intermediate), core values, personality traits, communication style, decision-making approach, and everyday lifestyle preferences.",
      inputSchema: GetPersonalInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetPersonal(GetPersonalInputSchema.parse(args))),
  );
}
