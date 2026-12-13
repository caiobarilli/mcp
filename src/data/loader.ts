import rawAchievements from "../../data/achievements.json";
import rawArticles from "../../data/articles.json";
import rawExperience from "../../data/experience.json";
import rawFaq from "../../data/faq.json";
import rawGarden from "../../data/garden.json";
import rawInterests from "../../data/interests.json";
import rawMeta from "../../data/meta.json";
import rawPersonal from "../../data/personal.json";
import rawProfile from "../../data/profile.json";
import rawProjects from "../../data/projects.json";
import rawStack from "../../data/stack.json";
import {
  AchievementsDataSchema,
  ArticlesDataSchema,
  ExperienceDataSchema,
  FaqDataSchema,
  GardenDataSchema,
  InterestsDataSchema,
  MetaDataSchema,
  PersonalDataSchema,
  ProfileDataSchema,
  ProjectsDataSchema,
  StackDataSchema,
  type AchievementsData,
  type ArticlesData,
  type ExperienceData,
  type FaqData,
  type GardenData,
  type InterestsData,
  type MetaData,
  type PersonalData,
  type ProfileData,
  type ProjectsData,
  type StackData,
} from "./schemas.js";

export type PortfolioData = {
  readonly meta: MetaData;
  readonly profile: ProfileData;
  readonly experience: ExperienceData;
  readonly projects: ProjectsData;
  readonly stack: StackData;
  readonly articles: ArticlesData;
  readonly personal: PersonalData;
  readonly interests: InterestsData;
  readonly faq: FaqData;
  readonly garden: GardenData;
  readonly achievements: AchievementsData;
};

let cachedData: PortfolioData | undefined;

export function getPortfolioData(): PortfolioData {
  if (cachedData !== undefined) {
    return cachedData;
  }

  cachedData = Object.freeze({
    meta: MetaDataSchema.parse(rawMeta),
    profile: ProfileDataSchema.parse(rawProfile),
    experience: ExperienceDataSchema.parse(rawExperience),
    projects: ProjectsDataSchema.parse(rawProjects),
    stack: StackDataSchema.parse(rawStack),
    articles: ArticlesDataSchema.parse(rawArticles),
    personal: PersonalDataSchema.parse(rawPersonal),
    interests: InterestsDataSchema.parse(rawInterests),
    faq: FaqDataSchema.parse(rawFaq),
    garden: GardenDataSchema.parse(rawGarden),
    achievements: AchievementsDataSchema.parse(rawAchievements),
  });

  return cachedData;
}
