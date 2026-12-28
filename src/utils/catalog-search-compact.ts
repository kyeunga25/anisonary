import type { PublicSeasonSummary } from "@/types/public-api";
import type { CatalogSearchIndex } from "@/utils/catalog-search-index";

type IndexedAnime = CatalogSearchIndex[number];
type IndexedTheme = IndexedAnime["themes"][number];

export type CompactSearchTheme = [
  id: string, type: IndexedTheme["type"], sequence: number, titleJa: string,
  artistDisplayName: string, hasOfficialVideo: boolean, credits: string,
  general: string, song: string, creators: string, seasonIds?: string[],
];
export type CompactSearchAnime = [
  slug: string, titleJa: string, titleZhHant: string | null, titleRomaji: string | null,
  availability: IndexedAnime["availability"], editorialWeekday: number | null,
  seasonId: string, seasons: PublicSeasonSummary[], searchText: string, themes: CompactSearchTheme[],
];
export type CompactSearchIndex = CompactSearchAnime[];
export type SearchableCatalog = ReadonlyArray<IndexedAnime | CompactSearchAnime>;

export function compactSearchAnime(anime: IndexedAnime): CompactSearchAnime {
  const themes = anime.themes.map((theme) => {
    const row: CompactSearchTheme = [
      theme.id, theme.type, theme.sequence, theme.titleJa, theme.artistDisplayName, theme.hasOfficialVideo,
      theme.credits, ...theme.terms,
    ];
    if (theme.seasonIds) row.push(theme.seasonIds);
    return row;
  });
  return [anime.slug, anime.titleJa, anime.titleZhHant ?? null, anime.titleRomaji ?? null, anime.availability,
    anime.editorialWeekday ?? null, anime.seasonId, anime.seasons, anime.searchText, themes];
}

export function compactAnimeMetadata(row: CompactSearchAnime): Omit<IndexedAnime, "themes"> {
  const [slug, titleJa, titleZhHant, titleRomaji, availability, weekday, seasonId, seasons, searchText] = row;
  return { slug, titleJa, titleZhHant: titleZhHant ?? undefined, titleRomaji: titleRomaji ?? undefined, availability,
    editorialWeekday: weekday ?? undefined, seasonId, seasons, searchText };
}

export function expandCompactTheme(row: CompactSearchTheme): IndexedTheme {
  const [id, type, sequence, titleJa, artistDisplayName, hasOfficialVideo, credits, general, song, creators, seasonIds] = row;
  return { id, ...(seasonIds ? { seasonIds } : {}), type, sequence, titleJa, artistDisplayName, hasOfficialVideo,
    credits, terms: [general, song, creators] };
}

export function expandCompactAnime(row: CompactSearchAnime): IndexedAnime {
  return { ...compactAnimeMetadata(row), themes: row[9].map(expandCompactTheme) };
}
