# Anisonary 收集工作交接 / Collection Runner

本文件是可公開的操作入口。資料規則集中在 [`AGENTS.md`](../AGENTS.md)，收集流程與驗證矩陣在 [`SONG_COLLECTION_WORKFLOW.md`](./SONG_COLLECTION_WORKFLOW.md)，唯一接續位置在 [`CATALOG_COLLECTION_STATUS.md`](./CATALOG_COLLECTION_STATUS.md)。不保存對話、私人偏好、憑證、原始取回資料或營運 logs。

## 工作階段

1. 核對工作樹、分支、HEAD、未提交變更、checkpoint 首段與末批。分清本機驗收、已合併待驗及正式基線。草稿須先確認可讀、基底與差異相符，缺失時從已保存的公開資料和來源重建。保留既有修改。
2. 沿用已登記的目標、固定年份、用途範圍、資料截止日及完成條件；對照既有名冊，逐項更正已核實的範圍錯誤。以權利方、製作委員會或原播電視台的資料確認日本製作或日本參與聯合製作，並核對日本電視播出的季度與歌曲用途。海外配音、授權或日本播映本身不足以認定製作地。
3. 按 workflow 的「逐季對帳與補漏」從新季度往舊季度選取下一批，並併查共用來源的舊缺口。每批預設 20–30 筆用途或約 10 部動畫；先確認曲名、演唱及動畫用途，再補創作名單、已證實音源、官方影片、收錄發行品與正版外連。
4. 新格式只需以 3–5 首真實歌曲完成相容格式、parser、公開 JSON 及頁面展示；已接通的能力直接沿用。歌曲、動畫用途、音源、發行品及平台項目分開，保持公開 ID 與 URL 穩定。
5. 重用有效證據及原核對日期，只查真正缺口與到期項目。兩輪定向查找仍無明確證據時，記錄缺口和續查條件，繼續其他歌曲。
6. 對例外話、同曲異版、製作地與撤回項目獨立複核。按變更矩陣收尾檢查一次，核對每筆變更的 JSON、頁面錨點、搜尋及相關季度，更新同一 checkpoint 的公開 ID、實際差異、驗證結果及下一批位置。
7. 已驗證階段以範圍明確的本機 commit 及可還原備份保存；相對正式基線累積至少100個不重複用途的實質歌曲資料更新，再集中推送及發布。純日期、形式說明或待辦文字不計門檻；沿用既有 draft PR，以新固定 head 驗收發布集合。提交前排除密鑰、私人資訊、logs、原始資料及本機測試產物；必要的通用測試邏輯可以公開。

## 來源並行查核

依各工具的可用容量與待核工作彈性分派。GPT 子代理與 Vibe 可同時分查原播逐話、唱片創作名單及正版平台曲目，亦可處理不同作品的編修、驗證及交收。分派或轉交前核對任務清單，按公開 ID 共用已核來源，避免重複取得。

所有分工及預備資料在匯入前套用[平台入口規則](./SONG_COLLECTION_WORKFLOW.md)。先查創作者、藝人、動畫官方或唱片公司的原始資料，不限地區。每首歌每個平台只選一個對應版本的入口及來源，官方有明確依據的曲頁優先，同條件先選日本，再選港台或其他授權地區。已有合適入口就不再補其他區，勿將區域鏡像列為研究待辦。保留原始核對資料與獨立版本證據。

各負責者先比對當前公開資料與既有 override，保留已核名義、用途標籤及歷史關係。可直接修改分配的內容及測試，同一檔案的平行修改以獨立副本交收。交付需附精確來源、核對日期、欄位支持範圍、可重現差異、驗證結果及缺口觸發條件。整合前比對最新基線，核對共用歌曲與跨季關係，協調 checkpoint、建置、備份、提交及既有發布流程。動態網頁須確認正常渲染的正文，只有網頁框架、搜尋摘要或訪問失敗時仍待查。

## 執行狀態

只有明確開始或繼續要求才啟動收集。暫停或停止時不再啟動新收集、修改或檢查，只作最小安全收尾及保存位置；未驗證修改清楚標示。恢復需要明確指令，不自動安排背景或排程工作。

批次完成、範圍完成與整體目標完成分開。較大目標按已登記條件判定；仍有必需缺口時保留未完成狀態。本機驗證、GitHub CI、預覽及 production 證據各自記錄，建置通過不等於已部署。

## English handoff

Resume the Japanese TV catalogue from the last verified checkpoint. Check the pending release and draft separately. Reconcile seasonal rosters, episode exceptions and exact tracks. Select one original link per song and platform, prioritizing exact destinations supported by creators, artists, the anime or the label regardless of country. Prefer Japan for equivalent options, then other licensed regions. Do not assign regional duplicates. Preserve the fixed scope, evidence cutoff, stable identities and existing work. Verify song identity and anime use before enriching creators, recordings, releases and official platform appearances. Reuse valid sources, retain actual review dates and save unresolved gaps after two targeted search rounds. Run the applicable checks once and record the public changes and next position. Commit reviewed batches locally with recoverable backups. Push and publish an aggregate only after at least 100 distinct anime-song uses have verified substantive updates against the last verified production baseline; date-only, form-note and follow-up-text changes do not count. Reuse the existing draft PR and verify its new pinned head. Commit and publish only the reviewed, authorised scope; exclude credentials, private information, raw responses, logs and local test artifacts. Pause on request, save progress and resume only with explicit instruction. Keep batch completion and overall completion separate, and verify deployment independently from local builds.

Delegate research, edits and tests according to each tool’s capacity. Track ownership by public ID and field, use separate copies for overlapping edits, and verify changes against the latest baseline before integration.
