import type { PublicAnimeDetail, PublicTheme } from "@/types/public-api";

// Both published IDs refer to 村下孝蔵's 初恋. Preserve each API identity.
// https://tsukigakirei.jp/goods/cd/ and https://nakamura-kun.love/music/?id=ed
const sharedCompositions = new Map([
  ["tsuki-ga-kirei-in-1-song", "ganbare-nakamura-kun-ed-1-song"]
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
