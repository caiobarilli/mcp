import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPortfolioData } from "../data/loader.js";
import { buildEnvelope, buildToolResult, pickLocale } from "../data/localize.js";
import { InterestsSectionSchema, LocaleSchema } from "../data/schemas.js";

export const GetInterestsInputSchema = z
  .object({
    lang: LocaleSchema.default("en"),
    section: InterestsSectionSchema.default("all"),
  })
  .strict();

export type GetInterestsInput = z.infer<typeof GetInterestsInputSchema>;

export function handleGetInterests(input: GetInterestsInput) {
  const { meta, interests } = getPortfolioData();
  const { lang, section } = input;

  const data: Record<string, unknown> = {};

  if (section === "all" || section === "hobbies") {
    data["hobbies"] = {
      favorites: interests.hobbies.favorites.map((v) => pickLocale(v, lang)),
      recent_discovery: pickLocale(interests.hobbies.recent_discovery, lang),
      hands_on_favorites: interests.hobbies.hands_on_favorites.map((v) => pickLocale(v, lang)),
      courses_and_side_creations: pickLocale(interests.hobbies.courses_and_side_creations, lang),
      ideal_weekend: pickLocale(interests.hobbies.ideal_weekend, lang),
      dislikes: interests.hobbies.dislikes.map((v) => pickLocale(v, lang)),
    };
  }

  if (section === "all" || section === "sports") {
    data["sports"] = {
      practiced: interests.sports.practiced.map((v) => pickLocale(v, lang)),
      watched: interests.sports.watched.map((v) => pickLocale(v, lang)),
      admired_figures: interests.sports.admired_figures.map((fig) => ({
        name: fig.name,
        context: pickLocale(fig.context, lang),
      })),
      memorable_experiences: interests.sports.memorable_experiences.map((v) => pickLocale(v, lang)),
      dislikes: interests.sports.dislikes.map((v) => pickLocale(v, lang)),
    };
  }

  if (section === "all" || section === "music") {
    data["music"] = {
      profile: pickLocale(interests.music.profile, lang),
      favorite_genres: interests.music.favorite_genres.map((v) => pickLocale(v, lang)),
      single_favorite:
        interests.music.single_favorite !== null
          ? pickLocale(interests.music.single_favorite, lang)
          : null,
      daily_context: pickLocale(interests.music.daily_context, lang),
      notable_experiences: interests.music.notable_experiences.map((v) => pickLocale(v, lang)),
      dislikes: interests.music.dislikes.map((v) => pickLocale(v, lang)),
    };
  }

  if (section === "all" || section === "gastronomy") {
    data["gastronomy"] = {
      culinary_influences: interests.gastronomy.culinary_influences.map((v) => pickLocale(v, lang)),
      favorite_foods: interests.gastronomy.favorite_foods.map((v) => pickLocale(v, lang)),
      favorite_drinks: interests.gastronomy.favorite_drinks.map((v) => pickLocale(v, lang)),
      disliked_drinks: interests.gastronomy.disliked_drinks.map((v) => pickLocale(v, lang)),
      cooking_and_habits: pickLocale(interests.gastronomy.cooking_and_habits, lang),
      disliked_foods: interests.gastronomy.disliked_foods.map((v) => pickLocale(v, lang)),
      sensory_notes: pickLocale(interests.gastronomy.sensory_notes, lang),
    };
  }

  if (section === "all" || section === "travel") {
    data["travel"] = {
      style_preferences: pickLocale(interests.travel.style_preferences, lang),
      current_interest: pickLocale(interests.travel.current_interest, lang),
      wishlist: interests.travel.wishlist.map((v) => pickLocale(v, lang)),
      dislikes_and_avoided: interests.travel.dislikes_and_avoided.map((v) => pickLocale(v, lang)),
    };
  }

  if (section === "all" || section === "culture") {
    data["culture"] = {
      movies_and_series: interests.culture.movies_and_series.map((v) => pickLocale(v, lang)),
      books: {
        notable: interests.culture.books.notable.map((v) => pickLocale(v, lang)),
        recent_purchase: pickLocale(interests.culture.books.recent_purchase, lang),
        reading_habit: pickLocale(interests.culture.books.reading_habit, lang),
      },
      games: {
        history: pickLocale(interests.culture.games.history, lang),
        highlights: interests.culture.games.highlights.map((v) => pickLocale(v, lang)),
        future_idea: pickLocale(interests.culture.games.future_idea, lang),
        competitive_exceptions: interests.culture.games.competitive_exceptions.map((v) =>
          pickLocale(v, lang),
        ),
      },
      creators_followed: interests.culture.creators_followed,
      entertainment_dislikes: interests.culture.entertainment_dislikes.map((v) =>
        pickLocale(v, lang),
      ),
      opinions: interests.culture.opinions.map((v) => pickLocale(v, lang)),
    };
  }

  return buildEnvelope(meta, lang, "", data);
}

export function registerGetInterestsTool(server: McpServer): void {
  server.registerTool(
    "get_interests",
    {
      title: "Get Caio Barilli Interests, Likes & Dislikes",
      description:
        "Returns Caio Barilli's hobbies, sports (practiced vs. watched, explicitly separating likes and dislikes), music, gastronomy, travel preferences, and culture/entertainment interests. Filterable by section.",
      inputSchema: GetInterestsInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => buildToolResult(handleGetInterests(GetInterestsInputSchema.parse(args))),
  );
}
