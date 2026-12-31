import type { PublicAnimeDetail, PublicTheme } from "@/types/public-api";

// Preserve published identifiers for uses confirmed to share a composition.
const sharedCompositions = new Map([
  // 村下孝蔵 初恋. https://tsukigakirei.jp/goods/cd/ and https://nakamura-kun.love/music/?id=ed
  ["tsuki-ga-kirei-in-1-song", "ganbare-nakamura-kun-ed-1-song"],
  // YOASOBI 祝福 in S1 and S2. Keep each published song and recording ID.
  // https://gundam-official.com/witch-from-mercury/music/opening/ and https://times.abema.tv/articles/-/10040420
  ["mobile-suit-gundam-the-witch-from-mercury-season-2-ed-2-song",
    "mobile-suit-gundam-the-witch-from-mercury-op-1-song"],
  // クラシカロイド MUSIK Collection Vol.2 and Vol.3 (GBCL-2017, GBCL-2018).
  // https://www.sunrise-music.co.jp/list/detail.php?id=159 and https://www.sunrise-music.co.jp/list/detail.php?id=143
  ["classicaloid-ed-12-song", "classicaloid-how-to-win-song"],
  ["classicaloid-ed-17-song", "classicaloid-mikan-zombi-march-song"],
  ["classicaloid-ed-18-song", "classicaloid-maryoku-song"],
  ["classicaloid-ed-14-song", "classicaloid-endless-dream-song"],
  ["classicaloid-in-26-song", "classicaloid-daiuchuu-no-9-song"],
  ["classicaloid-ed-22-song", "classicaloid-houjou-no-yume-song"],
  ["classicaloid-ed-23-song", "classicaloid-funk-inazuma-song"],
  ["classicaloid-ed-19-song", "classicaloid-hakucho-rock-song"]
]);

type SongUse = Pick<PublicTheme, "id" | "type" | "sequence" | "titleJa" | "artistDisplayName"> & {
  usageLabel: PublicTheme["usageLabel"];
  versionLabel: PublicTheme["versionLabel"];
  animeTitle: string;
  slug: string;
};
export type RelatedUses = ReadonlyMap<string, readonly SongUse[]>;

// Build once for the static routes. Season membership never duplicates a use.
export function buildRelatedUses(entries: readonly { anime: PublicAnimeDetail }[]): RelatedUses {
  const groups = new Map<string, Map<string, SongUse>>();
  for (const { anime } of entries) {
    for (const theme of anime.themes) {
      if (!theme.songId) continue;
      const key = sharedCompositions.get(theme.songId) ?? theme.songId;
      const group = groups.get(key) ?? new Map<string, SongUse>();
      const { id, type, sequence, titleJa, artistDisplayName, usageLabel, versionLabel } = theme;
      group.set(id, { id, type, sequence, titleJa, artistDisplayName, usageLabel, versionLabel,
        animeTitle: anime.titleZhHant ?? anime.titleJa, slug: anime.slug });
      groups.set(key, group);
    }
  }
  const related = new Map<string, SongUse[]>();
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    const uses = [...group.values()];
    for (const use of uses) related.set(use.id, uses);
  }
  return related;
}

// Keep previously published fragments scoped to the use where the recording changed.
const recordingAliases = new Map([
  ["aikatsu-in-39-recording-aikatsu-in-27-song-masquerade-cd",
    "aikatsu-in-39-recording-aikatsu-in-27-song-original-cd"],
  ["oshi-no-ko-in-7-recording-oshi-no-ko-star-t-rain-song-new-arrange",
    "oshi-no-ko-in-7-recording-oshi-no-ko-star-t-rain-song-cast-version"],
  ["oshi-no-ko-in-8-recording-oshi-no-ko-sign-wa-b-song-new-arrange",
    "oshi-no-ko-in-8-recording-oshi-no-ko-sign-wa-b-song-cast-version"]
]);

export function previousRecordingAnchor(anchorBase: string, recordingId: string) {
  return recordingAliases.get(`${anchorBase}-recording-${recordingId}`);
}

// A corrected YouTube ID must still accept the old fragment on its original page.
const videoAliases = new Map([
  ["boku-no-hero-academia-2-op-1:iQGAPewPH1s", "video-op-1-iqgapewph1s"]
]);

export function previousVideoAnchors(theme: Pick<PublicTheme, "id" | "type" | "sequence">, videoId: string) {
  const aliases: string[] = [];
  const originalUse = theme.id.match(/-(op|ed|in|ts)-([1-9]\d*)$/);
  if (originalUse && (originalUse[1] !== theme.type.toLowerCase() || Number(originalUse[2]) !== theme.sequence)) {
    aliases.push(`video-${originalUse[1]}-${originalUse[2]}-${videoId}`);
  }
  const corrected = videoAliases.get(`${theme.id}:${videoId}`);
  if (corrected) aliases.push(corrected);
  return aliases;
}
