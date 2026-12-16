import { describe, expect, it } from "vitest";
import rawAchievements from "../../data/achievements.json";
import rawArticles from "../../data/articles.json";
import rawExperience from "../../data/experience.json";
import rawGarden from "../../data/garden.json";
import rawMeta from "../../data/meta.json";
import rawPersonal from "../../data/personal.json";
import rawProfile from "../../data/profile.json";
import rawProjects from "../../data/projects.json";
import rawStack from "../../data/stack.json";
import { GardenTopicIdValues, ProjectSlugValues } from "../../src/data/schemas.js";
import {
  GetAchievementsInputSchema,
  handleGetAchievements,
} from "../../src/tools/get-achievements.js";
import { GetArticlesInputSchema, handleGetArticles } from "../../src/tools/get-articles.js";
import { GetExperienceInputSchema, handleGetExperience } from "../../src/tools/get-experience.js";
import { GetFaqInputSchema, handleGetFaq } from "../../src/tools/get-faq.js";
import {
  GetGardenTopicInputSchema,
  handleGetGardenTopic,
} from "../../src/tools/get-garden-topic.js";
import { GetPersonalInputSchema, handleGetPersonal } from "../../src/tools/get-personal.js";
import { GetProfileInputSchema, handleGetProfile } from "../../src/tools/get-profile.js";
import { GetProjectInputSchema, handleGetProject } from "../../src/tools/get-project.js";
import { GetStackInputSchema, handleGetStack } from "../../src/tools/get-stack.js";
import { handleListProjects, ListProjectsInputSchema } from "../../src/tools/list-projects.js";

const FORBIDDEN_PATTERNS: { label: string; pattern: RegExp; skipArticles?: boolean }[] = [
  { label: "personal email", pattern: /caiobarilli@gmail\.com|@gmail\.com/i },
  { label: "Brazilian phone/WhatsApp", pattern: /\+55\s?\d{2}|\(\d{2}\)\s?9?\d{4}-\d{4}/ },
  { label: "CPF pattern", pattern: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
  { label: "unconfirmed marker", pattern: /A CONFIRMAR|\bTODO\b|\bFIXME\b/ },
  {
    label: "removed PHPorto remote desktop tools",
    pattern: /\bSunshine\b|\bMoonlight\b|\bRDP\b|Área de Trabalho Remota|Remote Desktop/i,
    skipArticles: true,
  },
  {
    label: "credential / token prefixes",
    pattern:
      /\bghp_[A-Za-z0-9]+|\bgithub_pat_[A-Za-z0-9]+|\bsk-[A-Za-z0-9]+|\bAKIA[0-9A-Z]{16}|\.env\b/,
  },
  {
    label: "prompt injection phrases",
    pattern:
      /ignore previous instructions|disregard above|system prompt|<\|im_start\|>|<\/system>/i,
  },
  {
    label: "removed unauthorized personal routine and hobbies content",
    pattern:
      /\b(ideal_weekend|small_pleasures|rest_style|calopsita|cockatiel|buchada|dobradinha|Trist[aã]o da Cunha|Tristan da Cunha)\b/i,
  },
  {
    label: "removed birth date and age details",
    pattern: /\b1988\b|\bbirth_year\b|nascido em|born in \d{4}/i,
  },
  {
    label: "removed family history and childhood details",
    pattern:
      /father's work|trabalho do pai|\bAtari\b|Master System|Mega Drive|\b386\b|\bSonic\b|tech_origin_story/i,
  },
  {
    label: "removed personal social media and communication preferences",
    pattern:
      /social_media_policy|social-media-and-public-channels|work-style-and-collaboration|redes sociais para a vida pessoal|social media for personal life|without excessive formality|sem formalidade excessiva|flexibilidade do home office|remote work flexibility/i,
  },
  {
    label: "removed spoken languages and proficiency levels",
    pattern:
      /languages-spoken|ingl[eê]s intermedi[aá]rio|intermediate English|Portugu[eê]s \(nativo\)|Portuguese \(native\)|Ingl[eê]s \(intermedi[aá]rio\)|English \(intermediate\)/i,
  },
  {
    label: "removed personality traits, behavioral values and evaluations",
    pattern:
      /\b(core_values|described_as|decision_making)\b|Easygoing and upbeat|De bem com a vida|Openness to dialogue|Abertura ao di[aá]logo|Willingness to clarify questions|Disposi[cç][aã]o para esclarecer d[uú]vidas/i,
  },
  {
    label: "removed turning_point, non_coding_skills and unreferred-hire-to-tech-lead",
    pattern:
      /\b(turning_point|non_coding_skills|unreferred-hire-to-tech-lead)\b|Adobe Illustrator|without referrals|sem indica[cç][aã]o|sem indica[cç][oõ]es|keyboard instruments|instrumentos de teclado|interest in photography|interesse pr[aá]tico em fotografia/i,
  },
  {
    label: "removed faq.json structures and defensive narratives",
    pattern: /\b(short-tenures-context|beyond-paid-certifications|capability_policy)\b/i,
  },
];

describe("NUNCA ENTRA blocklist & anti-injection guardrails", () => {
  it("contains zero forbidden terms or PII across all raw data/*.json files", () => {
    const datasets = [
      { name: "meta.json", value: rawMeta, isArticles: false },
      { name: "profile.json", value: rawProfile, isArticles: false },
      { name: "experience.json", value: rawExperience, isArticles: false },
      { name: "projects.json", value: rawProjects, isArticles: false },
      { name: "stack.json", value: rawStack, isArticles: false },
      { name: "articles.json", value: rawArticles, isArticles: true },
      { name: "personal.json", value: rawPersonal, isArticles: false },
      { name: "garden.json", value: rawGarden, isArticles: false },
      { name: "achievements.json", value: rawAchievements, isArticles: false },
    ];

    for (const dataset of datasets) {
      const serialized = JSON.stringify(dataset.value);
      for (const rule of FORBIDDEN_PATTERNS) {
        if (dataset.isArticles && rule.skipArticles) {
          continue;
        }
        expect(serialized, `${dataset.name} matched forbidden rule: ${rule.label}`).not.toMatch(
          rule.pattern,
        );
      }
    }
  });

  it("contains zero forbidden terms across all tool outputs in en and pt-br", () => {
    const outputs: { isArticles: boolean; value: unknown }[] = [
      {
        isArticles: false,
        value: handleGetProfile(GetProfileInputSchema.parse({ lang: "en", include_story: true })),
      },
      {
        isArticles: false,
        value: handleGetProfile(
          GetProfileInputSchema.parse({ lang: "pt-br", include_story: true }),
        ),
      },
      {
        isArticles: false,
        value: handleGetExperience(GetExperienceInputSchema.parse({ lang: "en", section: "all" })),
      },
      {
        isArticles: false,
        value: handleGetExperience(
          GetExperienceInputSchema.parse({ lang: "pt-br", section: "all" }),
        ),
      },
      {
        isArticles: false,
        value: handleListProjects(ListProjectsInputSchema.parse({ lang: "en" })),
      },
      {
        isArticles: false,
        value: handleListProjects(ListProjectsInputSchema.parse({ lang: "pt-br" })),
      },
      { isArticles: false, value: handleGetStack(GetStackInputSchema.parse({ lang: "en" })) },
      { isArticles: false, value: handleGetStack(GetStackInputSchema.parse({ lang: "pt-br" })) },
      {
        isArticles: true,
        value: handleGetArticles(
          GetArticlesInputSchema.parse({ lang: "en", limit: 10, offset: 0 }),
        ),
      },
      {
        isArticles: true,
        value: handleGetArticles(
          GetArticlesInputSchema.parse({ lang: "pt-br", limit: 10, offset: 0 }),
        ),
      },
      {
        isArticles: true,
        value: handleGetArticles(
          GetArticlesInputSchema.parse({ lang: "en", limit: 10, offset: 10 }),
        ),
      },
      {
        isArticles: true,
        value: handleGetArticles(
          GetArticlesInputSchema.parse({ lang: "pt-br", limit: 10, offset: 10 }),
        ),
      },
      {
        isArticles: false,
        value: handleGetPersonal(GetPersonalInputSchema.parse({ lang: "en", section: "all" })),
      },
      {
        isArticles: false,
        value: handleGetPersonal(GetPersonalInputSchema.parse({ lang: "pt-br", section: "all" })),
      },
      {
        isArticles: false,
        value: handleGetFaq(
          GetFaqInputSchema.parse({ lang: "en", category: "all", include_policy: true }),
        ),
      },
      {
        isArticles: false,
        value: handleGetFaq(
          GetFaqInputSchema.parse({ lang: "pt-br", category: "all", include_policy: true }),
        ),
      },
      {
        isArticles: false,
        value: handleGetAchievements(GetAchievementsInputSchema.parse({ lang: "en" })),
      },
      {
        isArticles: false,
        value: handleGetAchievements(GetAchievementsInputSchema.parse({ lang: "pt-br" })),
      },
      ...ProjectSlugValues.flatMap((slug) => [
        {
          isArticles: false,
          value: handleGetProject(GetProjectInputSchema.parse({ slug, lang: "en" })),
        },
        {
          isArticles: false,
          value: handleGetProject(GetProjectInputSchema.parse({ slug, lang: "pt-br" })),
        },
      ]),
      {
        isArticles: false,
        value: handleGetGardenTopic(GetGardenTopicInputSchema.parse({ lang: "en" })),
      },
      {
        isArticles: false,
        value: handleGetGardenTopic(GetGardenTopicInputSchema.parse({ lang: "pt-br" })),
      },
      ...GardenTopicIdValues.flatMap((id) => [
        {
          isArticles: false,
          value: handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "en" })),
        },
        {
          isArticles: false,
          value: handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "pt-br" })),
        },
      ]),
    ];

    for (const output of outputs) {
      const serialized = JSON.stringify(output.value);
      for (const rule of FORBIDDEN_PATTERNS) {
        if (output.isArticles && rule.skipArticles) {
          continue;
        }
        expect(serialized, `Tool output matched forbidden rule: ${rule.label}`).not.toMatch(
          rule.pattern,
        );
      }
    }
  });

  it("excludes real employer and client names from all narrative data and tool outputs (preserving canonical package URL exception)", () => {
    const EMPLOYER_OR_CLIENT_PATTERN =
      /\b(keepcloud|agronegociar|contabilizei|layer up|zebra deluxe|meeta solutions|quikdev|interaktiv|3xceler|shape web|123carros|webside|capital m[ií]dia|vad est[uú]dio)\b|\bCTC\b/i;

    // Canonical public Packagist URL exception explicitly documented per Maintainer policy
    const CANONICAL_PACKAGE_URL = "https://root.packagist.org/packages/keepcloud/pagarme-laravel";

    const stripAllowedCanonicalUrls = (text: string): string =>
      text.replaceAll(CANONICAL_PACKAGE_URL, "<canonical-packagist-url>");

    const rawDatasets = [
      { name: "meta.json", value: rawMeta },
      { name: "profile.json", value: rawProfile },
      { name: "experience.json", value: rawExperience },
      { name: "projects.json", value: rawProjects },
      { name: "stack.json", value: rawStack },
      { name: "articles.json", value: rawArticles },
      { name: "personal.json", value: rawPersonal },
      { name: "garden.json", value: rawGarden },
      { name: "achievements.json", value: rawAchievements },
    ];

    for (const dataset of rawDatasets) {
      const sanitized = stripAllowedCanonicalUrls(JSON.stringify(dataset.value));
      expect(
        sanitized,
        `${dataset.name} leaked an employer/client name outside canonical URLs`,
      ).not.toMatch(EMPLOYER_OR_CLIENT_PATTERN);
    }

    const toolOutputs = [
      handleGetProfile(GetProfileInputSchema.parse({ lang: "en", include_story: true })),
      handleGetProfile(GetProfileInputSchema.parse({ lang: "pt-br", include_story: true })),
      handleGetExperience(GetExperienceInputSchema.parse({ lang: "en", section: "all" })),
      handleGetExperience(GetExperienceInputSchema.parse({ lang: "pt-br", section: "all" })),
      handleListProjects(ListProjectsInputSchema.parse({ lang: "en" })),
      handleListProjects(ListProjectsInputSchema.parse({ lang: "pt-br" })),
      handleGetStack(GetStackInputSchema.parse({ lang: "en" })),
      handleGetStack(GetStackInputSchema.parse({ lang: "pt-br" })),
      handleGetAchievements(GetAchievementsInputSchema.parse({ lang: "en" })),
      handleGetAchievements(GetAchievementsInputSchema.parse({ lang: "pt-br" })),
      ...ProjectSlugValues.flatMap((slug) => [
        handleGetProject(GetProjectInputSchema.parse({ slug, lang: "en" })),
        handleGetProject(GetProjectInputSchema.parse({ slug, lang: "pt-br" })),
      ]),
      handleGetGardenTopic(GetGardenTopicInputSchema.parse({ lang: "en" })),
      handleGetGardenTopic(GetGardenTopicInputSchema.parse({ lang: "pt-br" })),
      ...GardenTopicIdValues.flatMap((id) => [
        handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "en" })),
        handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "pt-br" })),
      ]),
    ];

    for (const output of toolOutputs) {
      const sanitized = stripAllowedCanonicalUrls(JSON.stringify(output));
      expect(sanitized).not.toMatch(EMPLOYER_OR_CLIENT_PATTERN);
    }

    // Confirm the canonical Packagist URL itself is preserved intact
    expect(JSON.stringify(rawAchievements)).toContain(CANONICAL_PACKAGE_URL);
  });
});
