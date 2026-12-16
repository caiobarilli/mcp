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
    };
  }

  if (section === "all" || section === "personality") {
    data["personality"] = {
      core_values: personal.personality.core_values.map((v) => pickLocale(v, lang)),
      decision_making: pickLocale(personal.personality.decision_making, lang),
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
        "Returns Caio Barilli's approved public professional context: location (São Paulo), core professional values, and decision-making approach.",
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
