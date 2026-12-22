import type { CatalogSearchData } from "@/data/page-data";
import { MAX_CATALOG_ANIME, MAX_SEARCH_INDEX_BYTES } from "@/data/catalog-limits";
import { buildAnimeSearchText, buildThemeSearchText, matchesCatalogSearchTokens, normalizeCatalogSearchText, tokenizeCatalogSearchQuery } from "@/utils/catalog-search";
import { creditRoleLabel } from "@/utils/theme";

function compactSearchText(normalized: string): string {
  // Queries match within space-delimited words. A word already covered by a
  // longer word in this field contributes no additional matches or routing features.
  const words = [...new Set(normalized.split(" "))];
  return words.filter((word) => !words.some((other) => other.length > word.length && other.includes(word))).join(" ");
}

function withoutDisplayWords(text: string, display: string): string {
  return text.split(" ").filter((word) => !display.includes(word)).join(" ");
}

// Use the same extraction for indexing and matching. Keep the role labels
// out of general search, and keep any name fragments missing from the display
// (including names that contain the separator) in the per-scope fields.
function displayedCreditNames(credits: string): string {
  if (!credits) return "";
  return normalizeCatalogSearchText(credits.split(" · ").map((item) => item.slice(item.indexOf("：") + 1)).join(" "));
}

function usageTerms(type: string, sequence: number): string {
  const key = type.toLowerCase();
  return `${key} ${key}${sequence} theme`;
}

// Avoid repeating three long field names for every use in the decoded index.
// The wire codec still carries the same three independent text fields.
type ExtraTerms = [general: string, song: string, creators: string];

export function buildCatalogSearchIndex(entries: CatalogSearchData["entries"]) {
  if (entries.length > MAX_CATALOG_ANIME) throw new Error("Catalogue search entry limit exceeded");
  return entries.map(({ anime, season, seasons }) => ({
    slug: anime.slug,
    titleJa: anime.titleJa,
    titleZhHant: anime.titleZhHant,
    titleRomaji: anime.titleRomaji,
    availability: anime.themeAvailability,
    editorialWeekday: anime.editorialWeekday,
    seasonId: season.id,
    seasons,
    searchText: compactSearchText(normalizeCatalogSearchText(seasons.map((membership) => buildAnimeSearchText(anime, membership)).join(" "))),
    themes: anime.themes.map((theme) => {
      const titleSearchText = compactSearchText(normalizeCatalogSearchText([theme.titleJa, theme.titleZhHant, theme.titleRomaji, theme.usageLabel, theme.versionLabel, ...(theme.recordings ?? []).map((recording) => recording.title), ...(theme.releases ?? []).map((release) => release.title)].filter(Boolean).join(" ")));
      // Display fields are already present on every row. Keep only the
      // additional words needed for each scope, including role labels only
      // in creator searches. Tokens never span a space.
      const title = normalizeCatalogSearchText(theme.titleJa);
      const artist = normalizeCatalogSearchText(theme.artistDisplayName);
      const credits = theme.credits.filter((credit) => credit.role !== "vocals").map((credit) => `${creditRoleLabel(credit.role)}：${credit.name}`).join(" · ");
      const people = `${artist} ${displayedCreditNames(credits)}`;
      const searchText = withoutDisplayWords(compactSearchText(buildThemeSearchText(theme)), `${titleSearchText} ${people} ${usageTerms(theme.type, theme.sequence)}`);
      // Missing memberships inherit all work seasons in the search index.
      // An explicit empty list still means the use has no confirmed quarter.
      const useSeasons = theme.seasonIds;
      const coversWork = useSeasons?.length === seasons.length && seasons.length > 0
        && seasons.every(({ id }) => useSeasons.includes(id));
      return {
        id: theme.id,
        ...(useSeasons && !coversWork ? { seasonIds: useSeasons } : {}),
        type: theme.type,
        sequence: theme.sequence,
        titleJa: theme.titleJa,
        artistDisplayName: theme.artistDisplayName,
        hasOfficialVideo: theme.videos.length > 0 || theme.links.some((link) => (
          link.platform === "YouTube" && link.linkType === "direct_track"
          && theme.evidence?.some((evidence) => evidence.target === "link" && evidence.targetId === link.url
            && evidence.sourceUrls.some((url) => theme.sources.some((source) => source.url === url && source.role === "first_party")))
        )),
        credits,
        terms: [
          searchText,
          withoutDisplayWords(titleSearchText, title),
          withoutDisplayWords(compactSearchText(normalizeCatalogSearchText([theme.artistDisplayName, ...theme.credits.map((credit) => `${credit.name} ${credit.groupName ?? ""} ${creditRoleLabel(credit.role)}`), ...(theme.recordings ?? []).flatMap((recording) => (recording.credits ?? []).map((credit) => credit.name))].join(" "))), people)
        ] satisfies ExtraTerms
      };
    })
  }));
}

export type CatalogSearchIndex = ReturnType<typeof buildCatalogSearchIndex>;
export type CatalogSearchOptions = {
  query: string;
  scope: "all" | "anime" | "songs" | "creators";
  year: string;
  quarter: string;
  type: "all" | "OP" | "ED" | "IN" | "TS";
};
export function serializeCatalogSearchIndex(index: CatalogSearchIndex): string {
  const serialized = JSON.stringify(index).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  if (new TextEncoder().encode(serialized).byteLength > MAX_SEARCH_INDEX_BYTES) {
    throw new Error("Catalogue search index byte limit exceeded");
  }
  return serialized;
}

type IndexedTheme = CatalogSearchIndex[number]["themes"][number];

export function songSearchText(theme: IndexedTheme): string {
  return `${normalizeCatalogSearchText(theme.titleJa)} ${theme.terms[1]}`;
}

export function creatorSearchText(theme: IndexedTheme): string {
  return `${normalizeCatalogSearchText(theme.artistDisplayName)} ${displayedCreditNames(theme.credits)} ${theme.terms[2]}`;
}

export function allThemeSearchText(theme: IndexedTheme): string {
  return `${songSearchText(theme)} ${normalizeCatalogSearchText(theme.artistDisplayName)} ${displayedCreditNames(theme.credits)} ${usageTerms(theme.type, theme.sequence)} ${theme.terms[0]}`;
}

export function searchCatalog(index: CatalogSearchIndex, options: CatalogSearchOptions) {
  const tokens = tokenizeCatalogSearchQuery(options.query);
  const scopedToSeason = Boolean(options.year || options.quarter);
  return index.flatMap((anime) => {
    const membership = anime.seasons.find((season) => scopedToSeason
      ? (!options.year || String(season.year) === options.year) && (!options.quarter || season.quarter === options.quarter)
      : season.id === anime.seasonId
    );
    if (!membership) return [];
    const animeMatches = matchesCatalogSearchTokens(anime.searchText, tokens);
    const themes = anime.themes.filter((theme) => {
      if (theme.seasonIds && (theme.seasonIds.length || options.year || options.quarter) && !anime.seasons.some((season) =>
        theme.seasonIds!.includes(season.id) &&
        (!options.year || String(season.year) === options.year) &&
        (!options.quarter || season.quarter === options.quarter)
      )) return false;
      if (options.type !== "all" && theme.type !== options.type) return false;
      if (options.scope === "anime") return animeMatches;
      if (options.scope === "songs") return matchesCatalogSearchTokens(songSearchText(theme), tokens);
      if (options.scope === "creators") return matchesCatalogSearchTokens(creatorSearchText(theme), tokens);
      return animeMatches || matchesCatalogSearchTokens(`${anime.searchText} ${allThemeSearchText(theme)}`, tokens);
    });
    const includeEmpty = options.type === "all" && (options.scope === "all" || options.scope === "anime") && animeMatches;
    return themes.length || includeEmpty ? [{ anime, themes, season: membership }] : [];
  });
}
