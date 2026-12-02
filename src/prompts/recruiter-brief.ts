import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { LocaleSchema, RoleFocusSchema } from "../data/schemas.js";

export const RecruiterBriefArgsSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    role_focus: RoleFocusSchema.default("php-laravel"),
  })
  .strict();

export function registerRecruiterBriefPrompt(server: McpServer): void {
  server.registerPrompt(
    "recruiter_brief",
    {
      title: "30-Second Recruiter Brief",
      description:
        "Guides the assistant to fetch Caio Barilli's technical profile, core competencies, and flagship projects to produce an objective 30-second screening brief without nominal employment history.",
      argsSchema: RecruiterBriefArgsSchema,
    },
    (rawArgs) => {
      const { lang, role_focus } = RecruiterBriefArgsSchema.parse(rawArgs);

      const text =
        lang === "pt-br"
          ? [
              `Monte um resumo objetivo de triagem em 30 segundos sobre Caio Barilli com foco em atuação de "${role_focus}".`,
              `1. Chame get_profile(lang="pt-br"), get_stack(lang="pt-br"), get_experience(lang="pt-br", section="primary") e list_projects(lang="pt-br", tier="flagship").`,
              `2. Destaque: anos de experiência, fuso horário (UTC-3), competências e stack principal em produção vs. estudos/exploração (ex.: Rust em exploração recente), experiência como Tech Lead e os projetos flagship com seus status reais (ex.: PHPorto pausado).`,
              `3. Inclua os canais públicos oficiais retornados por get_profile (portfólio, GitHub, Medium, página Experiência e currículo PDF quando relevante para histórico detalhado de empregadores/cargos), sem afirmar que consultou links externos em tempo real.`,
              `4. Regra estrita: use apenas os fatos retornados pelas tools; não invente nomes de empresas/clientes, salário, telefone, e-mail ou detalhes internos omitidos.`,
            ].join("\n")
          : [
              `Prepare an objective 30-second recruiting brief on Caio Barilli tailored to "${role_focus}" work.`,
              `1. Call get_profile(lang="en"), get_stack(lang="en"), get_experience(lang="en", section="primary"), and list_projects(lang="en", tier="flagship").`,
              `2. Highlight: years of experience, timezone (UTC-3), primary production stack vs. study/exploration (e.g., Rust as recent exploration), Tech Lead experience, and flagship projects with accurate status (e.g., PHPorto is paused).`,
              `3. Include only the official public links returned by get_profile (portfolio, GitHub, Medium, and the Experience page or résumé PDF when full employer/role history is needed), without claiming to have fetched external URLs in real time.`,
              `4. Strict rule: rely only on facts returned by the tools; do not invent employer/client names, salary, phone, email, or omitted internal details.`,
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
