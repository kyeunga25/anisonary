import type { CatalogSearchData } from "@/data/page-data";
import { MAX_CATALOG_ANIME, MAX_SEARCH_INDEX_BYTES } from "@/data/catalog-limits";
import { buildAnimeSearchText, buildThemeSearchText, matchesCatalogSearchTokens, normalizeCatalogSearchText, tokenizeCatalogSearchQuery } from "@/utils/catalog-search";
import { creditRoleLabel } from "@/utils/theme";
import { compactAnimeMetadata, expandCompactTheme, type CompactSearchIndex, type CompactSearchTheme, type SearchableCatalog } from "@/utils/catalog-search-compact";

function compactSearchText(normalized: string): string {
  // Queries match within space-delimited words. A word already covered by a
  // longer word in this field contributes no additional matches or routing features.
  const words = [...new Set(normalized.split(" "))];
  return words.filter((word) => !words.some((other) => other.length > word.length && other.includes(word))).join(" ");
}

function withoutDisplayWords(text: string, display: string): string {
  return text.split(" ").filter((word) => !display.includes(word)).join(" ");
}

function usageTerms(type: string, sequence: number): string {
  const key = type.toLowerCase();
  return `${key} ${key}${sequence} theme`;
}

// Avoid repeating three long field names for every use in the decoded index.
// The wire codec still carries the same three independent text fields.
type ExtraTerms = [general: string, song: string, creators: string];

type WorkTitles = {
  titleJa: string;
  titleZhHant?: string | undefined;
  titleRomaji?: string | undefined;
};

function normalizedWorkTitles(anime: WorkTitles): string {
  return normalizeCatalogSearchText([anime.titleJa, anime.titleZhHant, anime.titleRomaji].filter(Boolean).join(" "));
}

// Keep work titles once, alongside the extra terms needed for season searches.
// Route and match against the same text, including works with no listed songs.
export function animeSearchText(anime: WorkTitles & { searchText: string }): string {
  return `${normalizedWorkTitles(anime)} ${anime.searchText}`;
}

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
    searchText: withoutDisplayWords(
      compactSearchText(normalizeCatalogSearchText(seasons.map((membership) => buildAnimeSearchText(anime, membership)).join(" "))),
      normalizedWorkTitles(anime)
    ),
    themes: anime.themes.map((theme) => {
      const titleSearchText = compactSearchText(normalizeCatalogSearchText([theme.titleJa, theme.titleZhHant, theme.titleRomaji, theme.usageLabel, theme.versionLabel, ...(theme.recordings ?? []).map((recording) => recording.title), ...(theme.releases ?? []).map((release) => release.title)].filter(Boolean).join(" ")));
      // Display fields are already present on every row. Keep only the
      // additional words needed for each scope, including role labels only
      // in creator searches. Tokens never span a space.
      const title = normalizeCatalogSearchText(theme.titleJa);
      const artist = normalizeCatalogSearchText(theme.artistDisplayName);
      // General and creator searches share names, including recording credits.
      // Keep group and role labels scoped to creator searches below.
      const recordingNames = (theme.recordings ?? []).flatMap((recording) =>
        (recording.credits ?? []).map((credit) => credit.name));
      const names = [...theme.credits.map((credit) => credit.name), ...recordingNames];
      const credits = withoutDisplayWords(compactSearchText(normalizeCatalogSearchText(names.join(" "))), artist);
      const people = `${artist} ${credits}`;
      const creatorTerms = theme.credits.flatMap((credit) => [credit.groupName, creditRoleLabel(credit.role)]);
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
          withoutDisplayWords(compactSearchText(normalizeCatalogSearchText(creatorTerms.join(" "))), people)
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
  return serializeSearchRows(index);
}

export function serializeCompactSearchIndex(index: CompactSearchIndex): string {
  return serializeSearchRows(index);
}

function serializeSearchRows(index: CatalogSearchIndex | CompactSearchIndex): string {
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
  return `${normalizeCatalogSearchText(theme.artistDisplayName)} ${theme.credits} ${theme.terms[2]}`;
}

export function allThemeSearchText(theme: IndexedTheme): string {
  return `${songSearchText(theme)} ${normalizeCatalogSearchText(theme.artistDisplayName)} ${theme.credits} ${usageTerms(theme.type, theme.sequence)} ${theme.terms[0]}`;
}

export type SearchResultTheme = IndexedTheme | CompactSearchTheme;

export function searchCatalog(index: SearchableCatalog, options: CatalogSearchOptions) {
  const tokens = tokenizeCatalogSearchQuery(options.query);
  const scopedToSeason = Boolean(options.year || options.quarter);
  return index.flatMap((entry) => {
    const packed = Array.isArray(entry);
    const { themes: sourceThemes, ...anime } = packed
      ? { ...compactAnimeMetadata(entry), themes: entry[9] }
      : entry;
    const membership = anime.seasons.find((season) => scopedToSeason
      ? (!options.year || String(season.year) === options.year) && (!options.quarter || season.quarter === options.quarter)
      : season.id === anime.seasonId
    );
    if (!membership) return [];
    const workText = tokens.length ? animeSearchText(anime) : "";
    const animeMatches = matchesCatalogSearchTokens(workText, tokens);
    const matches = (row: SearchResultTheme) => {
      const packed = Array.isArray(row);
      const seasonIds = packed ? row[10] : row.seasonIds;
      const type = packed ? row[1] : row.type;
      if (seasonIds && (seasonIds.length || options.year || options.quarter) && !anime.seasons.some((season) =>
        seasonIds.includes(season.id) &&
        (!options.year || String(season.year) === options.year) &&
        (!options.quarter || season.quarter === options.quarter)
      )) return false;
      if (options.type !== "all" && type !== options.type) return false;
      if (!tokens.length || options.scope === "anime") return animeMatches;
      if (options.scope === "all" && animeMatches) return true;
      const theme = packed ? expandCompactTheme(row) : row;
      if (options.scope === "songs") return matchesCatalogSearchTokens(songSearchText(theme), tokens);
      if (options.scope === "creators") return matchesCatalogSearchTokens(creatorSearchText(theme), tokens);
      return matchesCatalogSearchTokens(`${workText} ${allThemeSearchText(theme)}`, tokens);
    };
    const themes = sourceThemes.filter(matches);
    const includeEmpty = options.type === "all" && (options.scope === "all" || options.scope === "anime") && animeMatches;
    return themes.length || includeEmpty ? [{ anime, entry, themes, season: membership }] : [];
  });
}
