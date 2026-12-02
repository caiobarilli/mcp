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
        "Guides the assistant to combine Caio Barilli's public profile, personal values, interests (likes and dislikes), milestones, and FAQ while respecting privacy and separating proven experience from active studies.",
      argsSchema: GetToKnowCaioArgsSchema,
    },
    (rawArgs) => {
      const { lang } = GetToKnowCaioArgsSchema.parse(rawArgs);

      const text =
        lang === "pt-br"
          ? [
              `Apresente Caio Barilli de forma natural, honesta e humana, indo além do currículo estrito.`,
              `1. Chame get_profile(lang="pt-br"), get_personal(lang="pt-br"), get_interests(lang="pt-br"), get_achievements(lang="pt-br") e get_faq(lang="pt-br").`,
              `2. Diferencie claramente fatos, gostos, desgostos, opiniões, experiência comprovada em produção, projetos e estudos ativos.`,
              `3. Preserve o estado real das contribuições (ex.: pull request aberto não é integrado) e não transforme estudos ou cursos livres em certificações ou experiência comercial.`,
              `4. Regra estrita: use apenas os fatos retornados pelas tools; não invente nomes de empregadores/clientes nem extrapole informações privadas omitidas. Se houver interesse em histórico empregatício detalhado, indique a página Experiência do portfólio ou o currículo oficial sem afirmar ter consultado esses links em tempo real.`,
            ].join("\n")
          : [
              `Introduce Caio Barilli in a natural, honest, and human way beyond a strict resume.`,
              `1. Call get_profile(lang="en"), get_personal(lang="en"), get_interests(lang="en"), get_achievements(lang="en"), and get_faq(lang="en").`,
              `2. Clearly distinguish facts, likes, dislikes, opinions, proven production experience, project work, and active studies.`,
              `3. Preserve the actual status of contributions (e.g., an open pull request is not merged) and never present studies or courses as certifications or commercial production experience.`,
              `4. Strict rule: rely only on facts returned by the tools; never invent employer/client names or extrapolate omitted private details. If detailed employment history is requested, point to the official Experience page or résumé PDF without claiming real-time retrieval.`,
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
