import { MAX_CATALOG_ANIME, MAX_CATALOG_REFERENCES, MAX_SEARCH_CHUNK_BYTES } from "@/data/catalog-limits";
import type { PublicSeasonSummary } from "@/types/public-api";
import { serializeCatalogSearchIndex, serializeCompactSearchIndex, type CatalogSearchIndex } from "@/utils/catalog-search-index";
import { expandCompactAnime, type CompactSearchIndex, type CompactSearchAnime, type CompactSearchTheme } from "@/utils/catalog-search-compact";

// A string stores a suffix of a known prefix; [string] stores a literal override.
type Suffix = string | [string];
type PackedTheme = [Suffix, number, number, string, string, number, string, Suffix, Suffix, Suffix, Array<number | string>?];
type PackedAnime = [string, string, string | null, string | null, string, number | null, number, number[], PackedTheme[], string?];
const types = ["OP", "ED", "IN", "TS"] as const;
const encoder = new TextEncoder();
const byteLength = (value: string) => encoder.encode(value).byteLength;
const suffix = (value: string, prefix: string): Suffix => value.startsWith(prefix) ? value.slice(prefix.length) : [value];
// Only reconstruct locale-independent ASCII transformations. Any other Unicode
// normalization or casing difference stays verbatim in a literal override.
const prefixText = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase()).replace(/[ \t\r\n\f\v]+/g, " ").replace(/^ +| +$/g, "");
const themePrefix = (type: string, sequence: number, title: string) => prefixText(`${type} ${type}${sequence} theme ${title}`);
const animePart = (anime: Pick<CatalogSearchIndex[number], "titleJa" | "titleZhHant" | "titleRomaji">, season: PublicSeasonSummary) => prefixText([
  anime.titleJa, anime.titleZhHant, anime.titleRomaji, `${season.year} ${season.titleZhHant}`, season.titleJa
].filter(Boolean).join(" "));
const animeSearchText = (anime: CatalogSearchIndex[number]) => prefixText(anime.seasons.map((season) => animePart(anime, season)).join(" "));

export function encodeCatalogSearchChunk(index: CatalogSearchIndex): string {
  const seasons: PublicSeasonSummary[] = [];
  const references = new Map<string, number>();
  const seasonRef = (season: PublicSeasonSummary) => {
    const key = JSON.stringify(season);
    let reference = references.get(key);
    if (reference === undefined) { reference = seasons.length; references.set(key, reference); seasons.push(season); }
    return reference;
  };
  // Keep the default season first in the wire dictionary, then register
  // the remaining memberships before encoding any theme.
  const defaultSeasonRefs = index.map((entry) => {
    const defaultSeason = entry.seasons.find((season) => season.id === entry.seasonId);
    if (!defaultSeason) throw new Error("Default season missing from search memberships");
    const reference = seasonRef(defaultSeason);
    entry.seasons.forEach(seasonRef);
    return reference;
  });
  const ids = new Map(seasons.map((season, position) => [season.id, position]));
  const anime = index.map<PackedAnime>((entry, position) => {
    const themes = entry.themes.map<PackedTheme>((theme) => {
      const row: PackedTheme = [
        suffix(theme.id, `${entry.slug}-`), types.indexOf(theme.type), theme.sequence, theme.titleJa,
        theme.artistDisplayName, Number(theme.hasOfficialVideo), theme.credits,
        suffix(theme.terms[0], themePrefix(theme.type, theme.sequence, theme.titleJa)),
        suffix(theme.terms[1], prefixText(theme.titleJa)),
        suffix(theme.terms[2], prefixText(theme.artistDisplayName))
      ];
      if (theme.seasonIds) row.push(theme.seasonIds.map((id) => ids.get(id) ?? id));
      return row;
    });
    const row: PackedAnime = [entry.slug, entry.titleJa, entry.titleZhHant ?? null, entry.titleRomaji ?? null,
      entry.availability, entry.editorialWeekday ?? null, defaultSeasonRefs[position]!, entry.seasons.map(seasonRef), themes];
    const derived = animeSearchText(entry);
    if (entry.searchText !== derived) row.push(entry.searchText);
    return row;
  });
  const source = JSON.stringify({ version: 2, seasons, anime });
  if (byteLength(source) > MAX_SEARCH_CHUNK_BYTES) throw new Error("Packed search chunk byte limit exceeded");
  return source;
}

export function decodeCatalogSearchChunk(source: string, entries: number, decodedBytes: number): CatalogSearchIndex {
  const index = readCompactSearchChunk(source, entries, decodedBytes).map(expandCompactAnime);
  if (byteLength(serializeCatalogSearchIndex(index)) !== decodedBytes) throw new Error("Decoded search chunk byte mismatch");
  return index;
}

export function decodeCompactSearchChunk(source: string, entries: number, decodedBytes: number): CompactSearchIndex {
  const index = readCompactSearchChunk(source, entries, decodedBytes, true);
  if (byteLength(serializeCompactSearchIndex(index)) !== decodedBytes) throw new Error("Decoded search chunk byte mismatch");
  return index;
}

function readCompactSearchChunk(source: string, entries: number, decodedBytes: number, internStrings = false): CompactSearchIndex {
  if (byteLength(source) > MAX_SEARCH_CHUNK_BYTES || !Number.isInteger(decodedBytes) || decodedBytes < 2 || decodedBytes > MAX_SEARCH_CHUNK_BYTES
    || !Number.isInteger(entries) || entries < 0 || entries > MAX_CATALOG_ANIME) throw new Error("Search decoding budget exceeded");
  const value = JSON.parse(source) as { version?: unknown; seasons?: unknown; anime?: unknown };
  const invalid = () => new Error("Invalid packed search chunk");
  const list = (value: unknown): unknown[] => {
    if (!Array.isArray(value) || value.length > MAX_CATALOG_REFERENCES) throw invalid();
    return value;
  };
  const plain = (value: unknown): string => { if (typeof value !== "string") throw invalid(); return value; };
  const tuple = (value: unknown, required: number): unknown[] => {
    const row = list(value);
    if (row.length !== required && row.length !== required + 1) throw invalid();
    return row;
  };
  if (!value || value.version !== 2) throw invalid();
  const seasons = list(value.seasons).map((item) => {
    const season = item as PublicSeasonSummary;
    if (!season || !/^\d{4}-(winter|spring|summer|fall)$/.test(plain(season.id))
      || !Number.isInteger(season.year) || season.id !== `${season.year}-${season.quarter}`) throw invalid();
    plain(season.titleJa); plain(season.titleZhHant);
    return season;
  });
  const seasonBytes = seasons.map((season) => byteLength(JSON.stringify(season)));
  let remaining = decodedBytes;
  let references = 0;
  const consume = (bytes: number) => { remaining -= bytes; if (remaining < 0) throw new Error("Search decoding budget exceeded"); };
  // Share repeated strings inside a compact chunk. The pool itself is transient,
  // and every occurrence still consumes its full decoded byte budget.
  const strings = internStrings ? new Map<string, string>() : undefined;
  const intern = (value: string) => {
    if (!strings || value.length < 16) return value;
    const existing = strings.get(value);
    if (existing !== undefined) return existing;
    if (strings.size < MAX_CATALOG_REFERENCES) strings.set(value, value);
    return value;
  };
  const text = (value: unknown) => { const result = plain(value); consume(byteLength(result)); return intern(result); };
  const joined = (prefix: string, tail: string) => { consume(byteLength(prefix) + byteLength(tail)); return intern(prefix + tail); };
  const expand = (value: unknown, prefix: string) => {
    if (typeof value === "string") return joined(prefix, value);
    if (!Array.isArray(value) || value.length !== 1) throw invalid();
    return text(value[0]);
  };
  const lookupSeason = (value: unknown): PublicSeasonSummary => {
    if (typeof value !== "number" || !Number.isInteger(value) || !seasons[value]) throw invalid();
    return seasons[value]!;
  };
  const seasonAt = (value: unknown): PublicSeasonSummary => {
    const season = lookupSeason(value);
    if (++references > MAX_CATALOG_REFERENCES) throw invalid();
    consume(seasonBytes[value as number]!);
    return season;
  };
  const rows = list(value.anime);
  if (rows.length !== entries) throw invalid();
  return rows.map<CompactSearchAnime>((item) => {
    const row = tuple(item, 9);
    const slug = text(row[0]);
    const titleJa = text(row[1]);
    const titleZhHant = row[2] === null ? undefined : text(row[2]);
    const titleRomaji = row[3] === null ? undefined : text(row[3]);
    const availability = text(row[4]);
    if (!["documented", "not_announced", "pending_verification", "not_used"].includes(availability)) throw invalid();
    const weekday = row[5];
    if (weekday !== null && (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 7)) throw invalid();
    const seasonId = text(lookupSeason(row[6]).id);
    const memberships = list(row[7]).map(seasonAt);
    if (!memberships.some((season) => season.id === seasonId)) throw invalid();
    let searchText: string;
    if (row.length === 10) searchText = text(row[9]);
    else {
      const parts: string[] = [];
      let bytes = 0;
      for (const season of memberships) {
        const part = animePart({ titleJa, titleZhHant, titleRomaji }, season);
        bytes += byteLength(part) + (parts.length ? 1 : 0);
        if (bytes > remaining) throw new Error("Search decoding budget exceeded");
        parts.push(part);
      }
      searchText = text(prefixText(parts.join(" ")));
    }
    const themes = list(row[8]).map<CompactSearchTheme>((item) => {
      const row = tuple(item, 10);
      const typeIndex = row[1];
      if (typeof typeIndex !== "number" || !Number.isInteger(typeIndex) || !types[typeIndex]) throw invalid();
      const type = types[typeIndex]!;
      const sequence = row[2];
      if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1 || ![0, 1].includes(row[5] as number)) throw invalid();
      const titleJa = text(row[3]);
      const artistDisplayName = text(row[4]);
      const id = expand(row[0], `${slug}-`);
      const seasonIds = row.length === 11 ? list(row[10]).map((reference) =>
        typeof reference === "string" ? text(reference) : text(lookupSeason(reference).id)
      ) : undefined;
      const theme: CompactSearchTheme = [
        id, type, sequence, titleJa, artistDisplayName, row[5] === 1, text(row[6]),
        expand(row[7], themePrefix(type, sequence, titleJa)),
        expand(row[8], prefixText(titleJa)),
        expand(row[9], prefixText(artistDisplayName))
      ];
      if (seasonIds) theme.push(seasonIds);
      return theme;
    });
    return [slug, titleJa, titleZhHant ?? null, titleRomaji ?? null,
      availability as CatalogSearchIndex[number]["availability"], weekday as number | null,
      seasonId, memberships, searchText, themes];
  });
}
