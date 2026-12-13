import { z } from "zod";

export const LocaleSchema = z.enum(["en", "pt-br"]);
export type Locale = z.infer<typeof LocaleSchema>;

export const LocalizedStringSchema = z
  .object({
    en: z.string().min(1),
    "pt-br": z.string().min(1),
  })
  .strict();
export type LocalizedString = z.infer<typeof LocalizedStringSchema>;

export const ProjectSlugValues = [
  "keeptask",
  "info4all",
  "phporto",
  "phparrot",
  "uvalab",
  "aws-terraform",
  "nextjs-tailwind-store",
  "mern",
  "mean",
  "nestauth",
] as const;
export const ProjectSlugSchema = z.enum(ProjectSlugValues);
export type ProjectSlug = z.infer<typeof ProjectSlugSchema>;

export const FlagshipSlugValues = [
  "keeptask",
  "info4all",
  "phporto",
  "phparrot",
  "uvalab",
  "aws-terraform",
] as const;
export const FlagshipSlugSchema = z.enum(FlagshipSlugValues);

export const ProjectCategorySchema = z.enum(["php", "devops-iac", "ai-agents", "typescript"]);
export const ProjectStatusSchema = z.enum(["active", "paused", "completed"]);
export const ProjectTierSchema = z.enum(["flagship", "archive"]);

export const TechTagSchema = z.enum([
  "php",
  "laravel",
  "livewire",
  "docker",
  "terraform",
  "aws",
  "wordpress",
  "nativephp",
  "python",
  "ollama",
  "typescript",
  "nodejs",
  "nextjs",
  "nestjs",
  "angular",
  "powershell",
]);

export const StackDomainSchema = z.enum(["backend", "devops-iac", "ai-agents", "frontend-legacy"]);
export const StackFocusSchema = z.enum(["primary", "secondary", "exploring"]);
export const ExperienceSectionSchema = z.enum([
  "all",
  "primary",
  "earlier",
  "education",
  "certifications",
]);
export const RoleFocusSchema = z.enum(["php-laravel", "fullstack", "devops", "ai-agents"]);

export const MetaDataSchema = z
  .object({
    schema_version: z.literal("1.0.0"),
    data_version: z.string().min(1),
    last_verified_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    source_urls: z
      .object({
        en: z.url(),
        "pt-br": z.url(),
      })
      .strict(),
    locales: z.tuple([z.literal("en"), z.literal("pt-br")]),
    default_locale: z.literal("en"),
    privacy_boundary: LocalizedStringSchema,
  })
  .strict();
export type MetaData = z.infer<typeof MetaDataSchema>;

export const ProfileDataSchema = z
  .object({
    name: z.string().min(1),
    headline: LocalizedStringSchema,
    years_experience: z.string().min(1),
    timezone: z.literal("UTC-3"),
    summary: LocalizedStringSchema,
    current_focus: z.array(LocalizedStringSchema).min(1),
    availability: LocalizedStringSchema,
    story: z.array(LocalizedStringSchema).min(1),
    links: z
      .object({
        portfolio: LocalizedStringSchema,
        experience_page: LocalizedStringSchema,
        cv: LocalizedStringSchema,
        contact_page: LocalizedStringSchema,
        github: z.url(),
        linkedin: z.url(),
        medium: z.url(),
      })
      .strict(),
  })
  .strict();
export type ProfileData = z.infer<typeof ProfileDataSchema>;

const PrimaryRoleSchema = z
  .object({
    id: z.string().min(1),
    context: LocalizedStringSchema,
    role: LocalizedStringSchema,
    period: z.string().min(1),
    location: LocalizedStringSchema,
    summary: LocalizedStringSchema,
    stack: z.array(z.string().min(1)).min(1),
    is_tech_lead: z.boolean(),
  })
  .strict();

const EarlierRoleSchema = z
  .object({
    id: z.string().min(1),
    context: LocalizedStringSchema,
    role: LocalizedStringSchema,
    period: z.string().min(1),
    summary: LocalizedStringSchema,
    is_tech_lead: z.boolean(),
  })
  .strict();

const EducationItemSchema = z
  .object({
    institution: LocalizedStringSchema,
    degree: LocalizedStringSchema,
    period: z.string().min(1),
    hours: z.number().int().positive().optional(),
    status: LocalizedStringSchema,
  })
  .strict();

const CertificationItemSchema = z
  .object({
    title: LocalizedStringSchema,
    issuer: z.string().min(1),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .nullable(),
    type: z.enum(["certificate", "course"]),
    original_language: LocaleSchema,
  })
  .strict();

export const ExperienceDataSchema = z
  .object({
    official_sources: z
      .object({
        experience_page: LocalizedStringSchema,
        cv: LocalizedStringSchema,
        note: LocalizedStringSchema,
      })
      .strict(),
    primary_roles: z.array(PrimaryRoleSchema).min(1),
    earlier_roles: z.array(EarlierRoleSchema).min(1),
    education: z.array(EducationItemSchema).min(1),
    certifications: z.array(CertificationItemSchema).min(1),
  })
  .strict();
export type ExperienceData = z.infer<typeof ExperienceDataSchema>;

const ProjectMetricSchema = z
  .object({
    label: LocalizedStringSchema,
    value: z.string().min(1),
  })
  .strict();

const ProjectAdrSchema = z
  .object({
    id: z.string().min(1).optional(),
    title: LocalizedStringSchema,
    decision: LocalizedStringSchema,
  })
  .strict();

const ProjectItemSchema = z
  .object({
    slug: ProjectSlugSchema,
    title: LocalizedStringSchema,
    tier: ProjectTierSchema,
    status: ProjectStatusSchema,
    category: z.array(ProjectCategorySchema).min(1),
    year: z.string().min(1),
    type: LocalizedStringSchema,
    summary: LocalizedStringSchema,
    role_and_ownership: LocalizedStringSchema,
    problem: LocalizedStringSchema,
    solution: LocalizedStringSchema,
    metrics: z.array(ProjectMetricSchema),
    highlights: z.array(LocalizedStringSchema).min(1),
    adrs: z.array(ProjectAdrSchema),
    stack: z.array(z.string().min(1)).min(1),
    tech_tags: z.array(TechTagSchema).min(1),
    links: z
      .object({
        case_study: LocalizedStringSchema,
        repository: z.url().optional(),
        product_site: z.url().optional(),
        source_visibility: z.enum(["public", "private"]),
      })
      .strict(),
  })
  .strict();

export const ProjectsDataSchema = z
  .object({
    projects: z.array(ProjectItemSchema).length(10),
  })
  .strict();
export type ProjectsData = z.infer<typeof ProjectsDataSchema>;
export type ProjectItem = z.infer<typeof ProjectItemSchema>;

const StackItemSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    domain: StackDomainSchema,
    focus: StackFocusSchema,
    notes: LocalizedStringSchema.optional(),
    project_slugs: z.array(ProjectSlugSchema),
  })
  .strict();

export const StackDataSchema = z
  .object({
    items: z.array(StackItemSchema).min(1),
  })
  .strict();
export type StackData = z.infer<typeof StackDataSchema>;

export const ArticleCategorySchema = z.enum([
  "homelab",
  "devops-iac",
  "ai-agents",
  "windows",
  "web-backend",
]);
export type ArticleCategory = z.infer<typeof ArticleCategorySchema>;

const ArticleItemSchema = z
  .object({
    slug: z.string().min(1),
    title: LocalizedStringSchema,
    summary: LocalizedStringSchema,
    published_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    url: z.url(),
    original_language: z.literal("pt-br"),
    topics: z.array(z.string().min(1)).min(1),
    category: ArticleCategorySchema.optional(),
    series: z.string().min(1).optional(),
    related_projects: z.array(ProjectSlugSchema).min(1).optional(),
    featured: z.boolean().optional(),
    word_count: z.number().int().positive().optional(),
  })
  .strict();

export const ArticlesDataSchema = z
  .object({
    articles: z.array(ArticleItemSchema).min(1),
  })
  .strict();
export type ArticlesData = z.infer<typeof ArticlesDataSchema>;

export const PersonalSectionSchema = z.enum(["all", "origin", "personality", "lifestyle"]);
export type PersonalSection = z.infer<typeof PersonalSectionSchema>;

const PersonalLanguageSchema = z
  .object({
    code: LocaleSchema,
    name: LocalizedStringSchema,
    level: LocalizedStringSchema,
  })
  .strict();

export const PersonalDataSchema = z
  .object({
    origin: z
      .object({
        city: LocalizedStringSchema,
        birth_year: z.number().int().min(1900).max(2100),
        city_relationship: LocalizedStringSchema,
      })
      .strict(),
    languages: z.array(PersonalLanguageSchema).min(1),
    background: z
      .object({
        formative_experiences: LocalizedStringSchema,
        tech_origin_story: LocalizedStringSchema,
        public_positioning: LocalizedStringSchema,
        social_media_policy: LocalizedStringSchema,
      })
      .strict(),
    personality: z
      .object({
        core_values: z.array(LocalizedStringSchema).min(1),
        described_as: z.array(LocalizedStringSchema).min(1),
        communication_style: LocalizedStringSchema,
        decision_making: LocalizedStringSchema,
        behavioral_dislikes: z.array(LocalizedStringSchema).min(1),
      })
      .strict(),
    lifestyle: z
      .object({
        daily_rhythm: LocalizedStringSchema,
        favorite_environment: LocalizedStringSchema,
        small_pleasures: LocalizedStringSchema,
        situational_dislikes: LocalizedStringSchema,
        rest_style: LocalizedStringSchema,
      })
      .strict(),
  })
  .strict();
export type PersonalData = z.infer<typeof PersonalDataSchema>;

export const InterestsSectionSchema = z.enum([
  "all",
  "hobbies",
  "sports",
  "music",
  "gastronomy",
  "travel",
  "culture",
]);
export type InterestsSection = z.infer<typeof InterestsSectionSchema>;

const AdmiredFigureSchema = z
  .object({
    name: z.string().min(1),
    context: LocalizedStringSchema,
  })
  .strict();

const CreatorItemSchema = z
  .object({
    name: z.string().min(1),
    topics: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const InterestsDataSchema = z
  .object({
    hobbies: z
      .object({
        favorites: z.array(LocalizedStringSchema).min(1),
        recent_discovery: LocalizedStringSchema,
        hands_on_favorites: z.array(LocalizedStringSchema).min(1),
        courses_and_side_creations: LocalizedStringSchema,
        ideal_weekend: LocalizedStringSchema,
        dislikes: z.array(LocalizedStringSchema).min(1),
      })
      .strict(),
    sports: z
      .object({
        practiced: z.array(LocalizedStringSchema),
        watched: z.array(LocalizedStringSchema),
        admired_figures: z.array(AdmiredFigureSchema),
        memorable_experiences: z.array(LocalizedStringSchema),
        dislikes: z.array(LocalizedStringSchema),
      })
      .strict(),
    music: z
      .object({
        profile: LocalizedStringSchema,
        favorite_genres: z.array(LocalizedStringSchema).min(1),
        single_favorite: LocalizedStringSchema.nullable(),
        daily_context: LocalizedStringSchema,
        notable_experiences: z.array(LocalizedStringSchema),
        dislikes: z.array(LocalizedStringSchema),
      })
      .strict(),
    gastronomy: z
      .object({
        culinary_influences: z.array(LocalizedStringSchema).min(1),
        favorite_foods: z.array(LocalizedStringSchema).min(1),
        favorite_drinks: z.array(LocalizedStringSchema).min(1),
        disliked_drinks: z.array(LocalizedStringSchema),
        cooking_and_habits: LocalizedStringSchema,
        disliked_foods: z.array(LocalizedStringSchema),
        sensory_notes: LocalizedStringSchema,
      })
      .strict(),
    travel: z
      .object({
        style_preferences: LocalizedStringSchema,
        current_interest: LocalizedStringSchema,
        wishlist: z.array(LocalizedStringSchema),
        dislikes_and_avoided: z.array(LocalizedStringSchema),
      })
      .strict(),
    culture: z
      .object({
        movies_and_series: z.array(LocalizedStringSchema),
        books: z
          .object({
            notable: z.array(LocalizedStringSchema),
            recent_purchase: LocalizedStringSchema,
            reading_habit: LocalizedStringSchema,
          })
          .strict(),
        games: z
          .object({
            history: LocalizedStringSchema,
            highlights: z.array(LocalizedStringSchema).min(1),
            future_idea: LocalizedStringSchema,
            competitive_exceptions: z.array(LocalizedStringSchema),
          })
          .strict(),
        creators_followed: z.array(CreatorItemSchema).min(1),
        entertainment_dislikes: z.array(LocalizedStringSchema),
        opinions: z.array(LocalizedStringSchema),
      })
      .strict(),
  })
  .strict();
export type InterestsData = z.infer<typeof InterestsDataSchema>;

export const FaqCategorySchema = z.enum([
  "all",
  "capability",
  "career",
  "collaboration",
  "profile",
]);
export type FaqCategory = z.infer<typeof FaqCategorySchema>;

const FaqItemSchema = z
  .object({
    id: z.string().min(1),
    category: z.enum(["capability", "career", "collaboration", "profile"]),
    question: LocalizedStringSchema,
    answer: LocalizedStringSchema,
    evidence_type: z.enum(["fact", "policy", "preference"]),
    tags: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const FaqDataSchema = z
  .object({
    capability_policy: z
      .object({
        proven_production: z.array(z.string().min(1)).min(1),
        project_experience: z.array(z.string().min(1)).min(1),
        active_study: z.array(z.string().min(1)).min(1),
        assessment_rules: z.array(LocalizedStringSchema).min(1),
      })
      .strict(),
    faqs: z.array(FaqItemSchema).min(1),
  })
  .strict();
export type FaqData = z.infer<typeof FaqDataSchema>;

const AchievementMilestoneSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["career", "open_source", "academic", "independent"]),
    title: LocalizedStringSchema,
    summary: LocalizedStringSchema,
    status: z.enum(["completed", "published", "open_pr", "ongoing"]),
    evidence_url: z.url().optional(),
    related_project_slug: ProjectSlugSchema.optional(),
  })
  .strict();

const NonCodingSkillSchema = z
  .object({
    area: LocalizedStringSchema,
    summary: LocalizedStringSchema,
  })
  .strict();

export const AchievementsDataSchema = z
  .object({
    milestones: z.array(AchievementMilestoneSchema).min(1),
    turning_point: z
      .object({
        title: LocalizedStringSchema,
        summary: LocalizedStringSchema,
      })
      .strict(),
    non_coding_skills: z.array(NonCodingSkillSchema).min(1),
  })
  .strict();
export type AchievementsData = z.infer<typeof AchievementsDataSchema>;

export const GardenTopicIdValues = [
  "lavanda",
  "girassol",
  "rosa",
  "orquidea",
  "tomate",
  "coleus",
  "bromelia",
  "morango",
  "bordo",
  "monstera",
  "oregano",
  "salvia",
  "espada",
  "jiboia",
] as const;
export const GardenTopicIdSchema = z.enum(GardenTopicIdValues);
export type GardenTopicId = z.infer<typeof GardenTopicIdSchema>;

const GardenTopicItemSchema = z
  .object({
    id: GardenTopicIdSchema,
    order: z.string().regex(/^\d{2}$/),
    plant_name: LocalizedStringSchema,
    competency: LocalizedStringSchema,
    keywords: z.array(z.string().min(1)).min(1),
    paragraphs: z
      .object({
        en: z.array(z.string().min(1)).min(1),
        "pt-br": z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict();

export const GardenDataSchema = z
  .object({
    topics: z.array(GardenTopicItemSchema).length(14),
  })
  .strict();
export type GardenData = z.infer<typeof GardenDataSchema>;
export type GardenTopicItem = z.infer<typeof GardenTopicItemSchema>;
