import { searchCatalog, type CatalogSearchIndex, type CatalogSearchOptions, type SearchResultTheme } from "@/utils/catalog-search-index";
import { compactAnimeMetadata, expandCompactTheme, type SearchableCatalog } from "@/utils/catalog-search-compact";
import { compareSeasonsNewestFirst } from "@/utils/season";

export type PlaylistSort = "newest" | "oldest" | "song" | "anime" | "artist";
export type PlaylistOptions = CatalogSearchOptions & {
  sort: PlaylistSort;
  videoOnly: boolean;
  weekday: string;
  weekdayBySlug?: Readonly<Record<string, number>>;
  includeEmpty: boolean;
};
export class PlaylistRow {
  #storedTheme: SearchResultTheme | undefined;
  #storedAnime: SearchableCatalog[number];

  constructor(
    anime: SearchableCatalog[number],
    theme: SearchResultTheme | undefined,
    readonly season: CatalogSearchIndex[number]["seasons"][number]
  ) {
    this.#storedAnime = anime;
    this.#storedTheme = theme;
  }

  // Sort and count by referencing the stored rows. Only rendering needs their
  // object-shaped field values.
  get anime(): Omit<CatalogSearchIndex[number], "themes"> {
    return Array.isArray(this.#storedAnime) ? compactAnimeMetadata(this.#storedAnime) : this.#storedAnime;
  }

  get animeSlug() {
    return Array.isArray(this.#storedAnime) ? this.#storedAnime[0] : this.#storedAnime.slug;
  }

  get animeTitle() {
    const anime = this.#storedAnime;
    return Array.isArray(anime) ? anime[2] ?? anime[1] : anime.titleZhHant ?? anime.titleJa;
  }

  get theme() {
    return Array.isArray(this.#storedTheme) ? expandCompactTheme(this.#storedTheme) : this.#storedTheme;
  }

  get themeId() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[0] : this.#storedTheme?.id;
  }

  get themeType() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[1] : this.#storedTheme?.type;
  }

  get themeSequence() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[2] : this.#storedTheme?.sequence;
  }

  get themeTitle() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[3] : this.#storedTheme?.titleJa;
  }

  get themeArtist() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[4] : this.#storedTheme?.artistDisplayName;
  }

  get themeSeasonIds() {
    return Array.isArray(this.#storedTheme) ? this.#storedTheme[10] : this.#storedTheme?.seasonIds;
  }
}
export const PLAYLIST_PAGE_SIZE = 24;
const collator = new Intl.Collator("zh-Hant", { numeric: true, sensitivity: "base" });

export function getPlaylistRows(index: SearchableCatalog, options: PlaylistOptions): PlaylistRow[] {
  const compareMemberships = options.sort === "oldest"
    ? (left: PlaylistRow["season"], right: PlaylistRow["season"]) => compareSeasonsNewestFirst(right, left)
    : compareSeasonsNewestFirst;
  const rows = searchCatalog(index, options).flatMap<PlaylistRow>(({ anime, entry, themes, season }) => {
    if (options.weekday && String(options.weekdayBySlug?.[anime.slug] ?? anime.editorialWeekday ?? 0) !== options.weekday) return [];
    // A cross-season use appears once, at the first matching quarter in the selected order.
    const memberships = anime.seasons.filter((entry) =>
      (!options.year || String(entry.year) === options.year) && (!options.quarter || entry.quarter === options.quarter)
    ).sort(compareMemberships);
    const displaySeason = memberships[0] ?? season;
    const selected = themes.filter((theme) => !options.videoOnly || (Array.isArray(theme) ? theme[5] : theme.hasOfficialVideo));
    if (!selected.length) {
      return options.includeEmpty && !themes.length && !options.videoOnly
        ? [new PlaylistRow(entry, undefined, displaySeason)]
        : [];
    }
    return selected.flatMap((theme) => {
      // Unassigned uses remain discoverable globally, but never enter a
      // quarter/year filter through the work-level fallback.
      const seasonIds = Array.isArray(theme) ? theme[10] : theme.seasonIds;
      const unassigned = seasonIds?.length === 0;
      const useSeason = unassigned
        ? (options.year || options.quarter ? undefined : displaySeason)
        : seasonIds
          ? memberships.find((membership) => seasonIds.includes(membership.id))
          : displaySeason;
      return useSeason ? [new PlaylistRow(entry, theme, useSeason)] : [];
    });
  });
  return rows.sort((left, right) => {
    const byAssignment = Number(left.themeSeasonIds?.length === 0) - Number(right.themeSeasonIds?.length === 0);
    const bySeason = compareMemberships(left.season, right.season);
    const byAnime = collator.compare(left.animeTitle, right.animeTitle);
    const typeOrder = { OP: 0, ED: 1, IN: 2, TS: 3 };
    const byTheme = (left.themeType ? typeOrder[left.themeType] : 4) - (right.themeType ? typeOrder[right.themeType] : 4)
      || (left.themeSequence ?? 0) - (right.themeSequence ?? 0);
    if (options.sort === "song") return collator.compare(left.themeTitle ?? "", right.themeTitle ?? "") || byAnime || byTheme;
    if (options.sort === "artist") return collator.compare(left.themeArtist ?? "", right.themeArtist ?? "") || byAnime || byTheme;
    if (options.sort === "anime") return byAnime || byAssignment || bySeason || byTheme;
    return byAssignment || bySeason || byAnime || byTheme;
  });
}

export function playlistRowHref(row: PlaylistRow): string {
  const href = `/anime/${encodeURIComponent(row.animeSlug)}/`;
  const themeId = row.themeId;
  return themeId === undefined ? href : `${href}#theme-${encodeURIComponent(themeId)}`;
}

export function playlistSeasonLabel(row: PlaylistRow): string {
  return row.themeSeasonIds?.length === 0 ? "用途季度待核對"
    : `${row.season.year} ${row.season.titleZhHant.replace("動畫", "")}`;
}
