import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult } from "../data/localize.js";
import { FaqCategorySchema, LocaleSchema } from "../data/schemas.js";

export const GetFaqInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    category: FaqCategorySchema.default("all"),
    include_policy: z.boolean().default(true),
    tag: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

export type GetFaqInput = z.infer<typeof GetFaqInputSchema>;

export function handleGetFaq(input: GetFaqInput) {
  const { meta } = getPortfolioData();
  const { lang } = input;

  return buildEnvelope(meta, lang, "", {
    total: 0,
    faqs: [] as {
      id: string;
      category: string;
      question: string;
      answer: string;
      evidence_type: string;
      tags: string[];
    }[],
  });
}

export function registerGetFaqTool(server: McpServer): void {
  server.registerTool(
    "get_faq",
    {
      title: "Get Caio Barilli FAQ",
      description:
        "Compatibility tool for FAQ queries. Curated FAQs are currently removed from this knowledge base and this tool returns an empty list.",
      inputSchema: GetFaqInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetFaq(GetFaqInputSchema.parse(args))),
  );
}
