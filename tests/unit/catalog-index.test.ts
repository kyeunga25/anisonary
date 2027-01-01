import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { curatedAnimeDetails, curatedSeasonDetails } from "@/data/curated-data";
import { CuratedProvider } from "@/data/curated-provider";
import { loadCatalogSearchData } from "@/data/page-data";
import { buildCatalogSearchAssets } from "@/data/catalog-search-assets";
import { MAX_SEARCH_CHUNK_BYTES, MAX_SEARCH_INDEX_BYTES, MAX_SEARCH_MANIFEST_BYTES } from "@/data/catalog-limits";
import { createCatalogIndexLoader } from "@/scripts/catalog-index-loader";
import { allThemeSearchText, animeSearchText, buildCatalogSearchIndex, creatorSearchText, serializeCatalogSearchIndex, serializeCompactSearchIndex } from "@/utils/catalog-search-index";
import { buildThemeSearchText, normalizeCatalogSearchText } from "@/utils/catalog-search";
import { parseSearchIndexManifest, selectSearchChunks } from "@/utils/catalog-search-manifest";
import { compactSearchAnime, expandCompactAnime, type SearchableCatalog } from "@/utils/catalog-search-compact";
import { decodeCatalogSearchChunk, decodeCompactSearchChunk, encodeCatalogSearchChunk } from "@/utils/catalog-search-codec";
import { routingFeature, SEARCH_ROUTING_BUCKETS, catalogSearchFeatureHash, catalogSearchQueryFeatures, decodeSearchRoutingBucket, searchRoutingMembership } from "@/utils/catalog-search-routing";
import { creditRoleLabel } from "@/utils/theme";
import { getPlaylistRows, playlistRowHref, type PlaylistOptions } from "@/utils/song-playlist";
import { summarizeCatalog } from "../../scripts/catalog-statistics.mjs";

const fixture = loadCatalogSearchData(new CuratedProvider(), true).then((data) => {
  const index = buildCatalogSearchIndex(data.entries);
  const missing: string[] = [];
  for (const [position, entry] of data.entries.entries()) {
    for (const [i, theme] of entry.anime.themes.entries()) {
      const row = index[position]!.themes[i]!;
      const all = allThemeSearchText(row);
      const creators = creatorSearchText(row);
      const names = normalizeCatalogSearchText([
        theme.artistDisplayName,
        ...theme.credits.flatMap((credit) => [credit.name, credit.groupName, creditRoleLabel(credit.role)]),
        ...(theme.recordings ?? []).flatMap((recording) => (recording.credits ?? []).map((credit) => credit.name))
      ].join(" "));
      if (buildThemeSearchText(theme).split(" ").some((word) => !all.includes(word))
        || names.split(" ").some((word) => !creators.includes(word))) missing.push(theme.id);
    }
  }
  return { index, missing, ...buildCatalogSearchAssets(index) };
});
const defaults: PlaylistOptions = { query: "", scope: "all", type: "all", year: "", quarter: "", sort: "newest", videoOnly: false, weekday: "", includeEmpty: true };

it("preserves all use terms and credit names in the matching search scopes", async () => {
  expect((await fixture).missing).toEqual([]);
});

it("counts catalogue statistics using the same confirmed quarterly uses as the public playlist", async () => {
  const { index } = await fixture;
  const stats = summarizeCatalog(curatedSeasonDetails, curatedAnimeDetails);
  const options = {
    query: "", scope: "all" as const, year: "", quarter: "", type: "all" as const,
    sort: "newest" as const, videoOnly: false, weekday: "", includeEmpty: false
  };
  expect(stats.anime).toBe(curatedAnimeDetails.length);
  expect(stats.uses).toBe(getPlaylistRows(index, options).length);
  for (const season of stats.quarters) {
    const rows = getPlaylistRows(index, { ...options, year: String(season.year), quarter: season.quarter });
    expect(season.uses, season.id).toBe(rows.length);
    for (const type of ["OP", "ED", "IN", "TS"] as const) {
      expect(season.types[type], `${season.id}:${type}`).toBe(rows.filter((row) => row.theme?.type === type).length);
    }
  }
  // Partial song registration must remain explicit, rather than turning each use
  // into a supposedly unique song or counting legacy ID aliases as new records.
  const sample = structuredClone(curatedAnimeDetails.find((anime) => anime.themes.length >= 3)!);
  sample.themes = sample.themes.slice(0, 3);
  const membership = structuredClone(curatedSeasonDetails.find((season) => season.anime.some((card) => card.slug === sample.slug))!);
  membership.anime = membership.anime.filter((card) => card.slug === sample.slug);
  sample.themes.forEach((theme) => { theme.seasonIds = [membership.id]; });
  sample.themes[0]!.songId = "shared-song";
  sample.themes[1]!.songId = "shared-song";
  sample.themes[0]!.idAliases = ["retired-use"];
  delete sample.themes[2]!.songId;
  const partial = summarizeCatalog([membership], [sample]);
  expect(partial.uses).toBe(3);
  expect(partial.registeredSongs).toBe(1);
  expect(partial.usesWithoutSongId).toBe(1);
});

it("partitions every reviewed record within the compressed search budgets", async () => {
  const { index, chunks, manifest, routes } = await fixture;
  const sources = new Map(chunks.map((chunk) => [`/search-index/${chunk.digest}.json`, chunk.content]));
  const loader = createCatalogIndexLoader(JSON.stringify(manifest), async (input) =>
    new Response(sources.get(String(input))!, { headers: { "Content-Type": "application/json" } }));
  const joined = await loader.load("", "");
  expect(manifest.version).toBe(4);
  expect(manifest.routing.version).toBe(2);
  expect(joined).toEqual(index.map(compactSearchAnime));
  expect(manifest.bytes).toBeLessThanOrEqual(MAX_SEARCH_INDEX_BYTES);
  expect(manifest.bytes + manifest.routing.bytes).toBeLessThanOrEqual(MAX_SEARCH_INDEX_BYTES);
  expect(manifest.decodedBytes).toBeLessThanOrEqual(MAX_SEARCH_INDEX_BYTES);
  expect(Buffer.byteLength(JSON.stringify(manifest))).toBeLessThanOrEqual(MAX_SEARCH_MANIFEST_BYTES);
  for (const route of routes) {
    expect(Buffer.byteLength(route.content)).toBe(route.bytes);
    expect(route.bytes).toBeLessThanOrEqual(MAX_SEARCH_CHUNK_BYTES);
    expect(route.url).toContain(createHash("sha256").update(route.content).digest("hex"));
  }
  let legacyBytes = 0;
  let decodedBytes = 0;
  let offset = 0;
  let legacyGzip = 0;
  let packedGzip = 0;
  for (const chunk of manifest.chunks) {
    const source = sources.get(chunk.url)!;
    expect(Buffer.byteLength(source)).toBe(chunk.bytes);
    expect(chunk.bytes).toBeLessThanOrEqual(MAX_SEARCH_CHUNK_BYTES);
    expect(chunk.decodedBytes).toBeLessThanOrEqual(MAX_SEARCH_CHUNK_BYTES);
    expect(chunk.url).toContain(createHash("sha256").update(source).digest("hex"));
    const decoded = decodeCompactSearchChunk(source, chunk.entries, chunk.decodedBytes);
    const legacy = serializeCatalogSearchIndex(decoded.map(expandCompactAnime));
    expect(legacy).toBe(serializeCatalogSearchIndex(index.slice(offset, offset + chunk.entries)));
    offset += chunk.entries;
    decodedBytes += Buffer.byteLength(serializeCompactSearchIndex(decoded));
    legacyBytes += Buffer.byteLength(legacy);
    legacyGzip += gzipSync(legacy).byteLength;
    packedGzip += gzipSync(source).byteLength;
  }
  expect(manifest.decodedBytes).toBe(decodedBytes);
  expect(decodedBytes).toBeLessThan(legacyBytes);
  expect(manifest.bytes).toBeLessThan(legacyBytes);
  expect(packedGzip).toBeLessThan(legacyGzip);
}, 20_000);

it("preserves global sorting, quarterly uses and song anchors with partitioned search", async () => {
  const { index, chunks, manifest } = await fixture;
  const decodedByUrl = new Map(chunks.map((chunk) => [
    `/search-index/${chunk.digest}.json`,
    decodeCompactSearchChunk(chunk.content, chunk.entries, chunk.decodedBytes),
  ]));
  const allRecords = manifest.chunks.flatMap((chunk) => decodedByUrl.get(chunk.url)!);
  const links = (data: SearchableCatalog, options: PlaylistOptions) => getPlaylistRows(data, options).map(playlistRowHref);
  for (const sort of ["newest", "oldest", "song", "anime", "artist"] as const) {
    expect(links(allRecords, { ...defaults, sort })).toEqual(links(index, { ...defaults, sort }));
  }
  for (const season of new Set(index.flatMap((anime) => anime.seasons.map((season) => season.id)))) {
    const [year, quarter] = season.split("-") as [string, string];
    const options = { ...defaults, year, quarter };
    expect(links(selectSearchChunks(manifest, year, quarter).flatMap((chunk) => decodedByUrl.get(chunk.url)!), options), season).toEqual(links(index, options));
  }
}, 20_000);

it("changes content-addressed search chunks only where metadata changes", async () => {
  const { index, chunks, manifest } = await fixture;
  const originalUrls = new Set(chunks.map((chunk) => `/search-index/${chunk.digest}.json`));
  // Each chunk path depends only on its content, including after a metadata edit.
  const edited = structuredClone(index);
  edited[0]!.titleJa += " revised";
  const updated = buildCatalogSearchAssets(edited);
  expect(updated.manifest.chunks.some((chunk) => originalUrls.has(chunk.url))).toBe(true);
  expect(updated.manifest.chunks[0]!.url).not.toBe(manifest.chunks[0]!.url);
  const editedDecoded = updated.chunks.flatMap((chunk) => decodeCompactSearchChunk(chunk.content, chunk.entries, chunk.decodedBytes));
  expect(serializeCompactSearchIndex(editedDecoded)).toBe(serializeCompactSearchIndex(edited.map(compactSearchAnime)));
}, 20_000);

it("conservatively routes every indexed substring", async () => {
  const { index, manifest, chunks, routes } = await fixture;
  const tables = new Map(routes.map((route) => [route.bucket, decodeSearchRoutingBucket(route.content, route, chunks.length, manifest.routing.version)]));
  // Exhaust all 1–4 UTF-16-unit features in every searchable field. Longer
  // queries use a subset of these features, so collisions can only overfetch.
  let offset = 0;
  let missing = 0;
  manifest.chunks.forEach((chunk, position) => {
    const features = new Set<number>();
    for (const anime of index.slice(offset, offset + chunk.entries)) {
      for (const text of [animeSearchText(anime), ...anime.themes.flatMap((theme) => [allThemeSearchText(theme), creatorSearchText(theme)])]) {
        // Enumerate independently of the builder's feature iterator, so an
        // omitted character length or position cannot make both sides pass.
        for (let start = 0; start < text.length; start += 1) {
          for (let end = start + 1; end <= Math.min(text.length, start + 4); end += 1) {
            const part = text.slice(start, end);
            if (!part.includes(" ")) features.add(routingFeature(catalogSearchFeatureHash(part), manifest.routing.version));
          }
        }
      }
    }
    for (const feature of features) {
      const bits = searchRoutingMembership(tables.get(feature % SEARCH_ROUTING_BUCKETS)!, feature);
      if (!(bits[position >>> 3]! & (1 << (position & 7)))) missing += 1;
    }
    offset += chunk.entries;
  });
  expect(missing).toBe(0);
}, 20_000);

const queries = ["KICK BACK", "ＫＩＣＫ　ＢＡＣＫ", "幼女 myth", "米津", "米津玄師", "葬送のフリーレン", "YOASOBI", "アイドル", "a", "開", "opening", "片尾曲", "主題曲", "op ed", "doesnotexistxyz", "\ud83d", "   ", ""];

it.each(queries)("preserves complete multilingual search for %j", async (query) => {
  const { index, manifest, chunks, routes } = await fixture;
  const sources = new Map([...chunks, ...routes].map((asset) => [`/search-index/${asset.digest}.json`, asset.content]));
  const links = (data: SearchableCatalog, options: PlaylistOptions) => getPlaylistRows(data, options).map(playlistRowHref);
  const requested: string[] = [];
  const loader = createCatalogIndexLoader(JSON.stringify(manifest), async (input) => {
    requested.push(String(input));
    return new Response(sources.get(String(input))!, { headers: { "Content-Type": "application/json" } });
  });
  const selected = await loader.load("", "", query);
  expect(requested.filter((path) => routes.some((route) => route.url === path)).length).toBeLessThanOrEqual(4);
  for (const scope of ["all", "anime", "songs", "creators"] as const) {
    for (const sort of ["newest", "oldest", "song", "anime", "artist"] as const) {
      const options = { ...defaults, query, scope, sort };
      expect(links(selected, options), `${query}/${scope}/${sort}`).toEqual(links(index, options));
    }
  }
  if (query === "KICK BACK") {
    const dataRequests = requested.filter((path) => manifest.chunks.some((chunk) => chunk.url === path));
    expect(dataRequests.length).toBeGreaterThan(0);
    expect(dataRequests.length).toBeLessThan(chunks.length);
    const compressedBytes = requested.reduce((sum, path) => sum + gzipSync(sources.get(path)!).byteLength, 0);
    expect(compressedBytes).toBeLessThan(chunks.reduce((sum, chunk) => sum + gzipSync(chunk.content).byteLength, 0));
    const requests = requested.length;
    await loader.load("", "", query);
    expect(requested).toHaveLength(requests);
    expect(await loader.load("", "")).toEqual(index.map(compactSearchAnime));
    expect(new Set(requested).size).toBe(requested.length);
  }
  if (query === "doesnotexistxyz") expect(requested.every((path) => routes.some((route) => route.url === path))).toBe(true);
}, 20_000);

it("preserves capped query features when routing keys collide", () => {
  const query = "x4sq x01u test song skip";
  const legacy = catalogSearchQueryFeatures(query, 1);
  expect(legacy).toHaveLength(4);
  const expected = [...new Set(legacy.map((feature) => routingFeature(feature, 2)))];
  expect(expected).toHaveLength(3);
  expect(catalogSearchQueryFeatures(query, 2)).toEqual(expected);
});

it("preserves routed results with combined playlist filters", async () => {
  const { index, manifest, chunks, routes } = await fixture;
  const sources = new Map([...chunks, ...routes].map((asset) => [`/search-index/${asset.digest}.json`, asset.content]));
  const links = (data: SearchableCatalog, options: PlaylistOptions) => getPlaylistRows(data, options).map(playlistRowHref);
  for (const options of [
    { ...defaults, query: "幼女 myth", year: "2017", quarter: "winter", type: "OP" as const },
    { ...defaults, query: "米津", videoOnly: true, scope: "creators" as const, sort: "artist" as const },
    { ...defaults, query: "a", year: "2026", quarter: "summer", weekday: "1", includeEmpty: false }
  ]) {
    const loader = createCatalogIndexLoader(JSON.stringify(manifest), async (input) => new Response(sources.get(String(input))!, { headers: { "Content-Type": "application/json" } }));
    expect(links(await loader.load(options.year, options.quarter, options.query), options)).toEqual(links(index, options));
  }
  expect(catalogSearchQueryFeatures("one two three four five six seven eight").length).toBeLessThanOrEqual(4);
}, 20_000);

it("routes literal overrides, empty works and UTF-16 substrings without losing cross-field matches", async () => {
  const { index } = await fixture;
  const first = structuredClone(index.find((anime) => anime.themes.length)!);
  const firstYear = Math.max(...first.seasons.map((season) => season.year));
  const second = structuredClone(index.find((anime) => Math.max(...anime.seasons.map((season) => season.year)) !== firstYear)!);
  first.searchText = "境界😀 astralprefix i̇stanbul";
  first.themes[0]!.terms[0] = "mixedneedle";
  first.themes[0]!.terms[1] = "完整歌名測試";
  first.themes[0]!.terms[2] = "創作者測試";
  second.themes = [];
  second.searchText = "empty-work-name";
  const original = [first, second];
  const { manifest, chunks, routes } = buildCatalogSearchAssets(original);
  const sources = new Map([...chunks, ...routes].map((asset) => [`/search-index/${asset.digest}.json`, asset.content]));
  expect(chunks).toHaveLength(2);
  const combined = { ...defaults, query: "境界 完整歌名 mixedneedle" };
  expect(getPlaylistRows(original, combined).map((row) => row.theme?.id)).toEqual([first.themes[0]!.id]);
  expect(getPlaylistRows(original, { ...combined, scope: "songs" })).toEqual([]);
  for (const query of [combined.query, "界😀", "😀", "\ud83d", "境界 mixedneedle", "完整歌名", "創作者", "empty-work", "i̇stanbul"]) {
    const loader = createCatalogIndexLoader(JSON.stringify(manifest), async (input) => new Response(sources.get(String(input))!, { headers: { "Content-Type": "application/json" } }));
    const selected = await loader.load("", "", query);
    for (const scope of ["all", "anime", "songs", "creators"] as const) {
      const options = { ...defaults, query, scope };
      const viewRows = (data: SearchableCatalog) => getPlaylistRows(data, options).map((row) => ({
        slug: row.animeSlug, title: row.animeTitle, season: row.season, theme: row.theme
      }));
      expect(viewRows(selected)).toEqual(viewRows(original));
    }
  }
});

it("rejects invalid routing metadata and corrupt routing files, then retries without partial results", async () => {
  const { manifest, chunks, routes } = await fixture;
  const first = routes[0]!;
  expect(() => parseSearchIndexManifest(JSON.stringify({ ...manifest, routing: { ...manifest.routing, buckets: [{ ...first, url: "https://unapproved.example/route.json" }] } }))).toThrow("Invalid search routing bucket");
  expect(() => parseSearchIndexManifest(JSON.stringify({ ...manifest, routing: { ...manifest.routing, bytes: MAX_SEARCH_INDEX_BYTES } }))).toThrow("Invalid search routing manifest");
  expect(() => decodeSearchRoutingBucket(first.content, first, chunks.length + 1, manifest.routing.version)).toThrow("Invalid search routing bucket");
  const zeroed = JSON.parse(first.content);
  expect(zeroed.version).toBe(2);
  const binary = Buffer.from(zeroed.data, "base64");
  let firstBitmap = 0;
  while (binary[firstBitmap++]! & 0x80) { /* Skip the dictionary size. */ }
  binary.fill(0, firstBitmap, firstBitmap + Math.ceil(chunks.length / 8));
  zeroed.data = binary.toString("base64");
  expect(() => decodeSearchRoutingBucket(JSON.stringify(zeroed), first, chunks.length, manifest.routing.version)).toThrow("Invalid search routing bucket");
  const sources = new Map([...chunks, ...routes].map((asset) => [`/search-index/${asset.digest}.json`, asset.content]));
  const failed = routes.find((route) => route.bucket === catalogSearchQueryFeatures("KICK BACK", manifest.routing.version)[0]! % SEARCH_ROUTING_BUCKETS)!;
  let corrupt = true;
  const requests: Array<{ url: string; cache: RequestCache | undefined }> = [];
  const loader = createCatalogIndexLoader(JSON.stringify(manifest), async (input, init) => {
    const url = String(input);
    requests.push({ url, cache: init?.cache });
    const source = sources.get(url)!;
    return new Response(corrupt && url === failed.url ? ` ${source.slice(1)}` : source, { headers: { "Content-Type": "application/json" } });
  });
  await expect(loader.load("", "", "KICK BACK")).rejects.toThrow("checksum mismatch");
  expect(requests.every(({ url }) => routes.some((route) => route.url === url))).toBe(true);
  corrupt = false;
  const selected = await loader.load("", "", "KICK BACK");
  const { index } = await fixture;
  const options = { ...defaults, query: "KICK BACK" };
  expect(getPlaylistRows(selected, options).map(playlistRowHref)).toEqual(
    getPlaylistRows(index, options).map(playlistRowHref)
  );
  expect(requests.filter(({ url }) => url === failed.url).map(({ cache }) => cache)).toEqual(["default", "reload"]);
});

it("loads only requested memberships, shares overlapping requests, and bounds concurrent fetches", async () => {
  const { manifest, chunks, routes } = await fixture;
  const sources = new Map([...chunks, ...routes].map((chunk) => [`/search-index/${chunk.digest}.json`, chunk.content]));
  const requests: string[] = [];
  let active = 0;
  let peak = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    expect(init?.credentials).toBe("omit");
    expect(init?.referrerPolicy).toBe("no-referrer");
    expect(init?.redirect).toBe("error");
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((ready) => setTimeout(ready, 2));
    active -= 1;
    return new Response(sources.get(url)!, { headers: { "Content-Type": "application/json" } });
  };
  const loader = createCatalogIndexLoader(JSON.stringify(manifest), fetcher);
  expect(requests).toEqual([]);
  await loader.load("2020", "winter");
  expect(requests).toEqual(selectSearchChunks(manifest, "2020", "winter").map((chunk) => chunk.url));
  expect(requests.length).toBeLessThan(chunks.length);
  await Promise.all([loader.load("", "", "KICK BACK"), loader.load("", "", "幼女 myth"), loader.load("", ""), loader.load("2026", "summer"), loader.load("2020", "winter")]);
  expect(requests.filter((path) => manifest.chunks.some((chunk) => chunk.url === path))).toHaveLength(chunks.length);
  expect(new Set(requests).size).toBe(requests.length);
  expect(peak).toBeLessThanOrEqual(4);
});

it("rejects unsafe manifests and oversized or mismatched content, then allows a fresh retry", async () => {
  const { manifest, chunks } = await fixture;
  const first = manifest.chunks[0]!;
  const single = { ...manifest, entries: first.entries, bytes: first.bytes, decodedBytes: first.decodedBytes, chunks: [first] };
  expect(() => parseSearchIndexManifest(JSON.stringify({ ...single, chunks: [{ ...first, url: "https://unapproved.example/index.json" }] }))).toThrow("Invalid search chunk");
  expect(() => parseSearchIndexManifest(JSON.stringify({ ...single, bytes: MAX_SEARCH_INDEX_BYTES + 1 }))).toThrow("Invalid search manifest");
  expect(() => parseSearchIndexManifest(JSON.stringify({ ...single, decodedBytes: MAX_SEARCH_INDEX_BYTES + 1 }))).toThrow("Invalid search manifest");
  const original = chunks[0]!.content;
  const caches: Array<RequestCache | undefined> = [];
  let corrupt = true;
  const fetcher: typeof fetch = async (_input, init) => {
    caches.push(init?.cache);
    return new Response(corrupt ? ` ${original.slice(1)}` : original, { headers: { "Content-Type": "application/json" } });
  };
  const loader = createCatalogIndexLoader(JSON.stringify(single), fetcher);
  await expect(loader.load("", "")).rejects.toThrow("checksum mismatch");
  corrupt = false;
  expect(await loader.load("", "")).toEqual(decodeCompactSearchChunk(original, first.entries, first.decodedBytes));
  const expanded = decodeCompactSearchChunk(original, first.entries, first.decodedBytes).map(expandCompactAnime);
  const legacyChunk = { ...first, decodedBytes: Buffer.byteLength(serializeCatalogSearchIndex(expanded)) };
  const legacy = { ...single, version: 3, decodedBytes: legacyChunk.decodedBytes, chunks: [legacyChunk] };
  const oldLoader = createCatalogIndexLoader(JSON.stringify(legacy), fetcher);
  expect(await oldLoader.load("", "")).toEqual(expanded);
  expect(caches).toEqual(["default", "reload", "default"]);
  const oversized = createCatalogIndexLoader(JSON.stringify(single), async () => new Response(`${original} `, { headers: { "Content-Type": "application/json" } }));
  await expect(oversized.load("", "")).rejects.toThrow("byte limit exceeded");
});

it("preserves literal overrides and bounds decoded expansion before accepting a compact index", async () => {
  const { index, chunks } = await fixture;
  const sample = structuredClone(index.find((anime) => anime.themes.length)!);
  sample.searchText = "既有搜尋文字";
  const theme = sample.themes[0]!;
  theme.id = "legacy-use-id";
  theme.terms[0] = "既有多語搜尋 ＡＢＣ";
  theme.terms[1] = "別名與其他發行品";
  theme.terms[2] = "既有創作者名義";
  const legacy = serializeCatalogSearchIndex([sample]);
  const source = encodeCatalogSearchChunk([sample]);
  expect(serializeCatalogSearchIndex(decodeCatalogSearchChunk(source, 1, Buffer.byteLength(legacy)))).toBe(legacy);
  const first = chunks[0]!;
  const firstExpanded = decodeCompactSearchChunk(first.content, first.entries, first.decodedBytes).map(expandCompactAnime);
  const firstLegacyBytes = Buffer.byteLength(serializeCatalogSearchIndex(firstExpanded));
  for (const [decode, bytes, serialize] of [
    [decodeCatalogSearchChunk, firstLegacyBytes, (source: string) =>
      serializeCatalogSearchIndex(decodeCatalogSearchChunk(source, first.entries, firstLegacyBytes))],
    [decodeCompactSearchChunk, first.decodedBytes, (source: string) =>
      serializeCompactSearchIndex(decodeCompactSearchChunk(source, first.entries, first.decodedBytes))]
  ] as const) {
    const expected = serialize(first.content);
    const localeLower = String.prototype.toLocaleLowerCase;
    const locale = vi.spyOn(String.prototype, "toLocaleLowerCase").mockImplementation(function (this: string) { return localeLower.call(this, "tr"); });
    try {
      expect(serialize(first.content)).toBe(expected);
    } finally { locale.mockRestore(); }
    expect(() => decode(first.content, first.entries, MAX_SEARCH_CHUNK_BYTES + 1)).toThrow("decoding budget");
    expect(() => decode(first.content, first.entries, bytes - 1)).toThrow();
    const expanded = JSON.parse(first.content);
    expanded.anime[0][7] = Array(2_000).fill(0);
    expect(() => decode(JSON.stringify(expanded), first.entries, bytes)).toThrow("decoding budget");
    expanded.anime[0][7] = [-1];
    expect(() => decode(JSON.stringify(expanded), first.entries, bytes)).toThrow("Invalid packed search chunk");
  }
  const missing = JSON.parse(source);
  missing.anime[0][8][0].length = 8;
  const incomplete = JSON.stringify(missing);
  expect(() => decodeCatalogSearchChunk(incomplete, 1, Buffer.byteLength(legacy))).toThrow("Invalid packed search chunk");
  expect(() => decodeCompactSearchChunk(incomplete, 1, Buffer.byteLength(serializeCompactSearchIndex([compactSearchAnime(sample)])))).toThrow("Invalid packed search chunk");
});

it("round-trips shared wire strings and rejects invalid or unbounded references", async () => {
  const { index } = await fixture;
  const sample = structuredClone(index.find((anime) => anime.themes.length)!);
  const title = "繁體中文・日本語 & <Title>";
  const rows = Array.from({ length: 4 }, (_, position) => {
    const slug = `dictionary-${position}`;
    const anime = { ...sample, slug, searchText: "追放されました", titleJa: title };
    const theme = { ...sample.themes[0]!, id: `${slug}-op-1`, type: "OP" as const, sequence: 1,
      titleJa: title, artistDisplayName: "同一の歌手", terms: ["追加搜尋文字", "別名", "創作者"] as [string, string, string] };
    return { ...anime, themes: [theme] };
  });
  const compact = rows.map(compactSearchAnime);
  const smallSource = encodeCatalogSearchChunk(rows.slice(0, 1));
  expect(JSON.parse(smallSource).version).toBe(2);
  expect(decodeCompactSearchChunk(smallSource, 1, Buffer.byteLength(serializeCompactSearchIndex(compact.slice(0, 1)))))
    .toEqual(compact.slice(0, 1));
  const decodedBytes = Buffer.byteLength(serializeCompactSearchIndex(compact));
  const source = encodeCatalogSearchChunk(rows);
  const packed = JSON.parse(source);
  expect(packed.version).toBe(3);
  expect(packed.strings).toContain(title);
  expect(typeof packed.anime[0][1]).toBe("number");
  expect(typeof packed.anime[0][8][0][0]).toBe("number");
  expect(typeof packed.anime[0][8][0][7][0]).toBe("number");
  expect(decodeCompactSearchChunk(source, rows.length, decodedBytes)).toEqual(compact);
  const legacy = serializeCatalogSearchIndex(rows);
  expect(serializeCatalogSearchIndex(decodeCatalogSearchChunk(source, rows.length, Buffer.byteLength(legacy)))).toBe(legacy);

  const decode = (candidate: unknown) => decodeCompactSearchChunk(JSON.stringify(candidate), rows.length, decodedBytes);
  expect(() => decode({ ...packed, version: 2 })).toThrow("Invalid packed search chunk");
  expect(() => decode({ ...packed, strings: [] })).toThrow("Invalid packed search chunk");
  expect(() => decode({ ...packed, strings: [0] })).toThrow("Invalid packed search chunk");
  expect(() => decode({ ...packed, strings: [...packed.strings, title] })).toThrow("Invalid packed search chunk");
  expect(() => decode({ ...packed, strings: [...packed.strings, "未使用"] })).toThrow("Invalid packed search chunk");
  for (const invalidReference of [-1, 0.5, packed.strings.length]) {
    const invalid = structuredClone(packed);
    invalid.anime[0][8][0][7][0] = invalidReference;
    expect(() => decode(invalid)).toThrow("Invalid packed search chunk");
  }
  const expansion = structuredClone(packed);
  expansion.strings[packed.anime[0][1]] = "あ".repeat(decodedBytes);
  expect(() => decode(expansion)).toThrow("Search decoding budget exceeded");
});
