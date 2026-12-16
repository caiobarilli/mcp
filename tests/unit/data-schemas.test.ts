import { describe, expect, it } from "vitest";
import { getPortfolioData } from "../../src/data/loader.js";
import { GardenTopicIdValues, ProjectSlugValues } from "../../src/data/schemas.js";

describe("data schemas and factual integrity", () => {
  it("loads and validates all 9 JSON datasets strictly", () => {
    const data = getPortfolioData();
    expect(data.meta.default_locale).toBe("en");
    expect(data.meta.locales).toEqual(["en", "pt-br"]);
    expect(data.projects.projects).toHaveLength(10);
    expect(data.articles.articles).toHaveLength(17);
    expect(data.personal.origin.city.en).toBe("São Paulo, Brazil");
    expect(data.personal.origin.city["pt-br"]).toBe("São Paulo, Brasil");
    expect(Object.keys(data.personal)).toEqual(["origin"]);
    expect(data.garden.topics).toHaveLength(14);
    expect(data.achievements.milestones).toHaveLength(8);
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

  it("enforces structural cleanup and privacy safeguards", () => {
    const data = getPortfolioData();

    expect(Object.keys(data.personal)).toEqual(["origin"]);
    expect(Object.keys(data.personal.origin)).toEqual(["city"]);

    expect(Object.keys(data.achievements)).toEqual(["milestones"]);
    expect(data.achievements.milestones.some((m) => m.id === "unreferred-hire-to-tech-lead")).toBe(
      false,
    );

    const hermesPr = data.achievements.milestones.find((m) => m.id === "hermes-agent-pr-160350");
    expect(hermesPr?.status).toBe("open_pr");

    expect(data.meta.privacy_boundary.en).toMatch(/professional/i);
    expect(data.meta.privacy_boundary["pt-br"]).toMatch(/profissional/i);

    const serialized = JSON.stringify({
      personal: data.personal,
      achievements: data.achievements,
      profile: data.profile,
      stack: data.stack,
    });
    expect(serialized).not.toContain("40 GB");
    expect(serialized).not.toContain("Marshall");
    expect(serialized).not.toContain("Bose");
    expect(serialized).not.toContain("1988");
    expect(serialized).not.toContain("personality");
    expect(serialized).not.toContain("turning_point");
    expect(serialized).not.toContain("non_coding_skills");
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
    expect(stackById.get("rust")?.notes?.["pt-br"]).toContain("LaRust Piano");
    expect(stackById.get("java")?.notes?.en).toMatch(/Historical knowledge/i);
    expect(stackById.get("csharp")?.notes?.en).toMatch(/Historical knowledge/i);
    expect(stackById.get("php")?.notes?.en).toMatch(/Professional experience/i);
    expect(stackById.get("aws")?.notes?.en).toMatch(/active study/i);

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
