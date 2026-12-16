import { describe, expect, it } from "vitest";
import { buildToolResult, MAX_RESPONSE_BYTES } from "../../src/data/localize.js";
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

describe("tools deterministic logic and response budgets", () => {
  it("defaults lang to en across tools", () => {
    const profile = handleGetProfile(GetProfileInputSchema.parse({}));
    expect(profile.meta.lang).toBe("en");
    expect(profile.data["timezone"]).toBe("UTC-3");
    expect(profile.data["story"]).toBeUndefined();

    const profileWithStory = handleGetProfile(
      GetProfileInputSchema.parse({ lang: "pt-br", include_story: true }),
    );
    expect(profileWithStory.meta.lang).toBe("pt-br");
    expect(Array.isArray(profileWithStory.data["story"])).toBe(true);
  });

  it("returns all 10 projects when list_projects has no filters", () => {
    const result = handleListProjects(ListProjectsInputSchema.parse({}));
    expect(result.data.total).toBe(10);

    const paused = handleListProjects(ListProjectsInputSchema.parse({ status: "paused" }));
    expect(paused.data.total).toBe(2);

    const flagships = handleListProjects(ListProjectsInputSchema.parse({ tier: "flagship" }));
    expect(flagships.data.total).toBe(6);

    const laravel = handleListProjects(ListProjectsInputSchema.parse({ tech: "laravel" }));
    expect(laravel.data.total).toBe(3);
  });

  it("filters get_experience by section", () => {
    const primaryOnly = handleGetExperience(GetExperienceInputSchema.parse({ section: "primary" }));
    expect(primaryOnly.data["primary_roles"]).toBeDefined();
    expect(primaryOnly.data["earlier_roles"]).toBeUndefined();

    const educationOnly = handleGetExperience(
      GetExperienceInputSchema.parse({ lang: "pt-br", section: "education" }),
    );
    expect(educationOnly.data["education"]).toBeDefined();
    expect(educationOnly.data["primary_roles"]).toBeUndefined();
  });

  it("filters get_stack by domain and focus", () => {
    const devops = handleGetStack(
      GetStackInputSchema.parse({ domain: "devops-iac", focus: "primary" }),
    );
    expect(devops.data.total > 0).toBe(true);
  });

  it("limits get_articles cleanly and marks original_language pt-br", () => {
    const defaultResult = handleGetArticles(GetArticlesInputSchema.parse({}));
    expect(defaultResult.data.total).toBe(3);
    expect(defaultResult.data.total_available).toBe(17);
    expect(defaultResult.data.has_more).toBe(true);

    const result = handleGetArticles(GetArticlesInputSchema.parse({ lang: "en", limit: 2 }));
    expect(result.data.total).toBe(2);
    expect(result.data.offset).toBe(0);
    expect(result.data.has_more).toBe(true);
    expect(result.data.articles.map((a) => a.original_language)).toEqual(["pt-br", "pt-br"]);
  });

  it("paginates and filters get_articles by category, topic, project, featured and query", () => {
    const page2 = handleGetArticles(GetArticlesInputSchema.parse({ limit: 5, offset: 5 }));
    expect(page2.data.total).toBe(5);
    expect(page2.data.offset).toBe(5);
    expect(page2.data.total_available).toBe(17);
    expect(page2.data.has_more).toBe(true);

    const lastPage = handleGetArticles(GetArticlesInputSchema.parse({ limit: 10, offset: 10 }));
    expect(lastPage.data.total).toBe(7);
    expect(lastPage.data.has_more).toBe(false);

    const homelab = handleGetArticles(
      GetArticlesInputSchema.parse({ category: "homelab", limit: 10 }),
    );
    expect(homelab.data.total).toBeGreaterThanOrEqual(4);
    expect(homelab.data.articles.every((a) => a.category === "homelab")).toBe(true);

    const wp = handleGetArticles(GetArticlesInputSchema.parse({ topic: "wordpress", limit: 10 }));
    expect(wp.data.total).toBe(3);

    const keeptask = handleGetArticles(
      GetArticlesInputSchema.parse({ project: "keeptask", limit: 10 }),
    );
    expect(keeptask.data.total).toBe(3);

    const featured = handleGetArticles(GetArticlesInputSchema.parse({ featured: true, limit: 10 }));
    expect(featured.data.total).toBe(3);

    const queried = handleGetArticles(
      GetArticlesInputSchema.parse({ lang: "pt-br", query: "maquinas", limit: 10 }),
    );
    expect(queried.data.total).toBe(2);
  });

  it("preserves compatibility on get_personal, get_faq and returns cleaned get_achievements", () => {
    const personalOrigin = handleGetPersonal(
      GetPersonalInputSchema.parse({ lang: "pt-br", section: "origin" }),
    );
    expect(personalOrigin.data["origin"]).toEqual({ city: "São Paulo, Brasil" });
    expect(personalOrigin.data["personality"]).toBeUndefined();
    expect(personalOrigin.data["languages"]).toBeUndefined();
    expect(personalOrigin.data["background"]).toBeUndefined();

    const personalPersonality = handleGetPersonal(
      GetPersonalInputSchema.parse({ lang: "pt-br", section: "personality" }),
    );
    expect(personalPersonality.data).toEqual({});

    const capabilityFaq = handleGetFaq(
      GetFaqInputSchema.parse({ lang: "pt-br", category: "capability", include_policy: true }),
    );
    expect(capabilityFaq.data.total).toBe(0);
    expect(capabilityFaq.data.faqs).toEqual([]);

    const larustFaq = handleGetFaq(
      GetFaqInputSchema.parse({ lang: "pt-br", tag: "larust-piano", include_policy: false }),
    );
    expect(larustFaq.data.total).toBe(0);
    expect(larustFaq.data.faqs).toEqual([]);

    const achievements = handleGetAchievements(GetAchievementsInputSchema.parse({ lang: "en" }));
    expect(achievements.data.total_milestones).toBe(8);
    expect(achievements.data.milestones.some((m) => m.id === "unreferred-hire-to-tech-lead")).toBe(
      false,
    );
    expect("turning_point" in achievements.data).toBe(false);
    expect("non_coding_skills" in achievements.data).toBe(false);
  });

  it("retrieves Portfolio Garden index and all 14 topics by id or competency", () => {
    const indexPt = handleGetGardenTopic(GetGardenTopicInputSchema.parse({ lang: "pt-br" }));
    expect(indexPt.data.mode).toBe("index");
    if (indexPt.data.mode === "index") {
      expect(indexPt.data.total).toBe(14);
      expect(indexPt.data.topics).toHaveLength(14);
    }

    for (const id of GardenTopicIdValues) {
      const topicEn = handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "en" }));
      const topicPt = handleGetGardenTopic(GetGardenTopicInputSchema.parse({ id, lang: "pt-br" }));
      expect(topicEn.data.mode).toBe("topic");
      expect(topicPt.data.mode).toBe("topic");
      if (topicEn.data.mode === "topic" && topicPt.data.mode === "topic") {
        expect(topicEn.data.id).toBe(id);
        expect(topicPt.data.id).toBe(id);
        expect(topicEn.data.paragraphs.length).toBeGreaterThan(0);
        expect(topicPt.data.paragraphs.length).toBe(topicEn.data.paragraphs.length);
      }
    }

    const byCompetency = handleGetGardenTopic(
      GetGardenTopicInputSchema.parse({ lang: "pt-br", competency: "Bancos de Dados" }),
    );
    expect(byCompetency.data.mode).toBe("topic");
    if (byCompetency.data.mode === "topic") {
      expect(byCompetency.data.id).toBe("bordo");
    }

    const byPlantEn = handleGetGardenTopic(
      GetGardenTopicInputSchema.parse({ lang: "en", competency: "Pothos" }),
    );
    expect(byPlantEn.data.mode).toBe("topic");
    if (byPlantEn.data.mode === "topic") {
      expect(byPlantEn.data.id).toBe("jiboia");
    }

    const notFound = handleGetGardenTopic(
      GetGardenTopicInputSchema.parse({ lang: "en", competency: "quantum-blockchain" }),
    );
    expect(notFound.data.mode).toBe("not_found");
    if (notFound.data.mode === "not_found") {
      expect(notFound.data.available_topics).toHaveLength(14);
    }
  });

  it("keeps every tool response under 16 KB in both locales", () => {
    const payloads = [
      handleGetProfile(GetProfileInputSchema.parse({ lang: "en", include_story: true })),
      handleGetProfile(GetProfileInputSchema.parse({ lang: "pt-br", include_story: true })),
      handleGetExperience(GetExperienceInputSchema.parse({ lang: "en", section: "all" })),
      handleGetExperience(GetExperienceInputSchema.parse({ lang: "pt-br", section: "all" })),
      handleListProjects(ListProjectsInputSchema.parse({ lang: "en" })),
      handleListProjects(ListProjectsInputSchema.parse({ lang: "pt-br" })),
      handleGetStack(GetStackInputSchema.parse({ lang: "en" })),
      handleGetStack(GetStackInputSchema.parse({ lang: "pt-br" })),
      handleGetArticles(GetArticlesInputSchema.parse({ lang: "en", limit: 10, offset: 0 })),
      handleGetArticles(GetArticlesInputSchema.parse({ lang: "pt-br", limit: 10, offset: 0 })),
      handleGetArticles(GetArticlesInputSchema.parse({ lang: "en", limit: 10, offset: 10 })),
      handleGetArticles(GetArticlesInputSchema.parse({ lang: "pt-br", limit: 10, offset: 10 })),
      handleGetPersonal(GetPersonalInputSchema.parse({ lang: "en", section: "all" })),
      handleGetPersonal(GetPersonalInputSchema.parse({ lang: "pt-br", section: "all" })),
      handleGetFaq(GetFaqInputSchema.parse({ lang: "en", category: "all", include_policy: true })),
      handleGetFaq(
        GetFaqInputSchema.parse({ lang: "pt-br", category: "all", include_policy: true }),
      ),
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

    for (const payload of payloads) {
      const result = buildToolResult(payload);
      const bytes = new TextEncoder().encode(result.content[0].text).byteLength;
      expect(bytes).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
    }
  });
});
