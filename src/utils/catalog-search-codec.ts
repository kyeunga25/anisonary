import { MAX_CATALOG_ANIME, MAX_CATALOG_REFERENCES, MAX_SEARCH_CHUNK_BYTES } from "@/data/catalog-limits";
import type { PublicSeasonSummary } from "@/types/public-api";
import { serializeCatalogSearchIndex, serializeCompactSearchIndex, type CatalogSearchIndex } from "@/utils/catalog-search-index";
import { expandCompactAnime, type CompactSearchIndex, type CompactSearchAnime, type CompactSearchTheme } from "@/utils/catalog-search-compact";

// Version 3 accepts dictionary references in the same text fields as version 2.
// A bare value stores a suffix of a known prefix; a singleton stores a literal override.
type PackedText = string | number;
type Suffix = PackedText | [PackedText];
type PackedTheme = [Suffix, number, number, PackedText, PackedText, number, PackedText, Suffix, Suffix, Suffix, Array<number | string>?];
type PackedAnime = [PackedText, PackedText, PackedText | null, PackedText | null, PackedText, number | null, number, number[], PackedTheme[], PackedText?];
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

function mapPackedText(anime: PackedAnime[], map: (value: PackedText) => PackedText): void {
  const mapSuffix = (value: Suffix): Suffix => Array.isArray(value) ? [map(value[0])] : map(value);
  for (const row of anime) {
    for (const field of [0, 1, 4] as const) row[field] = map(row[field]);
    for (const field of [2, 3] as const) {
      if (row[field] !== null) row[field] = map(row[field]);
    }
    if (row[9] !== undefined) row[9] = map(row[9]);
    for (const theme of row[8]) {
      for (const field of [3, 4, 6] as const) theme[field] = map(theme[field]);
      for (const field of [0, 7, 8, 9] as const) theme[field] = mapSuffix(theme[field]);
    }
  }
}

function packRepeatedText(anime: PackedAnime[]): string[] {
  const counts = new Map<string, number>();
  mapPackedText(anime, (value) => {
    if (typeof value === "string") counts.set(value, (counts.get(value) ?? 0) + 1);
    return value;
  });
  const strings: string[] = [];
  const references = new Map<string, number>();
  let savings = 0;
  // Keep occasional repetitions in place for HTTP compression.
  const repeated = [...counts].filter(([, count]) => count >= 4).sort((left, right) => right[1] - left[1]);
  for (const [value, count] of repeated) {
    if (strings.length === MAX_CATALOG_REFERENCES) break;
    const length = byteLength(JSON.stringify(value));
    const saving = count * (length - String(strings.length).length) - length - 1;
    if (saving > 0) {
      savings += saving;
      references.set(value, strings.length);
      strings.push(value);
    }
  }
  if (savings <= ',"strings":[]'.length) return [];
  mapPackedText(anime, (value) => typeof value === "string" ? references.get(value) ?? value : value);
  return strings;
}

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
  const strings = packRepeatedText(anime);
  const source = JSON.stringify(strings.length ? { version: 3, seasons, strings, anime } : { version: 2, seasons, anime });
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
  const value = JSON.parse(source) as { version?: unknown; seasons?: unknown; strings?: unknown; anime?: unknown } | null;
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
  if (!value || (value.version !== 2 && value.version !== 3)) throw invalid();
  const dictionary = value.version === 3 ? list(value.strings).map(plain) : [];
  if (value.version === 3 && (!dictionary.length || new Set(dictionary).size !== dictionary.length)) throw invalid();
  const usedStrings = new Set<number>();
  const resolveText = (value: unknown): string => {
    if (typeof value !== "number") return plain(value);
    if (!Number.isInteger(value) || value < 0 || value >= dictionary.length) throw invalid();
    usedStrings.add(value);
    return dictionary[value]!;
  };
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
  const text = (value: unknown) => { const result = resolveText(value); consume(byteLength(result)); return intern(result); };
  const expand = (value: unknown, prefix: string) => {
    if (Array.isArray(value)) {
      if (value.length !== 1) throw invalid();
      return text(value[0]);
    }
    const tail = resolveText(value);
    consume(byteLength(prefix) + byteLength(tail));
    return intern(prefix + tail);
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
  const index = rows.map<CompactSearchAnime>((item) => {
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
  if (usedStrings.size !== dictionary.length) throw invalid();
  return index;
}
