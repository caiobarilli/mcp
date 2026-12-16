import { describe, expect, it } from "vitest";
import { getPortfolioData } from "../../src/data/loader.js";
import { GardenTopicIdValues, ProjectSlugValues } from "../../src/data/schemas.js";

describe("data schemas and factual integrity", () => {
  it("loads and validates all 6 JSON datasets strictly", () => {
    const data = getPortfolioData();
    expect(data.meta.default_locale).toBe("en");
    expect(data.meta.locales).toEqual(["en", "pt-br"]);
    expect(data.projects.projects).toHaveLength(10);
    expect(data.articles.articles).toHaveLength(17);
    expect(data.personal.origin.city["pt-br"]).toBe("São Paulo, Brasil");
    expect(data.faq.faqs.length).toBeGreaterThanOrEqual(6);
    expect(data.garden.topics).toHaveLength(14);
    expect(data.achievements.milestones.length).toBeGreaterThanOrEqual(5);
  });

  it("keeps articles unique, chronologically sorted, referentially valid, and excludes pending #18", () => {
    const data = getPortfolioData();
    const articles = data.articles.articles;
    const validProjectSlugs = new Set<string>(ProjectSlugValues);

    const slugs = new Set(articles.map((a) => a.slug));
    const urls = new Set(articles.map((a) => a.url));
    expect(slugs.size).toBe(articles.length);
    expect(urls.size).toBe(articles.length);

    for (let i = 0; i < articles.length - 1; i++) {
      const current = articles[i];
      const next = articles[i + 1];
      expect(current && next && current.published_at >= next.published_at).toBe(true);
    }

    for (const article of articles) {
      expect(article.url).not.toContain("ccd61d31d051");
      if (article.related_projects) {
        for (const projectSlug of article.related_projects) {
          expect(validProjectSlugs.has(projectSlug)).toBe(true);
        }
      }
    }
  });

  it("enforces privacy safeguards and excludes removed personal content", () => {
    const data = getPortfolioData();

    expect(data.personal.personality.core_values.length).toBeGreaterThan(0);
    expect(data.personal.personality.decision_making["pt-br"].length).toBeGreaterThan(0);
    expect("birth_year" in data.personal.origin).toBe(false);
    expect("languages" in data.personal).toBe(false);
    expect("background" in data.personal).toBe(false);
    expect("described_as" in data.personal.personality).toBe(false);

    const faqIds = data.faq.faqs.map((item) => item.id);
    expect(faqIds).not.toContain("languages-spoken");
    expect(faqIds).not.toContain("work-style-and-collaboration");
    expect(faqIds).not.toContain("social-media-and-public-channels");

    const nonCodingAreas = data.achievements.non_coding_skills.map((item) => item.area.en);
    expect(nonCodingAreas).toEqual(["Design"]);

    const hermesPr = data.achievements.milestones.find((m) => m.id === "hermes-agent-pr-160350");
    expect(hermesPr?.status).toBe("open_pr");

    expect(data.faq.capability_policy.active_study).not.toContain("C#");
    expect(data.faq.capability_policy.active_study).not.toContain("Java");
    expect(data.faq.capability_policy.active_study).not.toContain("Kubernetes");
    expect(data.faq.capability_policy.proven_production).not.toContain("C#");
    expect(data.faq.capability_policy.proven_production).not.toContain("Java");

    const serialized = JSON.stringify({
      personal: data.personal,
      faq: data.faq,
      achievements: data.achievements,
    });
    expect(serialized).not.toContain("40 GB");
    expect(serialized).not.toContain("Marshall");
    expect(serialized).not.toContain("Bose");
    expect(serialized).not.toContain("1988");
  });

  it("enforces approved portfolio facts and corrections", () => {
    const data = getPortfolioData();

    // Primary B2B SaaS role period verified as 2024–2026 (without employer name)
    const primarySaasRole = data.experience.primary_roles.find(
      (role) => role.id === "saas-b2b-fullstack-2024-2026",
    );
    expect(primarySaasRole).toBeDefined();
    expect(primarySaasRole?.period).toBe("2024–2026");

    // PHPorto status corrected to paused
    const phporto = data.projects.projects.find((project) => project.slug === "phporto");
    expect(phporto).toBeDefined();
    expect(phporto?.status).toBe("paused");

    // Timezone and official public links (including Experience page and real CV PDF URLs)
    expect(data.profile.timezone).toBe("UTC-3");
    expect(Object.keys(data.profile.links).sort()).toEqual([
      "contact_page",
      "cv",
      "experience_page",
      "github",
      "linkedin",
      "medium",
      "portfolio",
    ]);
    expect(data.profile.links.experience_page.en).toBe(
      "https://caiobarilli.github.io/en/experience/",
    );
    expect(data.profile.links.experience_page["pt-br"]).toBe(
      "https://caiobarilli.github.io/pt-br/experience/",
    );
    expect(data.profile.links.cv.en).toBe(
      "https://caiobarilli.github.io/cv/caio-barilli-cv-en.pdf",
    );
    expect(data.profile.links.cv["pt-br"]).toBe(
      "https://caiobarilli.github.io/cv/caio-barilli-cv-pt-br.pdf",
    );

    // Languages inventory: PHP, Python, JavaScript, TypeScript, Java, C#, C, Rust
    const stackById = new Map(data.stack.items.map((item) => [item.id, item]));
    for (const id of ["php", "python", "javascript", "typescript", "java", "csharp", "c", "rust"]) {
      expect(stackById.has(id), `Missing language in stack.json: ${id}`).toBe(true);
    }
    expect(stackById.get("rust")?.focus).toBe("exploring");
    expect(data.faq.capability_policy.proven_production).not.toContain("Rust");
    expect(data.faq.capability_policy.active_study.some((entry) => /rust/i.test(entry))).toBe(
      false,
    );
    expect(stackById.get("rust")?.notes?.["pt-br"]).toContain("LaRust Piano");

    // Tech Lead count (3 roles)
    const techLeadCount = data.experience.earlier_roles.filter((role) => role.is_tech_lead).length;
    expect(techLeadCount).toBe(3);
  });

  it("keeps referential integrity between stack project_slugs and projects", () => {
    const data = getPortfolioData();
    const validSlugs = new Set<string>(ProjectSlugValues);

    for (const project of data.projects.projects) {
      expect(validSlugs.has(project.slug)).toBe(true);
    }

    for (const item of data.stack.items) {
      for (const slug of item.project_slugs) {
        expect(validSlugs.has(slug)).toBe(true);
      }
    }
  });

  it("validates all 14 Portfolio Garden topics with bilingual paragraph parity", () => {
    const data = getPortfolioData();
    const topics = data.garden.topics;

    expect(topics.map((topic) => topic.id)).toEqual([...GardenTopicIdValues]);
    expect(topics.map((topic) => topic.order)).toEqual([
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
      "07",
      "08",
      "09",
      "10",
      "11",
      "12",
      "13",
      "14",
    ]);

    for (const topic of topics) {
      expect(topic.paragraphs.en.length).toBeGreaterThan(0);
      expect(topic.paragraphs["pt-br"].length).toBe(topic.paragraphs.en.length);
    }
  });
});
