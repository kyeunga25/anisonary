import type { PublicExternalLink, PublicLinkType, PublicTheme, PublicThemeSource } from "@/types/public-api";

const linkTypeLabels: Record<PublicLinkType, string> = {
  direct_track: "直接歌曲",
  direct_album: "直接專輯",
  search_result: "搜尋結果",
  official_landing_page: "官方頁面",
  physical_purchase: "實體購買",
  digital_purchase: "數位購買"
};

export function externalLinkTypeLabel(type: PublicLinkType): string {
  return linkTypeLabels[type];
}

// Storefronts can also occur as standalone sources (including legacy Apple lookups).
// Only group known services. Different publishers on a shared domain are not aliases.
const services = new Map(Object.entries({
  "music.apple.com": "Apple Music", "itunes.apple.com": "Apple Music",
  "open.spotify.com": "Spotify", "music.youtube.com": "YouTube Music",
  "music.amazon.co.jp": "Amazon Music", "music.amazon.com": "Amazon Music",
  "kkbox.com": "KKBOX", "mora.jp": "mora", "ototoy.jp": "OTOTOY",
  "s.awa.fm": "AWA", "music.line.me": "LINE MUSIC", "music-tw.line.me": "LINE MUSIC",
  "recochoku.jp": "レコチョク", "music.orimyu.com": "オリミュウストア",
  "qobuz.com": "Qobuz", "deezer.com": "Deezer", "api.deezer.com": "Deezer",
  "sp-m.mu-mo.net": "mu-mo"
}));

function service(url: URL) {
  return services.get(url.hostname.replace(/^www\./, ""));
}

function regionRank(url: URL, region?: PublicExternalLink["region"]) {
  // Use the original storefront when older records have no explicit region.
  const code = region && region !== "UNKNOWN" ? region :
    (url.searchParams.get("country") ?? url.pathname.split("/")[1]?.split("-")[0])?.toUpperCase();
  return code === "JP" ? 0 : code === "HK" ? 1 : code === "TW" ? 2 : 3;
}

const linkRank: Record<PublicLinkType, number> = {
  direct_track: 0, direct_album: 1, digital_purchase: 2, physical_purchase: 2,
  official_landing_page: 3, search_result: 4
};

export function songLinkDisplay(theme: Pick<PublicTheme, "id" | "links" | "recordings" | "releases" | "sources" | "evidence">) {
  const chosen = new Map<string, PublicExternalLink>();
  const platformUrls = new Set<string>();
  const sourceChoices = new Map<string, PublicThemeSource>();
  const sources: PublicThemeSource[] = [];
  // Require evidence for this exact destination. A catalogue entry cannot
  // endorse itself, and a general song credit is not a link attribution.
  const referrals = new Set<string>();
  for (const row of theme.evidence ?? []) {
    if (row.target !== "link" || !row.targetId || !row.fields.includes("url")) continue;
    const target = new URL(row.targetId);
    if (row.sourceUrls.some((url) => {
      if (url === row.targetId) return false;
      const source = new URL(url);
      return source.hostname !== target.hostname && !service(source)
        && theme.sources.some((item) => item.url === url && item.role === "first_party");
    })) referrals.add(row.targetId);
  }

  function rank(link: PublicExternalLink) {
    const recording = theme.recordings?.find((item) => item.id === link.recordingId);
    // Do not displace a main vocal with a regional instrumental or remix.
    const variant = recording && recording.kind !== "vocal" && recording.kind !== "character";
    return [linkRank[link.linkType], variant ? 1 : 0, referrals.has(link.url) ? 0 : 1,
      regionRank(new URL(link.url), link.region),
      recording?.format === "full" ? 0 : recording ? 1 : 2];
  }

  for (const link of theme.links) {
    const platform = service(new URL(link.url)) ?? link.platform;
    const key = platform.toLowerCase();
    platformUrls.add(link.url);
    if (link.availability === "unavailable") continue;
    const current = chosen.get(key);
    if (current) {
      const before = rank(current);
      const after = rank(link);
      const difference = after.findIndex((value, i) => value !== before[i]);
      if (difference < 0 || after[difference]! >= before[difference]!) continue;
    }
    chosen.set(key, link);
  }

  for (const source of theme.sources) {
    if (platformUrls.has(source.url)) continue;
    const url = new URL(source.url);
    const platform = service(url);
    if (!platform) {
      sources.push(source);
      continue;
    }
    platformUrls.add(source.url);
    if (chosen.has(platform.toLowerCase())) continue;
    const current = sourceChoices.get(platform);
    if (!current || regionRank(url) < regionRank(new URL(current.url))) {
      sourceChoices.set(platform, { ...source, label: platform });
    }
  }
  sources.push(...sourceChoices.values());

  const links = Array.from(chosen.values(), (link, index) => {
    const platform = service(new URL(link.url));
    const recording = theme.recordings?.find((item) => item.id === link.recordingId);
    const release = theme.releases?.find((item) => item.id === link.releaseId);
    const title = platform ? recording?.title ?? (link.linkType === "direct_album" ? release?.title : undefined) : link.label;
    return {
      ...link, anchor: `platform-${theme.id}-${index}`,
      platform: platform && !/^itunes/i.test(link.platform) ? platform : link.platform,
      title, source: theme.sources.find((source) => source.url === link.url)
    };
  });
  return { links, sources, platformUrls };
}

export type SongLinkDisplay = ReturnType<typeof songLinkDisplay>;
