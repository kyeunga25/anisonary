import type { PublicCatalogReference, Quarter } from "@/types/public-api";

export interface CatalogSourceDefinition {
  id: PublicCatalogReference["id"];
  name: string;
  locale: PublicCatalogReference["locale"];
  languageLabel: string;
  language: PublicCatalogReference["language"];
  role: string;
  sourceRole: PublicCatalogReference["sourceRole"];
  documentationUrl: string;
  authMode: "public-read" | "oauth-token";
  fields: string[];
  limitations: string;
}

export const catalogSourceDefinitions: CatalogSourceDefinition[] = [
  {
    id: "annict",
    name: "Annict",
    locale: "ja",
    languageLabel: "日本語",
    language: "ja",
    role: "日本季度全集基準",
    sourceRole: "inventory",
    documentationUrl: "https://docs.annict.com/docs/ja/api/v1/works",
    authMode: "oauth-token",
    fields: ["季度作品範圍", "原文標題", "媒體類型", "首播日", "動畫官方網站"],
    limitations: "社群維護資料可能較官方公布稍遲；播出時間、曲名與 Credits 仍須回到作品官網確認。"
  },
  {
    id: "bangumi",
    name: "Bangumi 番組計劃",
    locale: "zh",
    languageLabel: "中文",
    language: "zh-Hans",
    role: "中文條目與季度缺口交叉核對",
    sourceRole: "cross_check",
    documentationUrl: "https://bangumi.github.io/api/",
    authMode: "public-read",
    fields: ["原文標題", "中文名初步對照", "首播日期", "媒體類型", "條目圖像"],
    limitations: "name_cn 通常是簡體中文且屬社群資料，不可直接當作台港正式繁中譯名；月份結果亦要再核對是否日本新番。"
  }
];

const quarterStartMonth: Record<Quarter, 1 | 4 | 7 | 10> = {
  winter: 1,
  spring: 4,
  summer: 7,
  fall: 10
};

export const seasonSnapshotVerifiedAt = {
  "2026-fall": "2026-10-19",
  "2026-summer": "2026-08-02",
  "2026-spring": "2026-08-02",
  "2026-winter": "2026-07-28",
  "2025-fall": "2026-10-16",
  "2025-summer": "2026-08-10",
  "2025-spring": "2026-08-30",
  "2025-winter": "2026-08-30",
  "2024-fall": "2026-08-30",
  "2024-summer": "2026-08-30",
  "2024-spring": "2026-08-30",
  "2024-winter": "2026-08-30",
  "2023-fall": "2026-09-01",
  "2023-summer": "2026-09-01",
  "2023-spring": "2026-09-01",
  "2023-winter": "2026-09-01",
  "2022-fall": "2026-09-01",
  "2022-summer": "2026-09-01",
  "2022-spring": "2026-09-01",
  "2022-winter": "2026-09-01",
  "2021-fall": "2026-09-02",
  "2021-summer": "2026-09-02",
  "2021-spring": "2026-09-02",
  "2021-winter": "2026-09-02",
  "2020-fall": "2026-09-02",
  "2020-summer": "2026-09-02",
  "2020-spring": "2026-09-02",
  "2020-winter": "2026-09-02",
  "2019-fall": "2026-09-02",
  "2019-summer": "2026-09-07",
  "2019-spring": "2026-11-19",
  "2019-winter": "2026-11-19",
  "2018-fall": "2026-11-19",
  "2018-summer": "2026-11-20",
  "2018-winter": "2026-11-20",
  "2018-spring": "2026-11-16",
  "2017-fall": "2026-12-03",
  "2017-summer": "2026-12-04",
  "2017-spring": "2026-12-04",
  "2017-winter": "2026-12-05",
  "2016-fall": "2026-12-05",
  "2016-summer": "2026-12-05",
  "2016-spring": "2026-12-12",
  "2016-winter": "2026-12-12",
  "2015-fall": "2026-12-12",
  "2015-summer": "2026-12-12",
  "2015-spring": "2026-12-12",
  "2015-winter": "2026-12-12",
  "2014-fall": "2026-12-12",
  "2014-summer": "2026-12-20",
  "2014-spring": "2026-12-20",
  "2014-winter": "2026-12-20",
  "2013-fall": "2026-12-21",
  "2013-summer": "2026-12-22",
  "2013-spring": "2026-12-22",
  "2013-winter": "2026-12-22",
  "2012-fall": "2026-12-26",
  "2012-summer": "2026-12-26",
  "2012-spring": "2026-12-26",
  "2012-winter": "2026-12-26",
  "2011-fall": "2026-12-27",
  "2011-summer": "2026-12-27",
  "2011-spring": "2026-12-27",
  "2011-winter": "2026-12-27",
  "2010-fall": "2026-12-27",
  "2010-summer": "2026-12-28",
  "2010-spring": "2026-12-28",
  "2010-winter": "2026-12-29",
  "2009-fall": "2026-12-29",
  "2009-summer": "2026-12-30",
  "2009-spring": "2026-12-30",
  "2009-winter": "2026-12-30",
  "2008-fall": "2026-12-31",
  "2008-summer": "2027-01-01"
} as const;

function annictQuarterName(quarter: Quarter): Quarter | "autumn" {
  return quarter === "fall" ? "autumn" : quarter;
}

export function getSeasonSnapshotVerifiedAt(year: number, quarter: Quarter): string {
  const verifiedAt = seasonSnapshotVerifiedAt[`${year}-${quarter}` as keyof typeof seasonSnapshotVerifiedAt];
  if (!verifiedAt) throw new Error(`No reviewed catalogue snapshot for ${year}-${quarter}`);
  return verifiedAt;
}

export function buildAnnictSeasonUrl(year: number, quarter: Quarter): string {
  return `https://annict.com/works/${year}-${annictQuarterName(quarter)}?display=list_detailed`;
}

export function buildAnnictApiQueryUrl(year: number, quarter: Quarter): string {
  const url = new URL("https://api.annict.com/v1/works");
  url.searchParams.set("filter_season", `${year}-${annictQuarterName(quarter)}`);
  url.searchParams.set("per_page", "50");
  url.searchParams.set("sort_season", "asc");
  return url.toString();
}

export function buildBangumiCatalogUrl(year: number): string {
  return `https://bgm.tv/anime/browser/%E6%97%A5%E6%9C%AC/airtime/${year}`;
}

export function buildBangumiApiQueryUrl(year: number, quarter: Quarter): string {
  const url = new URL("https://api.bgm.tv/v0/subjects");
  url.searchParams.set("type", "2");
  url.searchParams.set("year", String(year));
  url.searchParams.set("month", String(quarterStartMonth[quarter]));
  url.searchParams.set("sort", "date");
  url.searchParams.set("limit", "100");
  url.searchParams.set("offset", "0");
  return url.toString();
}

export function buildSeasonCatalogReferences(year: number, quarter: Quarter): PublicCatalogReference[] {
  const verifiedAt = getSeasonSnapshotVerifiedAt(year, quarter);
  return catalogSourceDefinitions.map((source): PublicCatalogReference => {
    if (source.id === "annict") {
      return {
        id: source.id,
        name: source.name,
        locale: source.locale,
        languageLabel: source.languageLabel,
        language: source.language,
        role: source.role,
        sourceRole: source.sourceRole,
        reviewState: "reviewed",
        verifiedAt,
        catalogUrl: buildAnnictSeasonUrl(year, quarter),
        documentationUrl: source.documentationUrl,
        apiQueryUrl: buildAnnictApiQueryUrl(year, quarter),
        accessNote: "季度頁可直接瀏覽；API 使用 OAuth 2.0 token，token 不得寫入 repository。",
        limitations: source.limitations
      };
    }

    return {
      id: source.id,
      name: source.name,
      locale: source.locale,
      languageLabel: source.languageLabel,
      language: source.language,
      role: source.role,
      sourceRole: source.sourceRole,
      reviewState: "reviewed",
      verifiedAt,
      catalogUrl: buildBangumiCatalogUrl(year),
      documentationUrl: source.documentationUrl,
      apiQueryUrl: buildBangumiApiQueryUrl(year, quarter),
      accessNote: "browse endpoint 可公開讀取；程式化存取要使用具名 User-Agent，並按 total／offset 完成分頁。",
      limitations: source.limitations
    };
  });
}
