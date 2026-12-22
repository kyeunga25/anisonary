# Anisonary｜動畫歌典

[查歌曲](https://anisonary.k-y.cc/songs/) · [按季度找動畫](https://anisonary.k-y.cc/catalog/) · [搜尋](https://anisonary.k-y.cc/search/) · [資料統計](docs/CATALOG_STATS.md) · [正式發布紀錄](https://github.com/kyeunga25/anisonary/releases)

Anisonary 整理日本電視動畫的片頭、片尾、插曲與其他主題歌。從歌曲列進入作品頁，可查看各話用曲、演唱與創作名單、錄音版本、唱片曲序、正版平台連結和資料來源。未核實的欄位留空。

Find Japanese TV anime songs by season, title, artist or creator. Each anime page brings together episode credits, recordings, releases and links to licensed services.

## 維護資料｜Catalogue

- 從[收集進度](docs/CATALOG_COLLECTION_STATUS.md)核對目前季度、待補欄位和最近一次正式驗收。批次統計與季度完整度分開記錄。
- 按[收集流程](docs/SONG_COLLECTION_WORKFLOW.md)核對日本製作、電視播出和逐話用途。保留共用歌曲 ID，分清不同錄音、發行品及平台曲目。參閱[資料來源](docs/DATA_SOURCES.md)、[欄位證據](docs/DATA_PROVENANCE.md)與[來源使用規則](docs/SOURCE_TERMS.md)。
- 公開儲存庫只保存已審閱的資料與網站程式。憑證、資料庫匯出、原始回應、未審候選及私人採集工具留在公開範圍以外。

## 本機開發｜Local development

使用 Node.js 22 和 npm。預設使用儲存庫內的資料，無須設定 API 或資料庫。

```bash
npm ci
npm run dev
```

首次執行瀏覽器測試前安裝 Chromium（`npx playwright install chromium`）。按工作範圍選用下列命令。

| 命令 | 用途 |
| --- | --- |
| `npm run verify:batch` | 執行單元測試、建置、公開邊界及差異檢查，更新目錄統計 |
| `npm run verify:full` | 執行與 CI 相同的完整驗證，包括依賴稽核、統計比對、Workers 試部署及 E2E |
| `npm run preview` | 在本機查看已建置的網站 |
| `npm run catalog:stats` | 讀取已驗證的建置結果，查看目錄數量與容量 |
| `npm run test:e2e:built` | 對已驗證且仍與來源相符的建置結果執行瀏覽器測試 |

測試範圍與建置重用條件見[驗證矩陣](docs/SONG_COLLECTION_WORKFLOW.md)。正式站的[公開 API 驗收](docs/API_PRODUCTION_CHECK.md)另行執行。

## 網站與公開 API｜Website and static API

Astro 和 TypeScript 把已審閱的資料輸出為靜態 HTML 與 JSON。跨季作品共用詳情頁與歌曲錨點。季度海報牆支援鍵盤與停用 JavaScript 的瀏覽器，缺圖時顯示作品名稱。

搜尋在瀏覽器內進行。使用者同意後才連線至 YouTube。Service Worker 只預載斷線提示和必要共用資產。建置時產生內容安全政策、canonical 網址和 sitemap。

| GET | 內容 |
| --- | --- |
| `/api/v1/seasons.json` | 已發布季度摘要 |
| `/api/v1/seasons/<seasonId>.json` | 季度內的動畫 |
| `/api/v1/anime/<slug>.json` | 作品、歌曲用途、音源、發行與來源 |

未知季度及作品回傳 404。API 設為 `noindex`。預設由 `CuratedProvider` 產生資料，設定 `PUBLIC_API_BASE_URL` 後由 `ApiProvider` 驗證外部唯讀資料。詳見[公開契約](docs/API_HANDOFF.md)、[架構](docs/ARCHITECTURE.md)及[環境變數範例](.env.example)。

## Local backup／本機備份

```bash
npm run backup
npm run backup:check -- <backup-file>
npm run backup:restore -- <backup-file> <new-directory>
```

備份位於 Git 忽略的 `.private/backups/`，含原始碼、已審閱的目錄資料、未忽略的新檔案與逐檔 SHA-256。Git 歷史、環境憑證和可重建的 `dist` 不在備份內。還原時使用新目錄，再執行 `npm ci`、`git init` 及 `npm run verify:batch`。

## 發布與自行部署｜Deployment

`main` 是正式主線。Cloudflare Workers Static Assets 發布 `npm run build` 產生的 `dist`。驗收時分別核對 CI、預覽、正式部署版本與公開網站，詳見[發布流程](docs/DEPLOYMENT_CLOUDFLARE.md)。

**自行部署前先更換 Worker 名稱、網域及網站網址。** 儲存庫的 `wrangler.jsonc` 指向本專案。請先閱讀[自部署指南](docs/SELF_HOSTING.md)與[授權範圍](LICENSING.md)，移除或替換未取得使用權的資料與媒體。

## 授權範圍｜Licensing scope

由 `kyeunga25` 擁有或有權授權的應用程式原始碼、元件、樣式、通用 provider／
schema、建置／驗證腳本、測試邏輯及通用技術文件，依
[`Apache-2.0`](LICENSE) 提供。

Curated catalogue records、來源 ledger、目錄選取／編排、審閱註記及其在測試、
文件、建置產物、static API 或頁面中的複本，**沒有**由 Apache-2.0 或開放資料
授權覆蓋。動畫、歌曲、錄音、海報／圖片、影片、credits、商標、外部內容及
Anisonary 品牌亦不在授權內。

Repository-owned application code, components, styles, generic provider and
schema code, build and validation scripts, test logic, and generic technical
documentation are licensed under Apache-2.0. Curated catalogue records,
source ledgers, editorial selection and arrangement, embedded copies,
third-party anime or music material, and Anisonary branding are excluded.

完整路徑與重用規則見 [`LICENSING.md`](LICENSING.md)、
[`COPYRIGHT.md`](COPYRIGHT.md)、[`NOTICE`](NOTICE) 及
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

[工作交接](docs/CONTINUOUS_DEVELOPMENT_PROMPT.md) · [安全政策](SECURITY.md) · [內容安全政策](docs/QA_CONTENT_SECURITY_POLICY.md) · [技術與參考資料](docs/TECHNOLOGY_REFERENCES.md) · [版本歷史](CHANGELOG.md)
