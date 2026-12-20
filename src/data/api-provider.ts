import type { PublicDataProvider } from "@/data/provider";
import { deriveThemeDataStatus, themeDataFields } from "@/utils/theme-data-status";
import type {
  PublicAnimeCard,
  PublicAnimeDetail,
  PublicCatalogReference,
  PublicCreatorCredit,
  PublicExternalLink,
  PublicFieldEvidence,
  PublicRecording,
  PublicRelease,
  PublicSeasonDetail,
  PublicSeasonSummary,
  PublicTheme,
  PublicThemeAvailability,
  PublicThemeDataStatus,
  PublicThemeSource,
  PublicVideo,
  Quarter
} from "@/types/public-api";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_LENGTH = 500;
const MAX_THEME_SOURCES = 100;
const seasonIdPattern = /^\d{4}-(winter|spring|summer|fall)$/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const broadcastTimePattern = /^(?:[01]\d|2\d):[0-5]\d$/;
const iso8601Pattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const youtubeVideoIdPattern = /^[A-Za-z0-9_-]{11}$/;

const quarters = ["winter", "spring", "summer", "fall"] as const;
const creatorRoles = [
  "vocals",
  "lyrics",
  "translation",
  "composition",
  "songwriting",
  "arrangement",
  "group_member",
  "other"
] as const;
const videoTypes = [
  "creditless_op",
  "creditless_ed",
  "tv_size",
  "full_music_video",
  "music_video",
  "art_track",
  "lyric_video",
  "live",
  "pv",
  "official_audio",
  "other"
] as const;
const linkTypes = [
  "direct_track",
  "direct_album",
  "search_result",
  "official_landing_page",
  "physical_purchase",
  "digital_purchase"
] as const;
const linkRegions = ["JP", "HK", "TW", "GLOBAL", "UNKNOWN"] as const;
const animeStatuses = ["upcoming", "airing", "finished", "unknown"] as const;
const themeAvailabilities = ["documented", "not_announced", "pending_verification", "not_used"] as const satisfies readonly PublicThemeAvailability[];
const sourceLanguages = ["zh-Hant", "zh-Hans", "ja", "en", "multi"] as const;
const themeSourceRoles = ["first_party", "cross_check"] as const;
const animeSourceRoles = [
  "first_party",
  "identifier",
  "localized_cross_check",
  "theme_cross_check",
  "broadcast_cross_check"
] as const;
const catalogSourceRoles = ["inventory", "cross_check"] as const;
const allowedImageOrigins = new Set(["https://s4.anilist.co"]);
const catalogReferenceOrigins = {
  annict: {
    catalogUrl: "https://annict.com",
    documentationUrl: "https://docs.annict.com",
    apiQueryUrl: "https://api.annict.com",
    language: "ja",
    sourceRole: "inventory"
  },
  bangumi: {
    catalogUrl: "https://bgm.tv",
    documentationUrl: "https://bangumi.github.io",
    apiQueryUrl: "https://api.bgm.tv",
    language: "zh-Hans",
    sourceRole: "cross_check"
  }
} as const;

class ContractError extends Error {}

function invalidContract(): never {
  throw new ContractError("Public API contract validation failed");
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalidContract();
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLength = MAX_TEXT_LENGTH): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || value.trim() !== value) {
    invalidContract();
  }
  return value;
}

function optionalText(value: unknown, maxLength = MAX_TEXT_LENGTH): string | undefined {
  return value === undefined ? undefined : text(value, maxLength);
}

function bool(value: unknown): boolean {
  if (typeof value !== "boolean") invalidContract();
  return value;
}

function optionalBool(value: unknown): boolean | undefined {
  return value === undefined ? undefined : bool(value);
}

function integer(value: unknown, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) invalidContract();
  return value as number;
}

function optionalInteger(value: unknown, min: number, max: number): number | undefined {
  return value === undefined ? undefined : integer(value, min, max);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) invalidContract();
  return value as T;
}

function array(value: unknown, minLength: number, maxLength: number): unknown[] {
  if (!Array.isArray(value) || value.length < minLength || value.length > maxLength) invalidContract();
  return value;
}

function httpsUrl(value: unknown): string {
  const candidate = text(value, 2_048);
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    invalidContract();
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) invalidContract();
  return parsed.href;
}

function optionalHttpsUrl(value: unknown): string | undefined {
  return value === undefined ? undefined : httpsUrl(value);
}

function imageHttpsUrl(value: unknown): string {
  const candidate = httpsUrl(value);
  if (!allowedImageOrigins.has(new URL(candidate).origin)) invalidContract();
  return candidate;
}

function optionalImageHttpsUrl(value: unknown): string | undefined {
  return value === undefined ? undefined : imageHttpsUrl(value);
}

function iso8601(value: unknown): string {
  const candidate = text(value, 40);
  const [year, month, day] = candidate.slice(0, 10).split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year!, month! - 1, day!));
  if (
    !iso8601Pattern.test(candidate) ||
    Number.isNaN(Date.parse(candidate)) ||
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() + 1 !== month ||
    calendarDate.getUTCDate() !== day
  ) {
    invalidContract();
  }
  return candidate;
}

function optionalIso8601(value: unknown): string | undefined {
  return value === undefined ? undefined : iso8601(value);
}

function slug(value: unknown, maxLength = 160): string {
  const candidate = text(value, maxLength);
  if (!slugPattern.test(candidate)) invalidContract();
  return candidate;
}

function unique(values: string[]): void {
  if (new Set(values).size !== values.length) invalidContract();
}

function parseSeasonSummary(value: unknown): PublicSeasonSummary {
  const item = record(value);
  const id = text(item.id, 20);
  const year = integer(item.year, 2000, 2100);
  const quarter = oneOf(item.quarter, quarters) as Quarter;
  if (!seasonIdPattern.test(id) || id !== `${year}-${quarter}`) invalidContract();

  return {
    id,
    year,
    quarter,
    titleZhHant: text(item.titleZhHant),
    titleJa: text(item.titleJa)
  };
}

function parseCatalogReference(value: unknown): PublicCatalogReference {
  const item = record(value);
  const id = oneOf(item.id, ["annict", "bangumi"] as const);
  const catalogUrl = httpsUrl(item.catalogUrl);
  const documentationUrl = httpsUrl(item.documentationUrl);
  const apiQueryUrl = httpsUrl(item.apiQueryUrl);
  const expectedOrigins = catalogReferenceOrigins[id];
  if (
    new URL(catalogUrl).origin !== expectedOrigins.catalogUrl ||
    new URL(documentationUrl).origin !== expectedOrigins.documentationUrl ||
    new URL(apiQueryUrl).origin !== expectedOrigins.apiQueryUrl ||
    item.language !== expectedOrigins.language ||
    item.sourceRole !== expectedOrigins.sourceRole
  ) {
    invalidContract();
  }

  return {
    id,
    name: text(item.name),
    locale: oneOf(item.locale, ["ja", "zh"] as const),
    languageLabel: text(item.languageLabel),
    language: oneOf(item.language, sourceLanguages),
    role: text(item.role, 1_000),
    sourceRole: oneOf(item.sourceRole, catalogSourceRoles),
    reviewState: oneOf(item.reviewState, ["reviewed"] as const),
    verifiedAt: iso8601(item.verifiedAt),
    catalogUrl,
    documentationUrl,
    apiQueryUrl,
    accessNote: text(item.accessNote, 1_000),
    limitations: text(item.limitations, 1_000)
  };
}

function parseAnimeCard(value: unknown): PublicAnimeCard {
  const item = record(value);
  const card: PublicAnimeCard = {
    id: slug(item.id),
    slug: slug(item.slug),
    titleJa: text(item.titleJa),
    posterAlt: text(item.posterAlt, 1_000),
    opCount: integer(item.opCount, 0, 99),
    edCount: integer(item.edCount, 0, 99),
    hasOfficialVideo: bool(item.hasOfficialVideo)
  };

  const titleZhHant = optionalText(item.titleZhHant);
  const titleRomaji = optionalText(item.titleRomaji);
  const posterUrl = optionalImageHttpsUrl(item.posterUrl);
  const bannerUrl = optionalImageHttpsUrl(item.bannerUrl);
  const bannerAlt = optionalText(item.bannerAlt, 1_000);
  const imageSourceUrl = optionalHttpsUrl(item.imageSourceUrl);
  const imageSourceLabel = optionalText(item.imageSourceLabel);
  const editorialWeekday = optionalInteger(item.editorialWeekday, 1, 7);
  const broadcastTimeJst = optionalText(item.broadcastTimeJst, 5);
  const broadcastLabel = optionalText(item.broadcastLabel, 1_000);

  if (broadcastTimeJst !== undefined && !broadcastTimePattern.test(broadcastTimeJst)) invalidContract();
  if ((bannerUrl === undefined) !== (bannerAlt === undefined)) invalidContract();
  if ((imageSourceUrl === undefined) !== (imageSourceLabel === undefined)) invalidContract();

  if (titleZhHant !== undefined) card.titleZhHant = titleZhHant;
  if (titleRomaji !== undefined) card.titleRomaji = titleRomaji;
  if (posterUrl !== undefined) card.posterUrl = posterUrl;
  if (bannerUrl !== undefined) card.bannerUrl = bannerUrl;
  if (bannerAlt !== undefined) card.bannerAlt = bannerAlt;
  if (imageSourceUrl !== undefined) card.imageSourceUrl = imageSourceUrl;
  if (imageSourceLabel !== undefined) card.imageSourceLabel = imageSourceLabel;
  if (editorialWeekday !== undefined) card.editorialWeekday = editorialWeekday;
  if (broadcastTimeJst !== undefined) card.broadcastTimeJst = broadcastTimeJst;
  if (broadcastLabel !== undefined) card.broadcastLabel = broadcastLabel;
  if (item.broadcastBySeason !== undefined) {
    const entries = Object.entries(record(item.broadcastBySeason));
    if (!entries.length || entries.length > 100) invalidContract();
    card.broadcastBySeason = Object.fromEntries(entries.map(([seasonId, value]) => {
      if (!seasonIdPattern.test(seasonId)) invalidContract();
      const schedule = record(value);
      const broadcastTimeJst = text(schedule.broadcastTimeJst, 5);
      if (!broadcastTimePattern.test(broadcastTimeJst)) invalidContract();
      return [seasonId, {
        editorialWeekday: integer(schedule.editorialWeekday, 1, 7),
        broadcastTimeJst,
        broadcastLabel: text(schedule.broadcastLabel, 1_000)
      }];
    }));
  }
  return card;
}

function parseCreatorCredit(value: unknown): PublicCreatorCredit {
  const item = record(value);
  const credit: PublicCreatorCredit = {
    name: text(item.name),
    role: oneOf(item.role, creatorRoles)
  };
  const creatorSlug = item.creatorSlug === undefined ? undefined : slug(item.creatorSlug);
  if (creatorSlug !== undefined) credit.creatorSlug = creatorSlug;
  if (item.groupName !== undefined) credit.groupName = text(item.groupName);
  if (credit.role === "group_member" && !credit.groupName) invalidContract();
  return credit;
}

function parseVideo(value: unknown): PublicVideo {
  const item = record(value);
  const youtubeVideoId = text(item.youtubeVideoId, 11);
  if (!youtubeVideoIdPattern.test(youtubeVideoId)) invalidContract();
  return {
    youtubeVideoId,
    title: text(item.title, 1_000),
    type: oneOf(item.type, videoTypes),
    channelName: text(item.channelName),
    officialStatus: oneOf(item.officialStatus, ["official", "licensed"] as const),
    embeddable: bool(item.embeddable),
    ...(item.embedAvailability === undefined ? {} : { embedAvailability: oneOf(item.embedAvailability, ["unknown"] as const) }),
    ...parseMediaRelations(item)
  };
}

function parseMediaRelations(item: Record<string, unknown>): { recordingId?: string; releaseId?: string } {
  return {
    ...(item.recordingId === undefined ? {} : { recordingId: slug(item.recordingId) }),
    ...(item.releaseId === undefined ? {} : { releaseId: slug(item.releaseId) })
  };
}

function parseExternalLink(value: unknown): PublicExternalLink {
  const item = record(value);
  return {
    platform: text(item.platform),
    label: text(item.label, 1_000),
    url: httpsUrl(item.url),
    linkType: oneOf(item.linkType, linkTypes),
    region: oneOf(item.region, linkRegions),
    ...parseMediaRelations(item),
    ...(item.verifiedAt === undefined ? {} : { verifiedAt: iso8601(item.verifiedAt) }),
    ...(item.availability === undefined ? {} : { availability: oneOf(item.availability, ["available", "unavailable", "unknown"] as const) })
  };
}

function parseThemeSource(value: unknown): PublicThemeSource {
  const item = record(value);
  return {
    label: text(item.label, 1_000),
    url: httpsUrl(item.url),
    language: oneOf(item.language, sourceLanguages),
    role: oneOf(item.role, themeSourceRoles),
    verifiedAt: iso8601(item.verifiedAt)
  };
}

function parseRecording(value: unknown): PublicRecording {
  const item = record(value);
  return {
    id: slug(item.id), title: text(item.title),
    format: oneOf(item.format, ["full", "tv", "short", "unknown"] as const),
    kind: oneOf(item.kind, ["vocal", "instrumental", "rearrangement", "character", "live", "remix"] as const),
    ...(item.credits === undefined ? {} : { credits: array(item.credits, 0, 50).map(parseCreatorCredit) })
  };
}

function parseReleaseDate(value: unknown): NonNullable<PublicRelease["date"]> {
  const item = record(value);
  const precision = oneOf(item.precision, ["year", "month", "day"] as const);
  const date = text(item.value, 10);
  if (precision === "day") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) invalidContract();
    iso8601(date);
  } else if (precision === "month") {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(date)) invalidContract();
  } else if (!/^\d{4}$/.test(date)) invalidContract();
  integer(Number(date.slice(0, 4)), 1900, 2100);
  return { value: date, precision };
}

function parseRelease(value: unknown): PublicRelease {
  const item = record(value);
  return {
    id: slug(item.id), title: text(item.title),
    type: oneOf(item.type, ["single", "album", "ep", "compilation", "soundtrack"] as const),
    artistDisplayName: text(item.artistDisplayName),
    ...(item.date === undefined ? {} : { date: parseReleaseDate(item.date) }),
    ...(item.label === undefined ? {} : { label: text(item.label) }),
    ...(item.region === undefined ? {} : { region: oneOf(item.region, linkRegions) }),
    ...(item.edition === undefined ? {} : { edition: text(item.edition) }),
    ...(item.catalogNumber === undefined ? {} : { catalogNumber: text(item.catalogNumber, 80) }),
    tracks: array(item.tracks, 1, 100).map((value) => {
      const track = record(value);
      return {
        title: text(track.title),
        ...(track.recordingId === undefined ? {} : { recordingId: slug(track.recordingId) }),
        ...(track.disc === undefined ? {} : { disc: integer(track.disc, 1, 99) }),
        ...(track.position === undefined ? {} : { position: integer(track.position, 1, 999) })
      };
    })
  };
}

function parseFieldEvidence(value: unknown): PublicFieldEvidence {
  const item = record(value);
  const evidence: PublicFieldEvidence = {
    target: oneOf(item.target, ["song", "anime_use", "credits", "recording", "release", "video", "link"] as const),
    ...(item.targetId === undefined ? {} : { targetId: text(item.targetId, 2_048) }),
    fields: array(item.fields, 1, 20).map((field) => oneOf(field, [
      "title", "artist", "usage", "credits", "format", "kind", "date", "edition", "catalog_number", "tracklist", "url", "type", "availability"
    ] as const)),
    sourceUrls: array(item.sourceUrls, 1, 20).map(httpsUrl),
    verifiedAt: iso8601(item.verifiedAt)
  };
  unique(evidence.fields);
  unique(evidence.sourceUrls);
  return evidence;
}

function validateSongRelations(theme: PublicTheme): void {
  if (theme.videos.some((video) => video.embedAvailability === "unknown" && video.embeddable)) invalidContract();
  const recordingIds = (theme.recordings ?? []).map((item) => item.id);
  const releaseIds = (theme.releases ?? []).map((item) => item.id);
  unique(recordingIds);
  unique(releaseIds);
  if ((theme.recordings || theme.releases || theme.evidence) && !theme.songId) invalidContract();
  if (theme.seasonIds?.length && !theme.evidence?.some((evidence) =>
    evidence.target === "anime_use" && evidence.targetId === theme.id && evidence.fields.includes("usage") &&
    evidence.sourceUrls.some((url) => theme.sources.some((source) => source.url === url && source.role === "first_party"))
  )) invalidContract();
  for (const media of [...theme.videos, ...theme.links, ...(theme.releases ?? []).flatMap((release) => release.tracks)]) {
    if (media.recordingId && !recordingIds.includes(media.recordingId)) invalidContract();
    if ("releaseId" in media && media.releaseId && !releaseIds.includes(media.releaseId)) invalidContract();
    if (media.recordingId && "releaseId" in media && media.releaseId &&
      !theme.releases?.find((release) => release.id === media.releaseId)?.tracks.some((track) => track.recordingId === media.recordingId)) invalidContract();
  }
  for (const evidence of theme.evidence ?? []) {
    const targets = {
      song: [theme.songId], anime_use: [theme.id], credits: [undefined],
      recording: recordingIds, release: releaseIds,
      video: theme.videos.map((video) => video.youtubeVideoId), link: theme.links.map((link) => link.url)
    };
    if (!(targets[evidence.target] as (string | undefined)[]).includes(evidence.targetId)) invalidContract();
    for (const url of evidence.sourceUrls) {
      const source = theme.sources.find((source) => source.url === url);
      if (!source || evidence.verifiedAt > source.verifiedAt) invalidContract();
    }
  }
  for (const [target, ids] of [["recording", recordingIds], ["release", releaseIds]] as const) {
    for (const id of ids) {
      if (!theme.evidence?.some((evidence) => evidence.target === target && evidence.targetId === id &&
        evidence.sourceUrls.some((url) => theme.sources.some((source) => source.url === url && source.role === "first_party")))) invalidContract();
    }
  }
}

function parseThemeDataStatus(value: unknown, theme: PublicTheme): PublicThemeDataStatus {
  const item = record(value);
  oneOf(item.basis, ["stored_fields_and_evidence"] as const);
  const basic = oneOf(item.basic, ["field_evidence_recorded", "sources_recorded"] as const);
  const basicVerifiedAt = optionalIso8601(item.basicVerifiedAt);
  const details = record(item.details);
  const parsedDetails: PublicThemeDataStatus["details"] = {
    credits: oneOf(details.credits, ["not_recorded", "partial", "roles_recorded"] as const),
    recordings: oneOf(details.recordings, ["not_recorded", "format_unknown", "recorded"] as const),
    videos: oneOf(details.videos, ["not_recorded", "links_only", "recorded"] as const),
    releases: oneOf(details.releases, ["not_recorded", "recorded"] as const),
    platforms: oneOf(details.platforms, ["not_recorded", "entry_links_only", "exact_links_recorded"] as const)
  };
  const pendingFields = array(item.pendingFields, 0, themeDataFields.length).map((field) => oneOf(field, themeDataFields));
  unique(pendingFields);
  const followUp = item.followUp === undefined ? undefined : array(item.followUp, 1, 30).map((value) => {
    const gap = record(value);
    const fields = array(gap.fields, 1, themeDataFields.length).map((field) => oneOf(field, themeDataFields));
    unique(fields);
    return {
      fields,
      note: text(gap.note, 1_000),
      resumeWhen: text(gap.resumeWhen, 1_000),
      ...(gap.checkedAt === undefined ? {} : { checkedAt: iso8601(gap.checkedAt) })
    };
  });
  const expected = deriveThemeDataStatus(theme, followUp);
  if (basic !== expected.basic || basicVerifiedAt !== expected.basicVerifiedAt
    || Object.entries(parsedDetails).some(([key, value]) => value !== expected.details[key as keyof typeof parsedDetails])
    || pendingFields.length !== expected.pendingFields.length
    || pendingFields.some((field) => !expected.pendingFields.includes(field))) invalidContract();
  return expected;
}

function hasUnverifiedUseSourceGap(theme: PublicTheme): boolean {
  return theme.seasonIds?.length === 0
    && theme.dataStatus?.basic === "sources_recorded"
    && theme.dataStatus.basicVerifiedAt === undefined
    && theme.dataStatus.pendingFields.includes("basic_evidence")
    && theme.dataStatus.pendingFields.includes("use_quarters")
    && !!theme.dataStatus.followUp?.some((gap) => gap.fields.includes("basic_evidence") && gap.fields.includes("use_quarters"))
    && !theme.evidence?.some((evidence) => evidence.target === "anime_use");
}

function parseTheme(value: unknown): PublicTheme {
  const item = record(value);
  const theme: PublicTheme = {
    id: slug(item.id),
    type: oneOf(item.type, ["OP", "ED", "IN", "TS"] as const),
    sequence: integer(item.sequence, 1, 99),
    titleJa: text(item.titleJa),
    artistDisplayName: text(item.artistDisplayName),
    credits: array(item.credits, 0, 50).map(parseCreatorCredit),
    videos: array(item.videos, 0, 50).map(parseVideo),
    links: array(item.links, 0, 50).map(parseExternalLink),
    sources: array(item.sources, 1, MAX_THEME_SOURCES).map(parseThemeSource),
    reviewState: oneOf(item.reviewState, ["reviewed"] as const),
    sourceLabels: array(item.sourceLabels, 1, MAX_THEME_SOURCES).map((label) => text(label))
  };

  unique(theme.sourceLabels);
  unique(theme.videos.map((video) => video.youtubeVideoId));
  unique(theme.sources.map((source) => source.url));
  const sourceLabelSet = new Set(theme.sources.map((source) => source.label));
  if (
    sourceLabelSet.size !== theme.sourceLabels.length ||
    theme.sourceLabels.some((label) => !sourceLabelSet.has(label)) ||
    !theme.sources.some((source) => source.role === "cross_check")
  ) {
    invalidContract();
  }

  const titleRomaji = optionalText(item.titleRomaji);
  const titleZhHant = optionalText(item.titleZhHant);
  const usageLabel = optionalText(item.usageLabel, 1_000);
  const versionLabel = optionalText(item.versionLabel);
  const releaseDate = optionalIso8601(item.releaseDate);
  const lastVerifiedAt = optionalIso8601(item.lastVerifiedAt);
  if (titleRomaji !== undefined) theme.titleRomaji = titleRomaji;
  if (titleZhHant !== undefined) theme.titleZhHant = titleZhHant;
  if (usageLabel !== undefined) theme.usageLabel = usageLabel;
  if (versionLabel !== undefined) theme.versionLabel = versionLabel;
  if (releaseDate !== undefined) theme.releaseDate = releaseDate;
  if (item.idAliases !== undefined) theme.idAliases = array(item.idAliases, 1, 50).map((id) => slug(id));
  if (item.seasonIds !== undefined) {
    theme.seasonIds = array(item.seasonIds, 0, 100).map((value) => {
      const id = text(value, 11);
      if (!seasonIdPattern.test(id)) invalidContract();
      return id;
    });
    unique(theme.seasonIds);
  }
  if (item.songId !== undefined) theme.songId = slug(item.songId);
  if (item.recordings !== undefined) theme.recordings = array(item.recordings, 1, 50).map(parseRecording);
  if (item.releases !== undefined) theme.releases = array(item.releases, 1, 50).map(parseRelease);
  if (item.evidence !== undefined) theme.evidence = array(item.evidence, 1, 200).map(parseFieldEvidence);
  validateSongRelations(theme);
  if (lastVerifiedAt !== undefined) {
    const latestSourceVerification = theme.sources
      .map((source) => source.verifiedAt)
      .sort((left, right) => right.localeCompare(left))[0];
    if (lastVerifiedAt !== latestSourceVerification) invalidContract();
    theme.lastVerifiedAt = lastVerifiedAt;
  }
  if (item.dataStatus !== undefined) theme.dataStatus = parseThemeDataStatus(item.dataStatus, theme);
  if (theme.seasonIds?.length === 0 && !theme.dataStatus?.followUp?.some((gap) => gap.fields.includes("use_quarters"))) invalidContract();
  if (!theme.sources.some((source) => source.role === "first_party") && !hasUnverifiedUseSourceGap(theme)) invalidContract();

  return theme;
}

function themeHasOfficialVideo(theme: PublicTheme): boolean {
  if (theme.videos.length > 0) return true;

  return theme.links.some((link) => {
    if (link.platform !== "YouTube" || link.linkType !== "direct_track") return false;
    const hostname = new URL(link.url).hostname;
    return hostname === "youtube.com" || hostname === "www.youtube.com" || hostname === "youtu.be";
  });
}

function parseSource(value: unknown): PublicAnimeDetail["sources"][number] {
  const item = record(value);
  return {
    label: text(item.label, 1_000),
    url: httpsUrl(item.url),
    language: oneOf(item.language, sourceLanguages),
    role: oneOf(item.role, animeSourceRoles),
    verifiedAt: iso8601(item.verifiedAt)
  };
}

function parseSeasonDetail(value: unknown): PublicSeasonDetail {
  const item = record(value);
  const summary = parseSeasonSummary(item);
  const anime = array(item.anime, 0, 500).map(parseAnimeCard);
  unique(anime.map((card) => card.id));
  unique(anime.map((card) => card.slug));

  const verifiedAt = iso8601(item.verifiedAt);
  const catalogReferences = array(item.catalogReferences, 2, 10).map(parseCatalogReference);
  unique(catalogReferences.map((reference) => reference.id));
  if (
    !catalogReferences.some((reference) => reference.sourceRole === "inventory") ||
    !catalogReferences.some((reference) => reference.sourceRole === "cross_check") ||
    catalogReferences.some((reference) => reference.verifiedAt !== verifiedAt)
  ) {
    invalidContract();
  }
  const detail: PublicSeasonDetail = {
    ...summary,
    anime,
    reviewState: oneOf(item.reviewState, ["reviewed"] as const),
    verifiedAt,
    catalogReferences
  };
  const isMockData = optionalBool(item.isMockData);
  if (isMockData !== undefined) detail.isMockData = isMockData;
  const coverageNote = optionalText(item.coverageNote, 500);
  if (coverageNote !== undefined) detail.coverageNote = coverageNote;
  return detail;
}

function parseAnimeDetail(value: unknown): PublicAnimeDetail {
  const item = record(value);
  const card = parseAnimeCard(item);
  const themes = array(item.themes, 0, 100).map(parseTheme);
  const themeAvailability = item.themeAvailability === undefined
    ? themes.length > 0 ? "documented" : "not_announced"
    : oneOf(item.themeAvailability, themeAvailabilities);
  const sources = array(item.sources, 1, 100).map(parseSource);
  unique(themes.flatMap((theme) => [theme.id, ...(theme.idAliases ?? [])]));
  unique(themes.map((theme) => `${theme.type}-${theme.sequence}`));
  unique(sources.map((source) => source.url));

  if (themes.filter((theme) => theme.type === "OP").length !== card.opCount) invalidContract();
  if (themes.filter((theme) => theme.type === "ED").length !== card.edCount) invalidContract();
  if (themes.some(themeHasOfficialVideo) !== card.hasOfficialVideo) invalidContract();
  if ((themes.length > 0) !== (themeAvailability === "documented")) invalidContract();

  const verifiedAt = iso8601(item.verifiedAt);
  const latestSourceVerification = sources
    .map((source) => source.verifiedAt)
    .sort((left, right) => right.localeCompare(left))[0];
  if (
    (!sources.some((source) => source.role === "first_party")
      && (item.officialSiteUrl !== undefined || themes.length === 0 || !themes.every(hasUnverifiedUseSourceGap))) ||
    !sources.some((source) => source.role !== "first_party") ||
    latestSourceVerification !== verifiedAt
  ) {
    invalidContract();
  }

  const detail: PublicAnimeDetail = {
    ...card,
    status: oneOf(item.status, animeStatuses),
    reviewState: oneOf(item.reviewState, ["reviewed"] as const),
    verifiedAt,
    themeAvailability,
    themes,
    sources
  };

  const officialSiteUrl = optionalHttpsUrl(item.officialSiteUrl);
  const anilistUrl = optionalHttpsUrl(item.anilistUrl);
  const bangumiUrl = optionalHttpsUrl(item.bangumiUrl);
  if (officialSiteUrl !== undefined) detail.officialSiteUrl = officialSiteUrl;
  if (anilistUrl !== undefined) detail.anilistUrl = anilistUrl;
  if (bangumiUrl !== undefined) detail.bangumiUrl = bangumiUrl;
  return detail;
}

function parseSeasonList(value: unknown): PublicSeasonSummary[] {
  const seasons = array(value, 1, 100).map(parseSeasonSummary);
  unique(seasons.map((season) => season.id));
  return seasons;
}

function normalizeBaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Anisonary API has an invalid base URL");
  }

  const isLocalHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (
    (parsed.protocol !== "https:" && !isLocalHttp) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("Anisonary API has an invalid base URL");
  }
  return parsed.href.replace(/\/$/, "");
}

async function readJson(response: Response, maxResponseBytes: number): Promise<unknown> {
  if (!response.ok) throw new Error(`Anisonary API request failed (${response.status})`);
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!/^(?:application\/json|[^;\s]+\/[^;\s]+\+json)(?:\s*;|$)/.test(contentType)) {
    throw new Error("Anisonary API returned an invalid content type");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
    throw new Error("Anisonary API response is too large");
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("Anisonary API returned invalid JSON");

  const decoder = new TextDecoder();
  let bytesRead = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxResponseBytes) {
        await reader.cancel();
        throw new Error("Anisonary API response is too large");
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body) as unknown;
  } catch (error) {
    if (error instanceof Error && error.message === "Anisonary API response is too large") throw error;
    throw new Error("Anisonary API returned invalid JSON");
  }
}

export interface ApiProviderOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export class ApiProvider implements PublicDataProvider {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;

  constructor(baseUrl: string, options: ApiProviderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error("Anisonary API has an invalid request timeout");
    }
    if (
      !Number.isInteger(this.maxResponseBytes) ||
      this.maxResponseBytes < 1 ||
      this.maxResponseBytes > MAX_RESPONSE_BYTES
    ) {
      throw new Error("Anisonary API has an invalid response size limit");
    }
  }

  private async request(path: string, allowNotFound = false): Promise<unknown | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          headers: { Accept: "application/json" },
          redirect: "error",
          signal: controller.signal
        });
      } catch {
        if (controller.signal.aborted) throw new Error("Anisonary API request timed out");
        throw new Error("Anisonary API request failed");
      }
      if (allowNotFound && response.status === 404) return null;
      return await readJson(response, this.maxResponseBytes);
    } finally {
      clearTimeout(timeout);
    }
  }

  async getSeasons(): Promise<PublicSeasonSummary[]> {
    const data = await this.request("/seasons.json");
    try {
      return parseSeasonList(data);
    } catch {
      throw new Error("Anisonary API returned an invalid season list");
    }
  }

  async getSeason(seasonId: string): Promise<PublicSeasonDetail | null> {
    if (!seasonIdPattern.test(seasonId)) throw new Error("Anisonary API received an invalid season ID");
    const data = await this.request(`/seasons/${encodeURIComponent(seasonId)}.json`, true);
    if (data === null) return null;
    try {
      const season = parseSeasonDetail(data);
      if (season.id !== seasonId) invalidContract();
      return season;
    } catch {
      throw new Error("Anisonary API returned an invalid season payload");
    }
  }

  async getAnime(requestedSlug: string): Promise<PublicAnimeDetail | null> {
    if (!slugPattern.test(requestedSlug) || requestedSlug.length > 160) {
      throw new Error("Anisonary API received an invalid anime slug");
    }
    const data = await this.request(`/anime/${encodeURIComponent(requestedSlug)}.json`, true);
    if (data === null) return null;
    try {
      const anime = parseAnimeDetail(data);
      if (anime.slug !== requestedSlug) invalidContract();
      return anime;
    } catch {
      throw new Error("Anisonary API returned an invalid anime payload");
    }
  }
}
