import { expect, test, type Page } from "@playwright/test";
import { ApiProvider } from "../../src/data/api-provider";
import { smokePublicApi } from "../../src/data/api-smoke";
import { curatedAnimeDetails, curatedSeasonDetails, curatedSeasons } from "../../src/data/curated-data";

const port = Number(process.env.ANISONARY_E2E_PORT ?? "4321");
const origin = `http://127.0.0.1:${port}`;
const errorOrigin = `http://127.0.0.1:${process.env.ANISONARY_E2E_ERROR_PORT ?? port + 1}`;
const appErrors = new WeakMap<Page, string[]>();

// Public media is intercepted: these flows verify our UI, not third-party availability.
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  appErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to (?:execute|apply|load)/i.test(message.text())) errors.push(message.text());
  });
  await page.route("https://s4.anilist.co/**", (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1152"><rect width="768" height="1152" fill="#d8dce6"/></svg>'
  }));
});

test.afterEach(async ({ page }) => {
  expect(appErrors.get(page)).toEqual([]);
  if (page.url() !== "about:blank") {
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("vite-error-overlay, astro-error-overlay")).toHaveCount(0);
  }
});

test("cross-season search links to an exact work title outside the current page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search/");
  const input = page.getByRole("searchbox");
  const shortcuts = page.locator("[data-search-exact-titles]");
  const rows = page.locator("#catalog-search-results [data-catalog-result]");
  const cPath = "/anime/c-the-money-of-soul-and-possibility-control/";

  await input.fill("Ｃ");
  const exactC = shortcuts.getByRole("link", { name: "C", exact: true });
  await expect(exactC).toHaveAttribute("href", cPath);
  await expect(rows.locator(`a[href^="${cPath}"]`)).toHaveCount(0);
  await expect(rows).toHaveCount(24);
  await expect(page.locator("[data-search-page]")).toContainText("第 1／");

  await page.locator(".playlist-filters summary").click();
  await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("2011");
  await expect(exactC).toBeVisible();
  await expect(rows.first().locator(".song-row__season")).toContainText("2011");
  await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("2012");
  await expect(rows.first().locator(".song-row__season")).toContainText("2012");
  await expect(shortcuts).toBeHidden();

  await page.getByRole("button", { name: "重設" }).click();
  await input.fill("K");
  await expect(shortcuts.getByRole("link", { name: "K", exact: true })).toHaveAttribute("href", "/anime/k/");
  await page.getByRole("combobox", { name: "搜尋範圍", exact: true }).selectOption("songs");
  await expect(shortcuts).toBeHidden();
  await page.getByRole("combobox", { name: "搜尋範圍", exact: true }).selectOption("anime");
  await input.fill("[C] THE MONEY OF SOUL AND POSSIBILITY CONTROL");
  await expect(rows.locator(`a[href^="${cPath}"]`).first()).toBeVisible();
  await expect(shortcuts).toBeHidden();

  await input.fill("不可能找到的動畫名稱");
  await expect(page.locator("[data-catalog-search-empty]")).toBeVisible();
  await expect(shortcuts).toBeHidden();
  await input.press("Escape");
  await expect(shortcuts).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the built static API serves the whole catalogue with consistent details and real 404s", async ({ request }) => {
  test.setTimeout(60_000);
  await expect(smokePublicApi(new ApiProvider(`${origin}/api/v1`))).resolves.toEqual({
    seasonCount: curatedSeasons.length,
    animeCount: curatedAnimeDetails.length
  });
  const response = await request.get("/api/v1/seasons.json");
  expect(response.headers()["content-type"]).toContain("application/json");
  const animeById = new Map(curatedAnimeDetails.map((anime) => [anime.id, anime]));
  for (const season of curatedSeasonDetails) {
    const expected = season.anime.filter((card) => !animeById.get(card.id)!.themes.some((theme) =>
      theme.seasonIds === undefined || theme.seasonIds.includes(season.id)
    )).map((anime) => `/anime/${anime.slug}/`).sort();
    const html = await (await request.get(`/seasons/${season.id}/`)).text();
    const other = html.match(/<section\b[^>]*aria-labelledby="other-anime-title"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? "";
    const links = [...other.matchAll(/href="(\/anime\/[^\"]+\/)"/g)].map((match) => match[1]).sort();
    expect(links, `${season.id}: works remain reachable when only other quarters have confirmed song uses`).toEqual(expected);
  }
});

test("playlist browsing opens all anime songs and preserves sources, media consent and external links", async ({ page, context }, testInfo) => {
  const youtubeRequests: string[] = [];
  page.on("request", (request) => {
    if (/youtube|ytimg/.test(new URL(request.url()).hostname)) youtubeRequests.push(request.url());
  });
  await context.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({
    contentType: "text/html", body: "<!doctype html><title>Official player fixture</title>"
  }));
  await context.route("https://nex-tone.link/**", (route) => route.fulfill({
    contentType: "text/html", body: "<!doctype html><title>Official music landing page</title>"
  }));

  await page.setViewportSize({ width: 1536, height: 1024 });
  const response = await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveTitle("Anisonary｜動畫歌典");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const policy = response?.headers()["content-security-policy"] ?? "";
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("frame-src https://www.youtube-nocookie.com");
  expect(policy).not.toMatch(/unsafe-inline|unsafe-eval/);
  await page.screenshot({ path: testInfo.outputPath("home-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("home-mobile.png") });
  await page.setViewportSize({ width: 1536, height: 1024 });
  const homeTabs = page.getByRole("navigation", { name: "首頁季度歌單" });
  await homeTabs.getByRole("link", { name: "2026 春季" }).click();
  await expect(page.locator(".song-row__season").first()).toHaveText("2026 春季");
  await homeTabs.getByRole("link", { name: "2026 夏季" }).click();
  await page.getByRole("link", { name: "查看季度", exact: true }).click();
  await expect(page.getByRole("heading", { name: "2026 夏季動畫" })).toBeVisible();
  const initialCount = Number(await page.locator("[data-catalog-theme-count]").textContent());
  const videoFilter = page.getByRole("checkbox", { name: "有正版影片" });
  await videoFilter.check();
  await expect.poll(async () => Number(await page.locator("[data-catalog-theme-count]").textContent())).toBeLessThan(initialCount);
  await page.getByRole("button", { name: "重設" }).click();
  await expect(videoFilter).not.toBeChecked();
  await expect(page.locator("[data-catalog-theme-count]")).toHaveText(String(initialCount));
  const reviewedWeekday = curatedAnimeDetails.find((anime) => anime.slug === "youjo-senki-2")!.editorialWeekday;
  await page.getByLabel("播出星期").selectOption(String(reviewedWeekday));
  await page.getByRole("searchbox").fill("幼女");
  await expect(page.locator("[data-theme-result]")).toHaveCount(3);
  const opening = page.locator('a[href="/anime/youjo-senki-2/#theme-youjo-senki-2-op-1"]');
  const finale = page.locator('a[href="/anime/youjo-senki-2/#theme-youjo-senki-2-ed-2"]');
  await expect(opening).toContainText("Why? RED induction");
  await expect(finale).toContainText("Why? RED induction");
  await page.route("https://s4.anilist.co/**", (route) => route.abort());
  await opening.click();
  await expect(page).toHaveURL(/\/anime\/youjo-senki-2\/#theme-youjo-senki-2-op-1$/);
  await expect(page.locator("#theme-youjo-senki-2-op-1")).toBeInViewport();
  const platform = page.locator('#theme-youjo-senki-2-op-1 a[href^="https://music.apple.com/"]');
  await expect(platform).toHaveCount(1);
  await expect(platform).toHaveAttribute("href", /^https:\/\/music\.apple\.com\/jp\//);
  await expect(platform).not.toContainText(/日本|香港|台灣|\b(JP|HK|TW)\b/);
  await expect(page.getByRole("heading", { name: /全部主題曲/ })).toBeVisible();
  await expect(page.locator(".theme-card__details")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "歌曲核對來源" }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "歌曲資料狀態" }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "歌曲資料狀態" }).first()).toContainText("已有資料也不代表全部版本");
  await expect(page.locator(".theme-card__credits").first()).toContainText("作詞");
  await expect(page.getByRole("link", { name: /回報資料問題/ })).toHaveAttribute("href", /catalog-correction\.yml/);
  await expect(page.locator('[data-poster]').first()).toHaveAttribute("data-poster-state", "unavailable");
  await expect(page.getByRole("img", { name: /圖片暫時無法載入/ })).toBeVisible();
  await expect(page.locator(".theme-card")).toHaveCount(3);
  await expect(page.locator("#theme-youjo-senki-2-ed-2")).toContainText("第12話片尾曲");
  await expect(page.getByRole("heading", { name: "Weiter! Weiter!", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("anime-detail-desktop.png") });
  const jsonLd = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? "{}");
  expect(jsonLd["@type"]).toBe("TVSeries");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://anisonary.k-y.cc/anime/youjo-senki-2/");

  const players = page.locator("[data-youtube-player]");
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(youtubeRequests).toEqual([]);
  await players.first().getByRole("button", { name: /載入 YouTube 影片/ }).click();
  await expect(players.first().locator("iframe")).toHaveAttribute("src", /youtube-nocookie\.com\/embed\//);
  await expect(players.first().locator("[data-youtube-frame]")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("iframe")).toHaveCount(1);
  expect(youtubeRequests.some((url) => url.includes("youtube-nocookie.com"))).toBe(true);
  expect(youtubeRequests.some((url) => url.includes("ytimg"))).toBe(false);

  const link = page.locator("#theme-youjo-senki-2-op-1").getByRole("list", { name: "音樂平台與購買連結" }).locator('a[href="https://nex-tone.link/GPsD8PYbf"]');
  await expect(link).toHaveAttribute("rel", /noopener.*noreferrer/);
  const popupPromise = page.waitForEvent("popup");
  await link.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL("https://nex-tone.link/GPsD8PYbf");
  await popup.close();

  const multiPlayerAnime = curatedAnimeDetails.find((anime) =>
    anime.themes.flatMap((theme) => theme.videos).filter((video) => video.embeddable).length > 1
  );
  if (!multiPlayerAnime) throw new Error("A reviewed multi-player example is required for the consent flow");
  await page.goto(`/anime/${multiPlayerAnime.slug}/`, { waitUntil: "domcontentloaded" });
  await expect(players.nth(1).getByRole("button", { name: /載入 YouTube 影片/ })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await players.first().getByRole("button", { name: /載入 YouTube 影片/ }).click();
  await expect(page.locator("iframe")).toHaveCount(1);
  await expect(players.nth(1).locator("iframe")).toHaveCount(0);

  const aliasAnime = curatedAnimeDetails.find((anime) => anime.themes.some((theme) => theme.idAliases?.length));
  if (!aliasAnime) throw new Error("A reviewed duplicate-use correction is required for the legacy anchor flow");
  const canonicalTheme = aliasAnime.themes.find((theme) => theme.idAliases?.length)!;
  const oldId = canonicalTheme.idAliases![0]!;
  await page.goto(`/anime/${aliasAnime.slug}/#theme-${oldId}`);
  await expect(page.locator(`#theme-${oldId}`).locator("..")).toHaveAttribute("id", `theme-${canonicalTheme.id}`);
  await expect(page.locator(`#theme-${canonicalTheme.id}`)).toBeInViewport();
  await expect(page.locator(".theme-card")).toHaveCount(aliasAnime.themes.length);

  const alternateIdentity = curatedAnimeDetails.find((anime) => anime.bangumiUrl && !anime.anilistUrl);
  if (!alternateIdentity) throw new Error("A reviewed independent provider identity is required");
  await page.goto(`/anime/${alternateIdentity.slug}/`);
  const references = page.getByRole("navigation", { name: "作品外部參考" });
  await expect(references.getByRole("link", { name: /^Bangumi\s*（/ })).toHaveAttribute("href", alternateIdentity.bangumiUrl!);
  await expect(references.getByRole("link", { name: /^AniList\s*（/ })).toHaveCount(0);
  const pendingAnime = curatedAnimeDetails.find((anime) => anime.themeAvailability === "pending_verification");
  if (!pendingAnime) throw new Error("A reviewed work with pending song verification is required");
  await page.goto(`/anime/${pendingAnime.slug}/`);
  await expect(page.getByRole("heading", { name: "歌曲用途待核對", exact: true })).toBeVisible();
  await expect(page.locator(".theme-card")).toHaveCount(0);
});

const tanyaSearchResultUrls = [
  "/anime/youjo-senki-2/#theme-youjo-senki-2-op-1",
  "/anime/youjo-senki-2/#theme-youjo-senki-2-ed-2",
  "/anime/youjo-senki/#theme-youjo-senki-op-1",
  "/anime/youjo-senki/#theme-youjo-senki-ed-3"
];

test("song library and local search combine quarters, sorting, multilingual input and pagination", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) externalRequests.push(request.url());
  });
  await page.goto("/songs/");
  await expect(page.getByRole("heading", { name: "歌曲列表", exact: true })).toBeVisible();
  const results = page.locator("[data-catalog-result]");
  await expect(results).toHaveCount(24);
  const firstTitle = await results.first().locator(".song-row__song").textContent();
  await page.getByRole("button", { name: "下一頁" }).click();
  await expect(page.locator("[data-search-page]")).toContainText("第 2／");
  await expect(page.locator("#catalog-search-results")).toBeFocused();
  expect(await results.first().locator(".song-row__song").textContent()).not.toBe(firstTitle);
  await page.locator(".playlist-filters summary").click();
  await page.getByRole("combobox", { name: "排序", exact: true }).selectOption("oldest");
  const oldestSeason = curatedSeasons.at(-1)!;
  await expect(results.first().locator(".song-row__season")).toHaveText(`${oldestSeason.year} ${oldestSeason.titleZhHant.replace("動畫", "")}`);
  await page.getByRole("combobox", { name: "排序", exact: true }).selectOption("newest");
  await expect(results.first().locator(".song-row__season")).toHaveText(`${curatedSeasons[0]!.year} ${curatedSeasons[0]!.titleZhHant.replace("動畫", "")}`);
  await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("2026");
  await page.getByRole("combobox", { name: "季度", exact: true }).selectOption("summer");
  await page.getByRole("searchbox").fill("ゼロから");
  const reZero = curatedAnimeDetails.find((anime) => anime.slug === "re-zero-season-4")!;
  const reZeroSongCount = (seasonId: string) => reZero.themes.filter((theme) =>
    theme.seasonIds?.includes(seasonId) ?? true
  ).length;
  await expect(results).toHaveCount(reZeroSongCount("2026-summer"));
  await expect(results.filter({ hasText: "Stay Alive ～Regain～" })).toHaveCount(0);
  await expect(results.first().locator(".song-row__season")).toHaveText("2026 夏季");
  await page.getByRole("combobox", { name: "季度", exact: true }).selectOption("spring");
  await expect(results.first().locator(".song-row__season")).toHaveText("2026 春季");
  await expect(results).toHaveCount(reZeroSongCount("2026-spring"));
  await expect(results.filter({ hasText: "Stay Alive ～Regain～" })).toBeVisible();
  await page.getByRole("button", { name: "重設" }).click();
  await expect(results).toHaveCount(24);
  await page.locator(".playlist-filters summary").click();
  await page.screenshot({ path: testInfo.outputPath("song-library-mobile.png") });

  await page.goto("/search/");
  await expect(page).toHaveTitle(/跨季度搜尋/);
  const input = page.getByRole("searchbox", { name: "搜尋動畫、歌曲或創作者" });
  await input.fill("幼女 myth");
  await expect(results).toHaveCount(tanyaSearchResultUrls.length);
  expect(await results.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href"))))
    .toEqual(tanyaSearchResultUrls);
  await expect(page.locator("#catalog-search-results")).toContainText("Why? RED induction");
  await input.fill("幼女戰記");
  await expect(page.locator("#catalog-search-results")).toContainText("幼女戦記Ⅱ");
  await input.fill("不存在的搜尋結果");
  await expect(page.locator("[data-catalog-search-empty]")).toBeVisible();
  await input.press("Escape");
  await expect(results).toHaveCount(24);
  await page.locator(".playlist-filters summary").click();
  await page.getByLabel("搜尋範圍").selectOption("creators");
  await input.fill("米津玄師");
  await expect(page.locator("#catalog-search-results")).toContainText("KICK BACK");
  await page.getByLabel("搜尋範圍").selectOption("songs");
  await page.getByRole("radio", { name: "ED", exact: true }).check();
  await input.fill("ＫＩＣＫ BACK");
  await expect(results).toHaveCount(0);
  await page.getByRole("radio", { name: "OP", exact: true }).check();
  await expect(results).toHaveCount(1);
  expect(new URL(page.url()).search).toBe("");
  expect(externalRequests).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("search-mobile.png") });

  await results.locator("a").click();
  expect(new URL(page.url()).hash).toMatch(/^#theme-/);
  const target = page.locator(`[id="${decodeURIComponent(new URL(page.url()).hash.slice(1))}"]`);
  await expect(target.getByRole("heading", { name: "KICK BACK", exact: true })).toBeVisible();
  await expect(target.locator("iframe")).toHaveCount(0);

  // An album title can also match the romanized title of another song.
  await page.goto("/search/");
  await input.fill("PYRAMID");
  for (const slug of ["koori-no-jouheki", "ore-dake-haireru-kakushi-dungeon"]) {
    await expect(results.locator(`a[href="/anime/${slug}/#theme-${slug}-op-1"]`)).toHaveCount(1);
  }

  const hasAlbumExample = (theme: typeof curatedAnimeDetails[number]["themes"][number]) =>
    Boolean(theme.recordings?.length) &&
    theme.releases?.some((release) => release.type === "album" && release.tracks.some((track) => !track.recordingId)) &&
    theme.credits.some((credit) => credit.role === "group_member") &&
    theme.links.some((link) => link.platform === "Apple Music");
  const enrichedAnime = curatedAnimeDetails.find((anime) => anime.themes.some(hasAlbumExample))!;
  const enrichedTheme = enrichedAnime.themes.find(hasAlbumExample)!;
  const album = enrichedTheme.releases!.find((release) =>
    release.type === "album" && release.tracks.some((track) => !track.recordingId)
  )!;
  await input.fill(album.title);
  await expect(results).toHaveCount(1);
  await results.locator("a").click();
  await expect(page).toHaveURL(`${origin}/anime/${enrichedAnime.slug}/#theme-${enrichedTheme.id}`);
  const enrichedCard = page.locator(`[id="theme-${enrichedTheme.id}"]`);
  await expect(enrichedCard.locator(".recording-list > li")).toHaveCount(enrichedTheme.recordings!.length);
  await expect(enrichedCard.locator(".release-list > li")).toHaveCount(enrichedTheme.releases!.length);
  await expect(enrichedCard).toContainText("團隊成員");
  await expect(enrichedCard).toContainText("音源對應待確認");
  await enrichedCard.locator(".field-evidence summary").click();
  await expect(enrichedCard.locator(".field-evidence")).toHaveAttribute("open", "");
  await expect(enrichedCard.locator(".field-evidence")).toContainText(enrichedTheme.evidence![0]!.verifiedAt);
  const platformLink = enrichedCard.locator(".external-links a").filter({ has: page.getByText("Apple Music", { exact: true }) });
  await expect(platformLink).toHaveCount(1);
  const selectedUrl = await platformLink.getAttribute("href");
  const albumLink = enrichedTheme.links.find((link) => link.platform === "Apple Music" && link.url === selectedUrl)!;
  expect(albumLink).toBeDefined();
  const targetId = await platformLink.getAttribute("id");
  expect(targetId).toBeTruthy();
  for (const [kind, id] of [["recording", albumLink.recordingId], ["release", albumLink.releaseId]] as const) {
    if (!id) continue;
    const relation = enrichedCard.locator(`li[id$="-${kind}-${id}"] .relation-links`);
    await expect(relation.getByRole("link", { name: "Apple Music", exact: true })).toHaveAttribute("href", `#${targetId}`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("recording-release-mobile.png") });
  await page.setViewportSize({ width: 1536, height: 1024 });
  await page.screenshot({ path: testInfo.outputPath("recording-release-desktop.png") });

  const videoAnime = curatedAnimeDetails.find((anime) => anime.themes.some((theme) =>
    theme.videos.some((video) => video.embedAvailability === "unknown" &&
      (video.type === "music_video" || video.type === "full_music_video"))
  ))!;
  await page.goto(`/anime/${videoAnime.slug}/`);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator(".youtube-media__fallback-caption")).toHaveCount(videoAnime.themes.flatMap((theme) => theme.videos).filter((video) => !video.embeddable).length);
  await expect(page.locator(".youtube-media__fallback-caption").filter({ hasText: "MV" }).first()).toBeVisible();

  const hasNamedVideos = (theme: typeof enrichedTheme) => theme.links.filter((link) => link.platform === "YouTube" && link.verifiedAt).length > 1;
  const namedAnime = curatedAnimeDetails.find((anime) => anime.themes.some(hasNamedVideos))!;
  const namedTheme = namedAnime.themes.find(hasNamedVideos)!;
  await page.goto(`/anime/${namedAnime.slug}/`);
  const platformLinks = page.locator(`[id="theme-${namedTheme.id}"]`).getByRole("list", { name: "音樂平台與購買連結" });
  const videoLink = platformLinks.locator("a").filter({ has: page.getByText("YouTube", { exact: true }) });
  await expect(videoLink).toHaveCount(1);
  const videoUrl = await videoLink.getAttribute("href");
  const namedLink = namedTheme.links.find((link) => link.platform === "YouTube" && link.url === videoUrl)!;
  await expect(videoLink).toContainText(namedLink.label);
  const raw = await page.request.get(`/api/v1/anime/${namedAnime.slug}.json`);
  const original = (await raw.json()).themes.find((item: { id: string }) => item.id === namedTheme.id);
  expect(original.links).toEqual(namedTheme.links);
  await expect(page.locator("iframe")).toHaveCount(0);

  const longAnime = curatedAnimeDetails.find((anime) => anime.themes.length > 6 && anime.themes.some((theme) => theme.type === "ED"))!;
  await page.goto(`/anime/${longAnime.slug}/`);
  const themeSearch = page.getByRole("search", { name: "這部動畫的歌曲", exact: true });
  const visibleThemes = page.locator(".theme-card:not([hidden])");
  await expect(visibleThemes).toHaveCount(longAnime.themes.length);
  await themeSearch.getByRole("combobox", { name: "歌曲用途", exact: true }).selectOption("ED");
  await expect(visibleThemes).toHaveCount(longAnime.themes.filter((theme) => theme.type === "ED").length);
  await themeSearch.getByRole("searchbox").fill("不存在的歌曲");
  await expect(page.locator("[data-theme-filter-empty]")).toBeVisible();
  await themeSearch.getByRole("button", { name: "重設", exact: true }).click();
  await expect(visibleThemes).toHaveCount(longAnime.themes.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Unassigned use quarters must remain searchable without leaking into a
  // year filter. The same stable anchor opens the song and its follow-up.
  const unassignedAnime = curatedAnimeDetails.find((anime) => anime.themes.some((theme) => theme.seasonIds?.length === 0))!;
  const unassignedTheme = unassignedAnime.themes.find((theme) => theme.seasonIds?.length === 0)!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search/");
  await input.fill(unassignedTheme.titleJa);
  const unassignedRow = page.locator(`.song-row[href$="#theme-${unassignedTheme.id}"]`);
  await expect(unassignedRow.locator(".song-row__season")).toHaveText("用途季度待核對");
  await page.locator(".playlist-filters summary").click();
  await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("2026");
  await expect(unassignedRow).toHaveCount(0);
  await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("");
  await expect(unassignedRow).toBeVisible();
  await unassignedRow.click();
  const unassignedCard = page.locator(`[id="theme-${unassignedTheme.id}"]`);
  await expect(unassignedCard).toContainText("用途季度待核對");
  await expect(unassignedCard.getByRole("region", { name: "歌曲資料狀態" })).toContainText("用途季度");
  await expect(unassignedCard).toContainText(unassignedTheme.dataStatus!.followUp!.find((gap) => gap.fields.includes("use_quarters"))!.resumeWhen);
});

test("year and quarter browsing works with a mobile keyboard, without JavaScript, and through 404 recovery", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/catalog/");
  await expect(page.getByRole("heading", { name: "季度目錄", exact: true })).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "主要導覽" });
  const menu = page.getByRole("button", { name: "選單" });
  await expect(navigation).toBeHidden();
  await menu.focus();
  await menu.press("Enter");
  await expect(navigation.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(navigation.getByRole("link", { name: /歌曲列表/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(navigation).toBeHidden();
  await page.getByRole("link", { name: /2025.*個季度/ }).click();
  await expect(page.getByRole("heading", { name: "2025 動畫目錄" })).toBeVisible();
  await page.getByRole("list", { name: "2025 已收錄季度" }).locator('a[href="/seasons/2025-spring/"]').click();
  await expect(page.getByRole("heading", { name: "2025 春季動畫" })).toBeVisible();
  await page.locator(".playlist-filters summary").click();
  const filter = page.getByRole("checkbox", { name: "有正版影片" });
  const count = Number(await page.locator("[data-catalog-theme-count]").textContent());
  await filter.focus();
  await page.keyboard.press("Space");
  await expect(filter).toBeChecked();
  await expect.poll(async () => Number(await page.locator("[data-catalog-theme-count]").textContent())).toBeLessThan(count);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const nativeContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const nativePage = await nativeContext.newPage();
    await nativePage.route("https://s4.anilist.co/**", (route) => route.abort());
    await nativePage.goto(`${origin}/catalog/`);
    await expect(nativePage.getByRole("navigation", { name: "主要導覽" })).toBeVisible();
    await nativePage.goto(`${origin}/anime/youjo-senki-2/`);
    await expect(nativePage.getByRole("heading", { name: "Weiter! Weiter!", exact: true })).toBeVisible();
    const breadcrumbs = nativePage.getByRole("navigation", { name: "所在位置" });
    await expect(breadcrumbs.locator('ol[itemtype="https://schema.org/BreadcrumbList"]')).toHaveCount(1);
    expect(await breadcrumbs.locator('[itemprop="position"]').evaluateAll((items) => items.map((item) => item.getAttribute("content")))).toEqual(["1", "2", "3", "4"]);
    await expect(breadcrumbs.locator('[itemprop="item"]').last()).toHaveAttribute("href", /\/seasons\/2026-/);
    await expect(nativePage.getByRole("list", { name: "歌曲核對來源" }).first()).toBeVisible();
    await expect(nativePage.locator("iframe")).toHaveCount(0);
    await nativePage.goto(`${origin}/catalog/`);
    await nativePage.getByRole("link", { name: /2019.*個季度/ }).click();
    await nativePage.locator('a[href="/seasons/2019-summer/"]').click();
    await expect(nativePage.getByRole("heading", { name: "2019 夏季動畫" })).toBeVisible();
    const song = nativePage.locator('.song-row[href^="/anime/"]').first();
    const target = await song.getAttribute("href");
    expect(target).toMatch(/#theme-.+$/);
    await song.focus();
    await nativePage.keyboard.press("Enter");
    await expect(nativePage).toHaveURL(new URL(target!, origin).href);
    await expect(nativePage.locator(".theme-card:target")).toBeInViewport();
    await expect(nativePage.getByRole("heading", { level: 1 })).toBeVisible();
  } finally {
    await nativeContext.close();
  }
  const notFound = await page.goto("/not-a-real-route/");
  expect(notFound?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "這一頁還未收錄。" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await page.getByRole("link", { name: "瀏覽季度目錄" }).click();
  await expect(page).toHaveURL(`${origin}/catalog/`);
  await expect(page.getByRole("heading", { name: "季度目錄", exact: true })).toBeVisible();
});

test("online browsing keeps a small offline fallback and removes legacy full-catalogue caches", async ({ page, context }) => {
  await page.goto("/robots.txt");
  await page.evaluate(async () => {
    await (await caches.open("anisonary-public-legacy")).put("/anime/legacy-cache/", new Response("Old catalogue"));
    await (await caches.open("unrelated-cache")).put("/unrelated-resource", new Response("Other application"));
  });
  await page.goto("/search/");
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(`${origin}/`);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const cacheUrls = () => page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith("anisonary-public-"));
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return requests.flat().map((request) => request.url).sort();
  });
  const before = await cacheUrls();
  const names = await page.evaluate(() => caches.keys());
  expect(names).not.toContain("anisonary-public-legacy");
  expect(names).toContain("unrelated-cache");
  expect(before.length).toBeGreaterThan(0);
  expect(before.every((url) => new URL(url).origin === origin && !new URL(url).search)).toBe(true);
  expect(before.every((url) => /^(?:\/offline\/|\/_astro\/[^/]+|\/favicon\.svg|\/manifest\.webmanifest)$/.test(new URL(url).pathname))).toBe(true);
  await page.getByRole("searchbox", { name: "搜尋動畫、歌曲或創作者" }).fill("不應儲存的搜尋字詞");
  await page.goto("/sources/?q=not-for-cache");
  expect(await cacheUrls()).toEqual(before);

  await context.setOffline(true);
  try {
    await page.goto("/search/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "目前沒有網絡連線。" })).toBeVisible();
    await page.goto("/not-cached-while-offline/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "目前沒有網絡連線。" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    expect(await cacheUrls()).toEqual(before);
  } finally {
    await context.setOffline(false);
  }
  await page.goto("/search/");
  await expect(page.getByRole("heading", { name: "跨季度搜尋" })).toBeVisible();
});

test("an unavailable API shows a usable public error without upstream details or invented catalogue data", async ({ page }) => {
  await page.goto(`${errorOrigin}/`);
  await expect(page.getByRole("alert")).toContainText("暫時無法載入資料");
  await expect(page.locator("body")).not.toContainText("127.0.0.1:9");
  await expect(page.locator("body")).not.toContainText("ECONNREFUSED");
  await expect(page.locator("[data-catalog-result]")).toHaveCount(0);
  await page.goto(`${errorOrigin}/search/`);
  await expect(page.getByRole("alert")).toContainText("暫時無法載入資料");
  await expect(page.locator("[data-catalog-result]")).toHaveCount(0);
  await page.goto(`${errorOrigin}/songs/`);
  await expect(page.getByRole("alert")).toContainText("暫時無法載入資料");
  await expect(page.locator("[data-catalog-result]")).toHaveCount(0);
  await page.goto(`${errorOrigin}/about/`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test.describe("independent search index delivery", () => {
  test.use({ serviceWorkers: "block" });

  test("loads on interaction, selects relevant chunks, retries failures and ignores stale searches", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/search-index/")) requests.push(request.url());
    });
    await page.goto("/search/");
    const root = page.locator("[data-catalog-search]");
    await expect(root).toHaveAttribute("data-search-ready", "true");
    await expect(page.getByRole("heading", { name: "跨季度搜尋", exact: true })).toBeVisible();
    const results = page.locator("[data-catalog-result]");
    await expect(results).toHaveCount(24);
    expect(requests).toEqual([]);
    const manifest = JSON.parse(await page.locator("[data-search-manifest]").textContent() ?? "{}");
    await page.locator(".playlist-filters summary").click();
    await page.route("**/search-index/*.json", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.getByRole("combobox", { name: "年份", exact: true }).selectOption("2020");
    await expect(root).toHaveAttribute("data-search-state", "error");
    await expect(results).toHaveCount(24);
    await expect(page.locator("[data-catalog-search-empty]")).toBeHidden();
    await expect(page.getByRole("button", { name: "重試載入" })).toBeVisible();
    await expect(page.locator("[data-search-fallback]")).toHaveAttribute("href", "/catalog/");
    await page.screenshot({ path: testInfo.outputPath("search-index-error-mobile.png") });
    await page.unroute("**/search-index/*.json");
    await page.getByRole("button", { name: "重試載入" }).click();
    await expect(root).toHaveAttribute("data-search-state", "ready");
    await expect(results.first().locator(".song-row__season")).toContainText("2020");
    const relevant = manifest.chunks.filter((chunk: { seasons: string[] }) => chunk.seasons.some((season) => season.startsWith("2020-")));
    expect(new Set(requests.map((url) => new URL(url).pathname)).size).toBe(relevant.length);
    expect(relevant.length).toBeLessThan(manifest.chunks.length);

    await page.getByRole("button", { name: "重設" }).click();
    let release!: () => void;
    const held = new Promise<void>((ready) => { release = ready; });
    await page.route("**/search-index/*.json", async (route) => { await held; await route.continue(); });
    const firstRequest = page.waitForRequest((request) => new URL(request.url()).pathname.startsWith("/search-index/"));
    const input = page.getByRole("searchbox");
    try {
      await input.fill("KICK BACK");
      await firstRequest;
      await input.fill("幼女 myth");
    } finally { release(); }
    await expect(results).toHaveCount(tanyaSearchResultUrls.length);
    expect(await results.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href"))))
      .toEqual(tanyaSearchResultUrls);
    await expect(results.first()).toContainText("Why? RED induction");
    await expect(root).toHaveAttribute("data-search-state", "ready");
    expect(requests.every((url) => new URL(url).origin === origin && /^\/search-index\/[a-f0-9]{64}\.json$/.test(new URL(url).pathname) && !new URL(url).search)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("search-index-recovered-mobile.png") });
  });

  test("routes the first global query and reuses immutable HTTP-cached assets across pages", async ({ browser }, testInfo) => {
    // Page routing disables Chromium's HTTP cache. Use a separate context with
    // no routes; both text-only pages avoid third-party media by construction.
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1536, height: 1024 } });
    const cachedPage = await context.newPage();
    const errors: string[] = [];
    cachedPage.on("pageerror", (error) => errors.push(error.message));
    cachedPage.on("console", (message) => {
      if (/Content Security Policy|Refused to (?:execute|apply|load)/i.test(message.text())) errors.push(message.text());
    });
    const timings = () => cachedPage.evaluate(() => (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter((entry) => new URL(entry.name).pathname.startsWith("/search-index/"))
      .map((entry) => ({ path: new URL(entry.name).pathname, transfer: entry.transferSize, encoded: entry.encodedBodySize })));
    const query = "鏈鋸人 KICK BACK";
    const results = cachedPage.locator("[data-catalog-result]");
    const expectSongResult = async () => {
      await expect(cachedPage.locator("[data-catalog-search]")).toHaveAttribute("data-search-state", "ready");
      await expect(results).toHaveCount(1);
      await expect(results.locator(".song-row__song strong")).toHaveText("KICK BACK");
      await expect(results.locator("a")).toHaveAttribute("href", /\/anime\/chainsaw-man\//);
    };
    try {
      await cachedPage.goto(`${origin}/search/`);
      const assetResponse = cachedPage.waitForResponse((response) => new URL(response.url()).pathname.startsWith("/search-index/"));
      await cachedPage.getByRole("searchbox").fill(query);
      const response = await assetResponse;
      expect(response.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect(response.headers()["x-robots-tag"]).toBe("noindex");
      expect(response.headers()["content-encoding"]).toBe("gzip");
      await expectSongResult();
      const first = await timings();
      expect(first.length).toBeGreaterThan(0);
      expect(first.every((entry) => entry.transfer > 0 && entry.encoded > 0)).toBe(true);
      const manifest = JSON.parse(await cachedPage.locator("[data-search-manifest]").textContent() ?? "{}");
      expect(first.reduce((sum, entry) => sum + entry.encoded, 0)).toBeLessThan(manifest.bytes);
      const dataPaths = new Set<string>(manifest.chunks.map((chunk: { url: string }) => chunk.url));
      const routePaths = new Set<string>(manifest.routing.buckets.map((bucket: { url: string }) => bucket.url));
      const dataRequests = first.filter((entry) => dataPaths.has(entry.path));
      const routingRequests = first.filter((entry) => routePaths.has(entry.path));
      expect(dataRequests.length).toBeGreaterThan(0);
      expect(dataRequests.length).toBeLessThan(manifest.chunks.length);
      expect(routingRequests.length).toBeGreaterThan(0);
      expect(routingRequests.length).toBeLessThanOrEqual(4);
      expect(first.length).toBe(dataRequests.length + routingRequests.length);
      await cachedPage.goto(`${origin}/songs/`);
      await expect(cachedPage).toHaveTitle(/歌曲列表/);
      await expect(cachedPage.locator("main")).toBeVisible();
      await expect(cachedPage.locator("[data-catalog-search]")).toHaveAttribute("data-search-ready", "true");
      expect(await timings()).toEqual([]);
      await cachedPage.getByRole("searchbox").fill(query);
      await expectSongResult();
      const second = await timings();
      expect(second.length).toBe(first.length);
      expect(second.every((entry) => entry.transfer === 0 && entry.encoded > 0)).toBe(true);
      await testInfo.attach("search-index-transfer.json", {
        body: Buffer.from(JSON.stringify({
          dataChunks: dataRequests.length, routingBuckets: routingRequests.length, fullChunks: manifest.chunks.length,
          jsonBytes: manifest.bytes, decodedBytes: manifest.decodedBytes,
          firstEncodedBytes: first.reduce((sum, entry) => sum + entry.encoded, 0),
          firstTransferBytes: first.reduce((sum, entry) => sum + entry.transfer, 0),
          warmTransferBytes: second.reduce((sum, entry) => sum + entry.transfer, 0)
        }, null, 2)), contentType: "application/json"
      });
      expect(errors).toEqual([]);
      await expect(cachedPage.locator("vite-error-overlay, astro-error-overlay")).toHaveCount(0);
      await cachedPage.screenshot({ path: testInfo.outputPath("search-index-cache-desktop.png") });
      await cachedPage.getByRole("button", { name: "重設" }).click();
      await cachedPage.getByRole("button", { name: "下一頁" }).click();
      await expect(cachedPage.locator("[data-search-page]")).toContainText("第 2／");
      const full = await timings();
      expect(new Set(full.filter((entry) => dataPaths.has(entry.path)).map((entry) => entry.path))).toEqual(dataPaths);
      expect(full.filter((entry) => routePaths.has(entry.path))).toHaveLength(routingRequests.length);
      // Already decoded chunks stay in page memory; only the remaining chunks
      // are requested when returning to an unfiltered, complete song library.
      for (const entry of second) expect(full.filter((asset) => asset.path === entry.path)).toHaveLength(1);
    } finally { await context.close(); }
  });
});


test("season poster walls preserve the latest catalogue, filters and native navigation", async ({ page, browser, request }, testInfo) => {
  const season = curatedSeasonDetails.find((season) => season.id === "2019-summer")!;
  // The first named form defines the group; later distribution notes stay metadata.
  const streaming = season.anime.filter((anime) => {
    const firstForm = (anime.broadcastLabel ?? "").match(/電視|テレビ|\bTV\b|網絡|網路|串流|配信|\b(?:WEB|ONA)\b/i)?.[0];
    return firstForm !== undefined && /網絡|網路|串流|配信|WEB|ONA/i.test(firstForm);
  });
  const chosen = streaming.find((anime) => curatedAnimeDetails.find((detail) => detail.slug === anime.slug)!.themes.length)!;
  expect(chosen).toBeDefined();
  const external: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).origin !== origin) external.push(request.url()); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/catalog/2019/");
  await page.getByRole("link", { name: "夏季動畫：動畫海報牆", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/seasons/2019-summer/anime/`);
  await expect(page).toHaveTitle(/2019 夏季動畫.*動畫海報牆/);
  await expect(page.locator('.breadcrumbs ol')).toHaveCSS("display", "flex");
  await expect(page.locator('.season-views')).toHaveCSS("display", "flex");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://anisonary.k-y.cc/seasons/2019-summer/anime/");
  const cards = page.locator("[data-anime-card]:not([hidden])");
  await expect(cards).toHaveCount(season.anime.length);
  await expect(page.locator(".song-row, iframe")).toHaveCount(0);
  for (const poster of await page.locator("[data-poster-image]").all()) {
    await expect(poster).toHaveAttribute("loading", "lazy");
    await expect(poster).toHaveAttribute("referrerpolicy", "no-referrer");
  }
  expect(external.every((url) => new URL(url).hostname === "s4.anilist.co")).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("anime-wall-desktop.png") });
  const form = page.getByRole("search", { name: "篩選本季動畫" });
  await form.getByLabel("播出類型").selectOption("streaming");
  await expect(cards).toHaveCount(streaming.length);
  await form.getByRole("searchbox").fill(chosen.titleJa);
  await expect(cards).toHaveCount(1);
  await form.getByRole("searchbox").fill("不存在的動畫");
  await expect(page.locator("[data-anime-wall-empty]")).toBeVisible();
  await form.getByRole("button", { name: "重設", exact: true }).click();
  await expect(cards).toHaveCount(season.anime.length);
  await page.setViewportSize({ width: 390, height: 844 });
  await form.locator("summary").click();
  const weekday = season.anime.find((anime) => anime.editorialWeekday)!.editorialWeekday!;
  await form.getByLabel("播出星期").selectOption(String(weekday));
  await expect(cards).toHaveCount(season.anime.filter((anime) => anime.editorialWeekday === weekday).length);
  await form.getByRole("button", { name: "重設", exact: true }).click();
  await form.locator("summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(new URL(page.url()).search).toBe("");
  await page.screenshot({ path: testInfo.outputPath("anime-wall-mobile.png") });
  await form.getByRole("searchbox").fill(chosen.titleJa);
  await cards.locator(".anime-poster-card__link").click();
  await expect(page).toHaveURL(`${origin}/anime/${chosen.slug}/`);
  await expect(page.getByRole("list", { name: "歌曲核對來源" }).first()).toBeVisible();
  const xml = await (await request.get("/sitemap-0.xml")).text();
  for (const summary of curatedSeasons) expect(xml).toContain(`/seasons/${summary.id}/anime/`);
  await page.goto("/sources/");
  await expect(page.locator(".published-seasons li")).toHaveCount(curatedSeasons.length);
  const nativeContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const native = await nativeContext.newPage();
    await native.route("https://s4.anilist.co/**", (route) => route.abort());
    await native.goto(`${origin}/seasons/${season.id}/anime/`);
    await expect(native.locator("[data-anime-card]")).toHaveCount(season.anime.length);
    const jump = native.getByRole("navigation", { name: "動畫播出分組" }).getByRole("link", { name: "網絡／串流首播", exact: true });
    await jump.focus();
    await native.keyboard.press("Enter");
    await expect(native).toHaveURL(/#anime-streaming$/);
    await native.locator(`.anime-poster-card__link[href="/anime/${chosen.slug}/"]`).focus();
    await native.keyboard.press("Enter");
    await expect(native).toHaveURL(`${origin}/anime/${chosen.slug}/`);
    await expect(native.getByRole("list", { name: "歌曲核對來源" }).first()).toBeVisible();
    await expect(native.locator("iframe")).toHaveCount(0);
  } finally { await nativeContext.close(); }
});

test("same-song links work with the keyboard across titles and within a show", async ({ browser, page }) => {
  const compact = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const reader = await compact.newPage();
    await reader.goto(`${origin}/anime/ganbare-nakamura-kun/#theme-ganbare-nakamura-kun-ed-1`);
    const related = reader.locator("#theme-ganbare-nakamura-kun-ed-1 .related-uses");
    await related.locator("summary").press("Enter");
    const other = related.locator('a[href="/anime/tsuki-ga-kirei/#theme-tsuki-ga-kirei-in-1"]');
    await expect(other).toBeVisible();
    await expect(related.locator('a[href*="douse-koishite-shimaunda"]')).toHaveCount(0);
    expect(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await other.press("Enter");
    await expect(reader).toHaveURL(`${origin}/anime/tsuki-ga-kirei/#theme-tsuki-ga-kirei-in-1`);
    await expect(reader.locator("#theme-tsuki-ga-kirei-in-1")).toBeInViewport();
  } finally {
    await compact.close();
  }

  const old = "aikatsu-in-39-recording-aikatsu-in-27-song-original-cd";
  await page.goto(`${origin}/anime/aikatsu/#${old}`);
  await expect(page.locator(`#${old}`).locator("..")).toBeInViewport();
  const group = page.locator("#theme-aikatsu-in-27 .related-uses");
  await group.locator("summary").click();
  await group.locator('a[href="#theme-aikatsu-in-39"]').click();
  await expect(page.locator("#theme-aikatsu-in-39")).toBeInViewport();
});
