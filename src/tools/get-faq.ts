import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult, pickLocale } from "../data/localize.js";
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
  const { meta, faq } = getPortfolioData();
  const { lang, category, include_policy, tag } = input;
  const normalizedTag = tag?.toLowerCase();

  const filteredFaqs = faq.faqs
    .filter((item) => category === "all" || item.category === category)
    .filter(
      (item) =>
        normalizedTag === undefined || item.tags.some((t) => t.toLowerCase() === normalizedTag),
    )
    .map((item) => ({
      id: item.id,
      category: item.category,
      question: pickLocale(item.question, lang),
      answer: pickLocale(item.answer, lang),
      evidence_type: item.evidence_type,
      tags: item.tags,
    }));

  return buildEnvelope(meta, lang, "", {
    total: filteredFaqs.length,
    ...(include_policy
      ? {
          capability_policy: {
            proven_production: faq.capability_policy.proven_production,
            project_experience: faq.capability_policy.project_experience,
            active_study: faq.capability_policy.active_study,
            assessment_rules: faq.capability_policy.assessment_rules.map((r) =>
              pickLocale(r, lang),
            ),
          },
        }
      : {}),
    faqs: filteredFaqs,
  });
}

export function registerGetFaqTool(server: McpServer): void {
  server.registerTool(
    "get_faq",
    {
      title: "Get Caio Barilli FAQ & Capability Assessment Policy",
      description:
        "Returns curated FAQs and Caio Barilli's evidence-based capability assessment policy (explicitly separating proven production experience, project experience, and active studies without promising unverified deliveries).",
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
