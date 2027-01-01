import assert from "node:assert/strict";
import { buildRelatedUses, previousRecordingAnchor } from "@/data/related-uses";
import { expect, it } from "vitest";
import { ApiProvider } from "@/data/api-provider";
import { smokePublicApi } from "@/data/api-smoke";
import { curatedAnimeDetails, curatedSeasonDetails, curatedSeasons } from "@/data/curated-data";
import { curatedAnimeSeeds } from "@/data/curated-seeds";
import { loadCatalogSearchData } from "@/data/page-data";
import { publicJsonResponse } from "@/data/public-api-assets";
import { allThemeSearchText, animeSearchText, buildCatalogSearchIndex, creatorSearchText, serializeCompactSearchIndex, songSearchText } from "@/utils/catalog-search-index";
import { compactSearchAnime } from "@/utils/catalog-search-compact";
import { creditRoleLabel } from "@/utils/theme";
import { songLinkDisplay } from "@/utils/links";
import type { PublicExternalLink } from "@/types/public-api";
import { buildAnimeSearchText, buildThemeSearchText, normalizeCatalogSearchText } from "@/utils/catalog-search";
import { groupAnimeForBrowse } from "@/utils/anime-browse";
import { groupCatalogYears } from "@/utils/catalog-directory";
import { getPlaylistRows, playlistRowHref, playlistSeasonLabel } from "@/utils/song-playlist";

const seasons = new Map(curatedSeasonDetails.map((season) => [season.id, season]));
const anime = new Map(curatedAnimeDetails.map((detail) => [detail.slug, detail]));

it("selects one original destination per platform without rewriting regional evidence", () => {
  const song = anime.get("11eyes")!.themes.find((item) => item.id === "11eyes-ed-1")!;
  const apple = song.links.filter((link) => link.platform === "Apple Music");
  const jp = apple.find((link) => link.region === "JP" && link.recordingId)!;
  const hk = apple.find((link) => link.region === "HK" && link.recordingId === jp.recordingId)!;
  const select = (links: PublicExternalLink[]) => songLinkDisplay({ ...song, links });
  const original = structuredClone(song);
  const result = select([{ ...hk, platform: "Apple Music 香港" }, jp, ...apple]);
  expect(result.links).toHaveLength(1);
  expect(result.links[0]).toMatchObject(jp);
  expect(result.sources.some((s) => new URL(s.url).hostname.endsWith(".apple.com"))).toBe(false);
  expect(select([{ ...jp, availability: "unavailable" }, hk]).links[0]?.url).toBe(hk.url);
  expect(select([{ ...jp, linkType: "direct_album" }, hk]).links[0]?.url).toBe(hk.url);
  const referral = (source: string, role: "first_party" | "cross_check") => songLinkDisplay({
    ...song, links: [jp, hk],
    sources: [{ url: source, label: "Music", language: "en", role, verifiedAt: "2026-10-14" }],
    evidence: [{ target: "link", targetId: hk.url, fields: ["url"], sourceUrls: [source], verifiedAt: "2026-10-14" }]
  }).links[0]?.url;
  expect(referral("https://artist.example/music", "first_party")).toBe(hk.url);
  expect(referral("https://artist.example/music", "cross_check")).toBe(jp.url);
  expect(referral("https://itunes.apple.com/lookup?country=hk", "first_party")).toBe(jp.url);
  expect(referral(hk.url, "first_party")).toBe(jp.url);
  const instrumental = song.recordings!.find((r) => r.kind === "instrumental")!;
  expect(select([{ ...jp, recordingId: instrumental.id }, hk]).links[0]?.url).toBe(hk.url);
  expect(song).toEqual(original);
});

function reviewedApiProvider() {
  // Exercise the public JSON contract, rather than copying catalogue content into snapshots.
  return new ApiProvider("https://catalog.example/api/v1", {
    fetch: async (input) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      const payload = path === "/api/v1/seasons.json" ? curatedSeasons
        : path.startsWith("/api/v1/seasons/") ? seasons.get(path.split("/").at(-1)!.replace(/\.json$/, ""))
        : anime.get(path.split("/").at(-1)!.replace(/\.json$/, ""));
      return payload ? publicJsonResponse(payload) : new Response(null, { status: 404 });
    }
  });
}

it("serves consistent public JSON for every reviewed season and work", async () => {
  expect(curatedSeasons.length).toBeGreaterThan(0);
  expect(anime.size).toBe(curatedAnimeSeeds.length);
  expect(new Set(curatedAnimeDetails.map((detail) => detail.id)).size).toBe(anime.size);
  await expect(smokePublicApi(reviewedApiProvider())).resolves.toEqual({
    seasonCount: curatedSeasons.length,
    animeCount: anime.size
  });
}, 20_000);

it("keeps reviewed uses and sources consistent across search and playlists", async () => {
  const animeById = new Map(curatedAnimeDetails.map((detail) => [detail.id, detail]));
  // Use lightweight assertions inside full-catalogue loops and keep the failing ID in diagnostics.
  for (const seed of curatedAnimeSeeds) {
    assert.ok(animeById.has(seed.id), `Missing reviewed work: ${seed.id}`);
    if (seed.anilistId === undefined) {
      const detail = animeById.get(seed.id)!;
      expect(detail.anilistUrl).toBeUndefined();
      expect(detail.sources.some((source) => source.role === "identifier" && source.url === seed.identifierSource.url)).toBe(true);
    }
  }
  for (const detail of curatedAnimeDetails) {
    assert.doesNotMatch(JSON.stringify(detail), /example\.(?:com|test)|mock-posters/, detail.slug);
  }

  const search = await loadCatalogSearchData(reviewedApiProvider(), true);
  expect(search.status).toBe("ready");
  expect(search.entries).toHaveLength(anime.size);
  expect(new Set(search.entries.map((entry) => entry.anime.slug)).size).toBe(anime.size);
  const seasonsBySlug = new Map<string, string[]>();
  for (const season of curatedSeasonDetails) {
    for (const card of season.anime) {
      const ids = seasonsBySlug.get(card.slug) ?? [];
      ids.push(season.id);
      seasonsBySlug.set(card.slug, ids);
    }
  }
  for (const entry of search.entries) {
    const slug = entry.anime.slug;
    expect(entry.anime, slug).toEqual(anime.get(slug));
    assert.deepEqual(entry.seasons.map((season) => season.id).sort(), seasonsBySlug.get(slug)?.sort(), slug);
  }
  const index = buildCatalogSearchIndex(search.entries);
  // A season directory counts confirmed uses in that quarter, rather than all
  // songs belonging to an anime that happens to continue through the season.
  for (const year of groupCatalogYears(curatedSeasonDetails, search.entries)) {
    for (const season of year.seasons) {
      const seasonalRows = getPlaylistRows(index, {
        query: "", scope: "all", year: String(season.year), quarter: season.quarter,
        type: "all", sort: "newest", videoOnly: false, weekday: "", includeEmpty: false
      });
      expect(season.themeCount).toBe(seasonalRows.filter(({ theme }) => theme?.type === "OP" || theme?.type === "ED").length);
    }
  }
  const rows = getPlaylistRows(index, {
    query: "", scope: "all", year: "", quarter: "", type: "all", sort: "newest", videoOnly: false, weekday: "", includeEmpty: false
  });
  const themeCount = curatedAnimeDetails.reduce((count, detail) => count + detail.themes.length, 0);
  expect(rows).toHaveLength(themeCount);
  expect(new Set(rows.map((row) => `${row.anime.slug}:${row.theme?.id}`)).size).toBe(themeCount);
  for (const row of rows) {
    assert.ok(row.anime.seasons.some((season) => season.id === row.season.id), row.anime.slug);
    assert.equal(playlistRowHref(row), `/anime/${row.anime.slug}/#theme-${encodeURIComponent(row.theme!.id)}`);
  }
  // Corrected insert and general theme songs keep their IDs without becoming OP/ED.
  const filterOptions = {
    query: "", scope: "all" as const, year: "", quarter: "", sort: "newest" as const,
    videoOnly: false, weekday: "", includeEmpty: false
  };
  for (const type of ["IN", "TS"] as const) {
    const themes = curatedAnimeDetails.flatMap((detail) => detail.themes).filter((theme) => theme.type === type);
    expect(themes.length).toBeGreaterThan(0);
    expect(getPlaylistRows(index, { ...filterOptions, type }).map((row) => row.theme!.id).sort())
      .toEqual(themes.map((theme) => theme.id).sort());
  }
  expect(getPlaylistRows(index, { ...filterOptions, type: "ED" }).every((row) => row.theme!.type === "ED")).toBe(true);
  for (const seed of curatedAnimeSeeds) {
    for (const authored of seed.themes.filter((theme) => theme.id)) {
      assert.ok(animeById.get(seed.id)!.themes.some((theme) => theme.id === authored.id && theme.type === authored.type), authored.id ?? seed.id);
    }
  }
  // Official external videos remain discoverable before embedding metadata is
  // available. A bare YouTube URL cannot establish official provenance.
  const videoOptions = {
    query: "", scope: "all" as const, year: "", quarter: "", type: "all" as const, sort: "newest" as const,
    videoOnly: true, weekday: "", includeEmpty: false
  };
  const externalOnly = curatedAnimeDetails.flatMap((detail) => detail.themes).find((theme) => (
    !theme.videos.length && theme.links.some((link) => link.platform === "YouTube"
      && theme.evidence?.some((evidence) => evidence.target === "link" && evidence.targetId === link.url
        && evidence.sourceUrls.some((url) => theme.sources.some((source) => source.url === url && source.role === "first_party"))))
  ))!;
  expect(externalOnly).toBeDefined();
  expect(getPlaylistRows(index, videoOptions).some((row) => row.theme?.id === externalOnly.id)).toBe(true);
  const unproven = structuredClone(search.entries.slice(0, 1));
  unproven[0]!.anime.themes.forEach((theme) => {
    theme.videos = [];
    theme.evidence = [];
    theme.links = [{ platform: "YouTube", label: "Unproven video fixture", url: "https://www.youtube.com/watch?v=abcdefghijk", linkType: "direct_track", region: "GLOBAL" }];
  });
  expect(getPlaylistRows(buildCatalogSearchIndex(unproven), videoOptions)).toEqual([]);
  for (const season of curatedSeasonDetails) {
    const cards = groupAnimeForBrowse(season.anime).flatMap((group) => group.cards);
    expect(cards.map(({ anime }) => anime.slug).sort(), season.id).toEqual(season.anime.map((anime) => anime.slug).sort());
  }
  // Every original word remains searchable, including all of its substrings.
  for (const [position, entry] of search.entries.entries()) {
    const work = index[position]!;
    const memberships = entry.seasons.map(({ id }) => id);
    const useSeasons = (theme: { seasonIds?: string[] }) => [...(theme.seasonIds ?? memberships)].sort();
    assert.deepEqual(work.themes.map(useSeasons), entry.anime.themes.map(useSeasons), work.slug);
    const originalFields = [
      entry.seasons.map((season) => buildAnimeSearchText(entry.anime, season)).join(" "),
      ...entry.anime.themes.map(buildThemeSearchText),
      ...entry.anime.themes.map((theme) => normalizeCatalogSearchText([
        theme.titleJa, theme.titleZhHant, theme.titleRomaji, theme.usageLabel, theme.versionLabel,
        ...(theme.recordings ?? []).map((recording) => recording.title),
        ...(theme.releases ?? []).map((release) => release.title)
      ].filter(Boolean).join(" "))),
      ...entry.anime.themes.map((theme) => normalizeCatalogSearchText([
        theme.artistDisplayName,
        ...theme.credits.flatMap((credit) => [credit.name, credit.groupName, creditRoleLabel(credit.role)]),
        ...(theme.recordings ?? []).flatMap((recording) => recording.credits?.map((credit) => credit.name) ?? [])
      ].filter(Boolean).join(" ")))
    ];
    const indexedFields = [
      animeSearchText(work), ...work.themes.map(allThemeSearchText),
      ...work.themes.map(songSearchText), ...work.themes.map(creatorSearchText)
    ];
    for (const [field, original] of originalFields.entries()) {
      const indexed = indexedFields[field]!;
      const dropped = original.split(" ").find((word) => !indexed.includes(word));
      const introduced = indexed.split(" ").find((word) => !original.includes(word));
      assert.equal(dropped ?? introduced, undefined, `${work.slug} search field ${field}`);
    }
  }
  const serialized = serializeCompactSearchIndex(index.map(compactSearchAnime));
  expect(JSON.parse(serialized)).toHaveLength(anime.size);
  expect(serialized).not.toMatch(/posterUrl|bannerUrl|youtubeVideoId|catalogReferences/);
  // Enrichment must be searchable without adding a row for each recording or edition.
  const enriched = curatedAnimeDetails.flatMap((detail) => detail.themes).find((theme) => theme.releases?.some((release) => release.title !== theme.titleJa))!;
  const releaseTitle = enriched.releases!.find((release) => release.title !== enriched.titleJa)!.title;
  const releaseMatches = getPlaylistRows(index, {
    query: releaseTitle, scope: "songs", year: "", quarter: "", type: "all", sort: "newest", videoOnly: false, weekday: "", includeEmpty: false
  });
  expect(releaseMatches.some((row) => row.theme?.id === enriched.id)).toBe(true);
  expect(releaseMatches.filter((row) => row.theme?.id === enriched.id)).toHaveLength(1);
  for (const seed of curatedAnimeSeeds.filter((seed) => seed.metadataVerifiedAt && seed.themes.some((theme) => theme.evidence))) {
    const detail = animeById.get(seed.id)!;
    const updates = new Map(seed.metadataSources?.map((source) => [source.url, source.verifiedAt]));
    assert.equal(detail.verifiedAt, [seed.metadataVerifiedAt!, ...updates.values()].sort().at(-1), seed.id);
    for (const source of detail.sources) {
      assert.equal(source.verifiedAt, updates.get(source.url) ?? seed.metadataVerifiedAt, `${seed.id}: ${source.url}`);
    }
    for (const source of seed.metadataSources ?? []) {
      assert.deepEqual(detail.sources.find((published) => published.url === source.url), source, `${seed.id}: ${source.url}`);
    }
  }
  // Newly announced uses can opt out of inheriting evidence reviewed for older songs.
  for (const seed of curatedAnimeSeeds) {
    for (const authored of seed.themes.filter((theme) => theme.sourceMode === "explicit")) {
      // Explicit public IDs also cover legacy raw/public sequence mappings.
      const published = animeById.get(seed.id)!.themes.find((theme) => authored.id
        ? theme.id === authored.id
        : theme.type === authored.type && theme.sequence === authored.sequence)!;
      assert.ok(published, seed.id + ': ' + (authored.id ?? authored.type + ':' + authored.sequence));
      assert.deepEqual(
        published.sources.map((source) => source.url).sort(),
        [...new Set(authored.sources!.map((source) => source.url))].sort(),
        published.id
      );
      if (!published.sources.some((source) => source.role === "first_party")) {
        expect(published.seasonIds).toEqual([]);
        expect(published.dataStatus?.basic).toBe("sources_recorded");
        expect(published.dataStatus?.basicVerifiedAt).toBeUndefined();
        expect(published.dataStatus?.pendingFields).toEqual(expect.arrayContaining(["basic_evidence", "use_quarters"]));
        expect(published.dataStatus?.followUp?.some((gap) => gap.fields.includes("basic_evidence") && gap.fields.includes("use_quarters"))).toBe(true);
        expect(published.evidence?.some((evidence) => evidence.target === "anime_use")).not.toBe(true);
      }
      assert.ok(published.sources.some((source) => source.role === "cross_check"), published.id);
    }
  }
}, 20_000);

it("filters confirmed use quarters independently from release dates and work membership", () => {
  const summer = curatedSeasons.find((season) => season.id === "2025-summer")!;
  const fall = curatedSeasons.find((season) => season.id === "2025-fall")!;
  const anime = structuredClone(curatedAnimeDetails.find((detail) => detail.themes.length >= 2)!);
  anime.themes = anime.themes.slice(0, 2);
  anime.themes[0]!.seasonIds = [summer.id];
  anime.themes[1]!.seasonIds = [fall.id];
  anime.themes[1]!.releaseDate = "2025-09-29";
  const options = {
    query: "", scope: "all" as const, year: "", quarter: "", type: "all" as const,
    sort: "newest" as const, videoOnly: false, weekday: "", includeEmpty: false
  };
  const makeIndex = () => buildCatalogSearchIndex([{ anime, season: fall, seasons: [summer, fall], isMockData: false }]);
  const index = makeIndex();
  expect(getPlaylistRows(index, options).map((row) => [row.theme!.id, row.season.id])).toEqual([
    [anime.themes[1]!.id, fall.id], [anime.themes[0]!.id, summer.id]
  ]);
  expect(getPlaylistRows(index, { ...options, quarter: "summer" }).map((row) => row.theme!.id)).toEqual([anime.themes[0]!.id]);
  expect(getPlaylistRows(index, { ...options, quarter: "fall" }).map((row) => row.theme!.id)).toEqual([anime.themes[1]!.id]);
  anime.themes[0]!.seasonIds = [summer.id, fall.id];
  const oldestFirst = getPlaylistRows(makeIndex(), { ...options, sort: "oldest" });
  expect(oldestFirst.map((row) => row.season.id)).toEqual([summer.id, fall.id]);
  expect(getPlaylistRows(makeIndex(), options).map((row) => row.season.id)).toEqual([fall.id, fall.id]);
  expect(getPlaylistRows(makeIndex(), options)).toHaveLength(2);
  expect(getPlaylistRows(makeIndex(), { ...options, quarter: "summer" })).toHaveLength(1);
  expect(getPlaylistRows(makeIndex(), { ...options, quarter: "fall" })).toHaveLength(2);
  delete anime.themes[0]!.seasonIds;
  expect(getPlaylistRows(makeIndex(), { ...options, quarter: "fall" })).toHaveLength(2);
  // Explicitly unknown use quarters keep the song globally without counting it
  // in a year/quarter or misleadingly labelling it as the work’s latest quarter.
  anime.themes[0]!.seasonIds = [];
  const unassignedRows = getPlaylistRows(makeIndex(), options);
  expect(unassignedRows).toHaveLength(2);
  expect(unassignedRows.at(-1)!.theme!.id).toBe(anime.themes[0]!.id);
  expect(playlistSeasonLabel(unassignedRows.at(-1)!)).toBe("用途季度待核對");
  expect(getPlaylistRows(makeIndex(), { ...options, sort: "oldest" }).at(-1)!.theme!.id).toBe(anime.themes[0]!.id);
  expect(getPlaylistRows(makeIndex(), { ...options, year: "2025" })).toHaveLength(1);
  expect(getPlaylistRows(makeIndex(), { ...options, quarter: "summer" })).toHaveLength(0);
  expect(getPlaylistRows(makeIndex(), { ...options, quarter: "fall" })).toHaveLength(1);
});

it("groups verified song uses without matching titles or repeating season memberships", () => {
  const source = anime.get("aikatsu")!;
  const first = source.themes.find((t) => t.id === "aikatsu-in-27")!;
  const next = source.themes.find((t) => t.id === "aikatsu-in-39")!;
  const unconfirmed = { ...first, id: "unconfirmed" };
  delete unconfirmed.songId;
  const themes = [
    first, next, { ...first, id: "same-title", songId: "separate-song" },
    unconfirmed
  ];
  const entry = { anime: { ...source, themes } };
  const grouped = buildRelatedUses([entry, entry]);
  expect([...grouped.keys()]).toEqual([first.id, next.id]);
  expect(grouped.get(next.id)?.map((use) => use.id)).toEqual([first.id, next.id]);
  expect(previousRecordingAnchor(next.id, "aikatsu-in-27-song-masquerade-cd"))
    .toBe("aikatsu-in-39-recording-aikatsu-in-27-song-original-cd");
  expect(previousRecordingAnchor(first.id, "aikatsu-in-27-song-masquerade-cd")).toBeUndefined();
});
