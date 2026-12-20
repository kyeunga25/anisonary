# Anisonary Public Static API v1 Contract

本文件定義同源靜態 JSON API v1。它由 repository-reviewed snapshot 在 Astro build-time 產生，公開 response 必須符合 `src/types/public-api.ts`，不得包含 crawler、private source adapter、internal confidence rules 或未公開候選資料。v1.31.0 補充 2019 夏季 TV 作品，延續既有 endpoint、結構化歌曲來源與可選 `coverageNote`，沒有新增 runtime API。未核對繁中來源的作品不生成譯名來源項目；既有來源 ledger 與 API 欄位保持相容。v1.29.0 起，《拳願阿修羅 Part 2》的 Netflix 配信版為 OP1／ED1，2020 電視播出版為 OP2／ED2，官方影片隨歌曲版本對應；作品 URL 不變。

## Build-time integration

正常 production build 直接由 `CuratedProvider` 產生 HTML 與 JSON assets，不需要網絡 API、credential、application Worker 或寬鬆 CORS。JSON 內容與公開 HTML 來自同一份 reviewed snapshot，必須全部視作 public data。

部署後仍用 `ApiProvider` 重新讀取 production assets，完成 fail-closed live 驗收：

```bash
PUBLIC_API_BASE_URL=https://anisonary.k-y.cc/api/v1 npm run api:check
```

這個 gate 會逐一核對 season list、season detail、anime detail、跨 endpoint 公開欄位一致性、Mock Data 禁止條件及未知 identity 的 `404`。它不會把 response payload 或 upstream detail 寫入 repository。

## Required endpoints

| Method | Path | Success | Not found |
|---|---|---|---|
| `GET` | `/seasons.json` | `PublicSeasonSummary[]` | 不適用 |
| `GET` | `/seasons/:seasonId.json` | `PublicSeasonDetail` | `404` |
| `GET` | `/anime/:slug.json` | `PublicAnimeDetail` | `404` |

所有 success response 使用 `Content-Type: application/json`。API assets 使用 revalidation、`X-Robots-Tag: noindex`，並排除於 sitemap 與 Service Worker precache。非 `2xx`／`404` response、無效 JSON 或不符合契約的 payload 會令 production gate 失敗。

## Frontend contract gate

`ApiProvider` 不會直接把未知 JSON cast 成公開型別。每次 build request 都會經過以下 gate：

- API base URL 必須是無 credential、query 或 fragment 的絕對 HTTPS URL；只有 `localhost`／loopback 本機開發可使用 HTTP；
- request 使用 10 秒 timeout、拒絕 redirect，要求 JSON／`+json` content type，並以 streaming byte counter 在 4 MiB 停止讀取；
- season、anime card、theme、credits、video、external link、source 及 catalog reference 全部做深層欄位驗證；
- ID／slug、季度 identity、星期、深夜時間、數字範圍、array 上限、HTTPS URL、YouTube ID 及 ISO 8601 日期均需合法；
- season list 不可重複，detail response identity 必須與 request path 一致，動畫的 OP／ED 數量及影片狀態必須與 theme 內容相符；
- `PublicTheme.type` 接受 `OP`、`ED`、`IN`（劇中歌）及 `TS`（未分 OP／ED 的主題歌）；`IN`／`TS` 不計入 `opCount`／`edCount`，但會出現在歌曲列表、搜尋與動畫頁，並有各自的用途篩選。修正既有用途分類時，公開 `id` 及用途序號可保留原值，消費端不可由 ID 字尾推定分類；以 `type` 為準。
- `PublicTheme.idAliases` 是可選的舊用途 ID 別名；僅在證據確認重複用途合併時使用。別名保存在公開 JSON，動畫頁的舊 `#theme-{id}` 錨點仍連到同一歌曲卡片；不增加歌單、OP／ED 或歌曲計數。每部作品的正規 ID 及所有別名不可互相重複，消費端可據此解析已保存的舊識別。
- poster／banner 只接受已核對的 `https://s4.anilist.co` media origin；Annict／Bangumi catalog reference identity 必須對應各自固定的 catalog、documentation 及 API origin；
- 跨季度索引與 live smoke 共用最多 10,000 個唯一作品、20,000 筆季度引用的上限，先檢查引用數量再按 slug 去重；season/detail request concurrency 固定上限為 8，動畫靜態頁亦共用 gate；搜尋的公開文字索引另有 8 MiB UTF-8 上限，超出即停止 build；
- provider 只重建公開契約欄位，未知欄位不會穿過 data layer，避免 private adapter、內部 confidence 或其他 backend metadata 意外進入頁面資料。
- 每筆 theme 必須是 `reviewed`，並同時有 `first_party` 與 `cross_check` 來源；來源 URL、語言、角色、核對日期、唯一性及 legacy labels 一致性全部 fail closed。
- season detail／catalog reference 及 anime detail／source 同樣必須是 `reviewed`，公開 checked date、language、role，且 parent／nested 日期保持一致。

相同 gate 以 repository 內全部 reviewed fixtures 及失敗案例測試。任何替代資料服務都必須維持相同公開契約，且不應依賴前端保留契約以外的資料。

## Public contract rules

- `coverageNote` 是季度詳情的可選公開範圍說明，上限 500 字元；未提供時省略，既有季度輸出不變；
- 缺少已核對圖片時省略 poster／banner 與圖片歸屬欄位，保留 `posterAlt` 及作品識別來源；
- 歌曲 `sequence` 保留已核對用途的序號，未核對的較早版本可形成缺號，不以重編序號掩蓋缺口；
- `seasonId` 使用 `YYYY-quarter`，例如 `2026-summer`；
- `slug` 必須穩定、唯一、可安全放入 URL；
- `editorialWeekday` 使用 `1` 至 `7`，缺省代表不定期；
- `broadcastTimeJst` 保留 `25:00+` 的編輯播出時間；
- poster／banner 使用核准 AniList media origin；其他 external link 使用無 credential 的絕對 HTTPS URL；
- YouTube 只回傳 video ID，不回傳任意 embed HTML；
- 長篇跨季用途可累積分話來源。`theme.sources[]` 及去重的 `sourceLabels[]` 各限 100 項，`usageLabel` 上限 1,000 字元。單一回應仍限 4 MiB。
- `theme.sources[]` 公開 `label`、HTTPS `url`、`language`、`role` 及 ISO 8601 `verifiedAt`；
- `theme.songId`、`recordings[]`、`releases[]`、`evidence[]` 是可選的歌曲、音源、收錄及欄位來源關係；舊記錄可以省略。發行品日期保留 year／month／day 精度，`tracks[]` 只列與本曲相關的收錄，不是完整曲目表；
- `theme.dataStatus` 是可選的逐用途欄位盤點，依據為 `stored_fields_and_evidence`。`basic`、`details` 及 `pendingFields` 必須與實際欄位／證據一致，parser 拒絕膨脹或矛盾的狀態；不能視為所有版本已完整。`followUp[]` 可保存公開缺口、續查條件及獨立 `checkedAt`，不改動來源日期。舊 payload 省略整個欄位仍可使用；完整狀態定義見歌曲 workflow；
- `theme.usageLabel` 可選，用於 TV 放送版、特定配信版等動畫用途標籤；音源標籤另由 `versionLabel`／`recordings[]` 保存，不因播放渠道增加歌曲身分；
- `theme.seasonIds[]` 可選，保存有第一方 `anime_use` 用途證據的季度，必須屬於該作品的已收錄季度。歌單按此關聯篩選並選擇季度標籤；動畫頁仍保留全部歌曲。明列空陣列 `[]` 表示用途季度待核對，必須同時提供 `dataStatus` 的 `use_quarters` 待補狀態及對應 `followUp` 條件；全站歌單／搜尋與動畫頁仍保留該曲，年份／季度篩選排除，時間排序置於已確認用途之後。舊記錄省略時沿用作品季度，不能由音源或商品發行日期推定用途季度；
- `recordingId`／`releaseId` 必須引用同歌已定義的實體；引用音源與發行品時須與曲目關係一致。數位版與 CD 是否同一音源未知時省略 `recordingId`；每個音源及發行品均須有第一方欄位證據；
- 影片形式另支援 `music_video`、`art_track`、`lyric_video`、`live`、`pv`，不能推定音源的 full／TV 分類；`embedAvailability: unknown` 僅與 `embeddable: false` 配合提供外連。`links[]` 可選日期及地區可用性，`unknown` 不等於已驗證可播放；
- `group_member` 及 `groupName` 保存團隊成員身分，不等於個別演唱 credits。來源日期獨立保存，`evidence[].sourceUrls` 必須指向既有來源，欄位日期不得晚於相應來源核對日期；
- `sourceLabels`／`lastVerifiedAt` 是 API v1 相容欄位，新 consumer 使用 `sources[]`；
- anime card 不回傳資料完整度或 confidence score；缺資料使用明確欄位／空狀態；
- 缺少的靜態 identity 回傳 `404`，任何其他非 `2xx` response 都令 live gate 失敗；
- response 不得包含 secret、私人備註、confidence score 或未審核 candidate。

TypeScript interface 是欄位層面的 source of truth；endpoint 改動前要以相同 fixtures 驗證三種 response。

## Release acceptance

- 三個 endpoint 以 production-like fixture 通過；
- success response 通過 nested contract、content-type、timeout、response-size、origin binding 及 URL safety 測試；
- 二十八個季度、1,917 個唯一 card slug 及 4,229 筆歌曲來源 ledger 均可解析；
- 任一季節／動畫 payload failure 會令 fail-closed build 失敗；
- unknown season／slug 回傳 `404`；
- production build 無 Mock Data notice；
- response cache policy 已定義，API 不在 sitemap 或 offline precache；
- custom domain、TLS、JSON content type 與 Cloudflare Workers Builds production assets 均完成 smoke test；
- Wrangler dry-run 保持 0 application bindings。


動畫 authoring 的 `metadataSources` 可保存個別新查閱來源，按 canonical HTTPS URL 補入或更新動畫 `sources`；未列出的既有來源維持 `metadataVerifiedAt` 基準日期。公開 `verifiedAt` 仍等於動畫來源最新日期，API 格式與 parser 不變；這讓續播更正不改動未重查的圖像及識別日期。


`themeAvailability: pending_verification`表示動畫身分及播出資料已收錄、歌曲身分／用途仍待足夠證據，與未公告及已確認不設OP／ED分開。此狀態只能搭配空的themes與0筆OP／ED，不建立候選歌曲。

動畫seed可以使用既有AniList識別，或以負數`catalogKey`作本機獨立索引並明列`identifierSource`及可選`bangumiUrl`。獨立索引不輸出為provider ID、不生成AniList網址；公開ID與slug另行保持穩定。現有seed毋須遷移，舊JSON保持原格式。
