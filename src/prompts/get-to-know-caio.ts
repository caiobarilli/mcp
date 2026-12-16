import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { LocaleSchema } from "../data/schemas.js";

export const GetToKnowCaioArgsSchema = z
  .object({
    lang: LocaleSchema.default("en"),
  })
  .strict();

export function registerGetToKnowCaioPrompt(server: McpServer): void {
  server.registerPrompt(
    "get_to_know_caio",
    {
      title: "Get to Know Caio Barilli",
      description:
        "Guides the assistant to combine Caio Barilli's public technical profile, stack, experience, and milestones while respecting privacy and distinguishing production experience, personal projects, historical knowledge, and studies.",
      argsSchema: GetToKnowCaioArgsSchema,
    },
    (rawArgs) => {
      const { lang } = GetToKnowCaioArgsSchema.parse(rawArgs);

      const text =
        lang === "pt-br"
          ? [
              `Apresente Caio Barilli de forma objetiva e fiel ao escopo profissional autorizado.`,
              `1. Chame get_profile(lang="pt-br"), get_stack(lang="pt-br"), get_experience(lang="pt-br", section="all") e get_achievements(lang="pt-br").`,
              `2. Diferencie claramente experiência profissional em produção, projetos autorais, conhecimento histórico e estudos.`,
              `3. Preserve o estado real das contribuições (ex.: pull request aberto não é integrado) e não transforme estudos ou cursos livres em certificações ou experiência comercial.`,
              `4. Regra estrita: use apenas os fatos retornados pelas tools; não invente nomes de empregadores/clientes nem extrapole informações privadas ou pessoais omitidas. Se houver interesse em histórico empregatício detalhado, indique a página Experiência do portfólio ou o currículo oficial sem afirmar ter consultado esses links em tempo real.`,
            ].join("\n")
          : [
              `Introduce Caio Barilli objectively within the authorized professional scope.`,
              `1. Call get_profile(lang="en"), get_stack(lang="en"), get_experience(lang="en", section="all"), and get_achievements(lang="en").`,
              `2. Clearly distinguish professional production experience, personal projects, historical knowledge, and studies.`,
              `3. Preserve the actual status of contributions (e.g., an open pull request is not merged) and never present studies or courses as certifications or commercial production experience.`,
              `4. Strict rule: rely only on facts returned by the tools; never invent employer/client names or extrapolate omitted private or personal details. If detailed employment history is requested, point to the official Experience page or résumé PDF without claiming real-time retrieval.`,
            ].join("\n");

      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text,
            },
          },
        ],
      };
    },
  );
}
