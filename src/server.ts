import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import type { AskResponse, AugmentRecommendation, CompareResponse, HaidouHeroData, HeroAdviceData, HeroChoice, HeroDamageStats, HeroEvidence, KnowledgeBase, KnowledgeEntry, KnowledgePage, RecommendedItemSet } from "./types";

// 允许个人开发环境直接使用项目根目录 .env；部署环境仍优先采用进程环境变量。
try {
  const localEnv = readFileSync(new URL("../.env", import.meta.url), "utf8");
  for (const line of localEnv.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
} catch {
  // 没有 .env 时继续使用当前进程环境，Dtodo 功能会在请求时显示未配置状态。
}

// 前端开发服务器通过 Vite 代理访问这个本地 API，不需要对外开放端口。
const port = Number(process.env.PORT ?? 8765);
const hexdataBase = "https://hexdata.com.cn";
const ollamaBase = "http://127.0.0.1:11434";
const haidouBase = "https://haidou.pro";
const dtodoBase = "https://data.dtodo.cn";
const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const knowledgePath = path.resolve(projectRoot, "../data/hexdata-kb.json");
const heroAliasesPath = path.resolve(projectRoot, "../data/hero-aliases.json");
const championIconsPath = path.resolve(projectRoot, "../data/champion-icons.json");
const cacheDurationMs = 24 * 60 * 60 * 1000;
let browserPromise: Promise<Browser> | null = null;
const haidouCache = new Map<string, { fetchedAt: number; data: HaidouHeroData }>();

interface OllamaTagsResponse {
  models?: Array<{ name: string }>;
}

interface OllamaChatResponse {
  message?: { content?: string };
}

interface AskRequest {
  candidates?: string[];
  question?: string;
  model?: string;
}

interface DtodoRequest {
  championId?: number;
  enemyChampions?: number[];
  allyChampions?: number[];
  myAugments?: number[];
  candidateAugments?: number[];
  myItems?: number[];
  enemyKeyItems?: number[];
  gold?: number;
  gameState?: string;
}

type HeroAliasMap = Record<string, string[]>;

/** 从 URL 中提取 Hexdata 的英雄 slug，避免别名依赖可能变化的显示名称。 */
function getHeroSlug(url: string): string {
  return new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
}

/** 读取本地别名并合并去重后的英雄清单，供 UI 搜索和用户选择。 */
async function getHeroChoices(knowledge: KnowledgeBase): Promise<HeroChoice[]> {
  let aliases: HeroAliasMap = {};
  let championIcons: Record<string, string> = {};
  try {
    aliases = JSON.parse(await readFile(heroAliasesPath, "utf8")) as HeroAliasMap;
  } catch {
    // 别名文件不存在或格式错误时，仍允许按知识库中的标准英雄名称搜索。
  }
  try {
    championIcons = JSON.parse(await readFile(championIconsPath, "utf8")) as Record<string, string>;
  } catch {
    // 本地头像映射异常时，详情页提供的图片仍可作为回退来源。
  }

  const uniqueHeroes = new Map<string, KnowledgeEntry>();
  for (const entry of knowledge.pages.heroes.entries) {
    if (entry.name === "查看详情" || uniqueHeroes.has(entry.url)) continue;
    uniqueHeroes.set(entry.url, entry);
  }
  return [...uniqueHeroes.values()].map((hero) => ({
    name: hero.name,
    url: hero.url,
    iconUrl: championIcons[getHeroSlug(hero.url)],
    aliases: aliases[getHeroSlug(hero.url)] ?? [],
  }));
}

/** 将页面常见的 HTML 实体还原，避免中文名称或说明在知识库中显示成实体编码。 */
function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

/** 清掉标签并合并空白，供统计字段解析和模型上下文使用。 */
function cleanText(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/**
 * 从排行榜表格中提取实体链接和同行指标。
 * 胜率、综合评分与样本数都取自同一行，避免把别的条目指标错配给当前英雄。
 */
function parseEntries(html: string): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  const rows = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const rowMatch of rows) {
    const rowHtml = rowMatch[1];
    const rowText = cleanText(rowHtml);
    const anchors = rowHtml.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    const rate = rowText.match(/(\d+(?:\.\d+)?)\s*%/);
    const score = rowText.match(/(?:综合评分|评分)\s*(\d+(?:\.\d+)?)/);
    const samples = rowText.match(/样本\s*([\d,]+)/);
    const seenUrls = new Set<string>();

    for (const anchor of anchors) {
      const href = anchor[1];
      if (!/^\/(hero|augment|item)\//.test(href)) continue;
      const name = cleanText(anchor[2]);
      const url = new URL(href, hexdataBase).toString();
      // 排行表格同时包含实体名称和“查看详情”按钮；只保留名称链接，并按 URL 去重。
      if (name === "查看详情" || seenUrls.has(url)) continue;
      seenUrls.add(url);
      entries.push({
        name,
        url,
        row: rowText,
        winrate: rate ? Number(rate[1]) : null,
        score: score ? Number(score[1]) : null,
        samples: samples ? Number(samples[1].replaceAll(",", "")) : null,
      });
    }
  }
  return entries;
}

/** 读取指定 Hexdata 页面，并统一整理为带来源链接的知识条目。 */
async function fetchPage(route: string): Promise<KnowledgePage> {
  const response = await fetch(new URL(route, hexdataBase), {
    headers: { "User-Agent": "HexDamageHelper/0.1 (personal use)" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Hexdata 页面读取失败：${response.status} ${route}`);

  const html = await response.text();
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "Hexdata";
  const summary = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)/i)?.[1] ?? "";
  const content = cleanText(html);

  return {
    title: cleanText(title),
    summary: decodeHtml(summary),
    entries: parseEntries(html),
    content,
    source: new URL(route, hexdataBase).toString(),
  };
}

/**
 * 用已安装的 Edge 打开单个候选英雄公开页面，读取浏览器渲染后的赛后表现。
 * 这里仅访问本轮候选英雄，不读取 Hexdata 拒绝提供的全站批量数据文件。
 */
interface RenderedHeroData {
  damage: HeroDamageStats;
  splashUrl: string | null;
  advice: HeroAdviceData | null;
}

/** 读取海斗 PRO 当前英雄页的强化表格和真实三强化组合统计。 */
async function fetchHaidouData(heroUrl: string): Promise<HaidouHeroData | null> {
  const championId = getHeroSlug(heroUrl).match(/^\d+/)?.[0];
  if (!championId) return null;
  const source = `${haidouBase}/champion/${championId}/`;
  const cached = haidouCache.get(championId);
  if (cached && Date.now() - cached.fetchedAt < 30 * 60 * 1000) return cached.data;
  browserPromise ??= chromium.launch({ channel: "msedge", headless: true });
  const browser = await browserPromise;
  const page = await browser.newPage();
  try {
    await page.goto(source, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.locator(".rarity-col").first().waitFor({ state: "visible", timeout: 15_000 });
    // 用字符串表达式避免 tsx 对 page.evaluate 内联回调注入仅存在于 Node 的 __name 辅助函数。
    const data = await page.evaluate<HaidouHeroData>(`(() => {
      const clean = (value) => (value || '').replace(/\\s+/g, ' ').trim();
      const number = (value) => { if (!value.trim()) return null; const parsed = Number(value.replaceAll(',', '').replace('%', '').replace('#', '')); return Number.isFinite(parsed) ? parsed : null; };
      const version = clean(document.body.innerText.match(/v\\d+\\.\\d+(?:\\.\\d+)?/)?.[0]);
      const tiers = [...document.querySelectorAll('.rarity-col')].map((column) => ({
        rarity: clean(column.querySelector('.rarity-col-header')?.textContent),
        augments: [...column.querySelectorAll('.rarity-item')].map((row) => ({
          name: clean(row.querySelector('.rarity-item-name')?.textContent),
          tier: clean(row.querySelector('.tier-badge')?.textContent),
          rank: number(clean(row.querySelector('.rarity-item-rank')?.textContent)),
          pickRate: number(clean(row.querySelector('.rarity-item-pickrate')?.textContent)),
          iconUrl: row.querySelector('img')?.src || null,
        })).filter((row) => row.name),
      })).filter((column) => column.augments.length);
      const trios = [...document.querySelectorAll('.trio-table tbody tr')].map((row) => {
        const augments = [...row.querySelectorAll('.trio-aug-btn')].map((button) => ({ name: clean(button.textContent), iconUrl: button.querySelector('img')?.src || null })).filter((augment) => augment.name);
        const cells = [...row.querySelectorAll('td')].slice(1).map((cell) => clean(cell.textContent));
        return { augments, games: number(cells[0] || ''), winrate: number(cells[1] || ''), pickRate: number(cells[2] || '') };
      }).filter((row) => row.augments.length === 3);
      return { version: version || null, tiers, trios };
    })()`);
    const result = { ...data, source };
    haidouCache.set(championId, { fetchedAt: Date.now(), data: result });
    return result;
  } catch (error) {
    console.warn("海斗 PRO 页面读取失败：", error instanceof Error ? error.message : error);
    return null;
  } finally {
    await page.close();
  }
}

/** 同一浏览器页面中读取赛后指标和 Hexdata 明确提供的英雄头像地址。 */
async function fetchRenderedHeroData(url: string, includeAdvice = false, heroIconUrl: string | null = null): Promise<RenderedHeroData> {
  browserPromise ??= chromium.launch({ channel: "msedge", headless: true });
  const browser = await browserPromise;
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    const performanceSection = page.locator("#hero-performance");
    await performanceSection.waitFor({ state: "visible", timeout: 15_000 });
    await performanceSection.locator(".hx-postmatch-primary .hx-metrics__cell").first().waitFor({ state: "visible", timeout: 15_000 });
    // 有些英雄的“场均伤害”位于折叠的后六项中，先展开完整赛后表现再查找。
    const expandButton = performanceSection.locator(".hx-postmatch__toggle");
    try {
      // 页面在 domcontentloaded 后还会水合一段时间，等待按钮出现，避免过早判断为不可见。
      await expandButton.waitFor({ state: "visible", timeout: 8_000 });
      if ((await expandButton.innerText()).includes("展开全部")) {
        await expandButton.click();
        // 展开区由前端交互异步插入 DOM，等待补充统计出现后再一次性读取。
        await performanceSection.locator(".hx-postmatch-secondary__item").first().waitFor({ state: "attached", timeout: 8_000 });
      }
    } catch {
      // 部分页面可能默认已展开；下面仍会读取当前 DOM 中存在的两组统计。
    }
    const metricCells = performanceSection.locator(".hx-postmatch-primary .hx-metrics__cell, .hx-postmatch-secondary__item");
    await metricCells.first().waitFor({ state: "visible", timeout: 15_000 });
    const values = await metricCells.evaluateAll((cells) => cells.map((cell) => {
      const label = cell.querySelector(".hx-metrics__label, .hx-postmatch-secondary__label")?.textContent?.trim() ?? "";
      const valueNode = cell.querySelector(".hx-metrics__value, .hx-postmatch-secondary__val");
      const rankNode = cell.querySelector(".hx-metrics__rank");
      // 排名标签嵌在数值节点内，复制后移除它，只解析真正的指标数值。
      const valueClone = valueNode?.cloneNode(true) as HTMLElement | undefined;
      valueClone?.querySelector(".hx-metrics__rank")?.remove();
      const value = valueNode?.querySelector("strong")?.textContent?.trim() ?? valueClone?.textContent?.trim() ?? "";
      const rankText = rankNode?.textContent?.trim() ?? "";
      const rankTitle = rankNode?.getAttribute("title") ?? "";
      const rankMatch = rankText.match(/第\s*([\d,]+)/);
      const populationMatch = rankTitle.match(/在\s*([\d,]+)\s*位/);
      return {
        label,
        value,
        rank: rankMatch ? Number(rankMatch[1].replaceAll(",", "")) : null,
        population: populationMatch ? Number(populationMatch[1].replaceAll(",", "")) : null,
      };
    }));

    const readNumber = (label: "场均伤害" | "团队伤害占比") => {
      const metric = values.find((item) => item.label === label);
      // 仅解析字段开头的数值；逗号是千位分隔符，百分号只表示占比单位。
      const numericText = metric?.value.match(/[\d,]+(?:\.\d+)?/)?.[0]?.replaceAll(",", "");
      const parsed = numericText ? Number(numericText) : null;
      return { value: parsed !== null && Number.isFinite(parsed) ? parsed : null, rank: metric?.rank ?? null, population: metric?.population ?? null };
    };
    const damage = readNumber("场均伤害");
    const share = readNumber("团队伤害占比");
    const rawSplashUrl = await page.locator(".hx-detail__illustration img").first().getAttribute("src").catch(() => null);
    const splashUrl = rawSplashUrl ? new URL(rawSplashUrl, hexdataBase).toString() : null;
    let advice: HeroAdviceData | null = null;
    if (includeAdvice) {
      try {
        // 这些列表在详情页水合后才出现；只等待建议阶段所需的区块，不拖慢第一步比较。
        const recommendationColumns = page.locator(".hx-hero__col");
        await recommendationColumns.first().waitFor({ state: "visible", timeout: 12_000 });
        // 首列出现得比其余列早；等所有推荐分类都挂载，避免过早读取到不完整的谨慎拿清单。
        await recommendationColumns.nth(2).waitFor({ state: "visible", timeout: 12_000 });
        await page.waitForFunction(() => {
          const titles = [...document.querySelectorAll(".hx-hero__col .hx-hero__col-title")].map((node) => node.textContent?.trim());
          return ["优先拿", "谨慎拿", "精选装备"].every((title) => titles.includes(title));
        }, undefined, { timeout: 8_000 });
        const sections = await recommendationColumns.evaluateAll((columns) => columns.map((column) => {
          const title = column.querySelector(".hx-hero__col-title")?.textContent?.trim() ?? "";
          const augmentRows = [...column.querySelectorAll<HTMLAnchorElement>("a.hx-hero__row[href^='/augment/']")].map((row) => {
            const note = row.querySelector(".hx-hero__row-note--detailed")?.textContent?.trim() ?? "";
            const name = row.querySelector(".augment-hover-name")?.textContent?.trim() ?? "";
            const icon = row.querySelector<HTMLImageElement>(".augment-hover-inline-icon")?.getAttribute("src") ?? null;
            const tag = row.querySelector(".hx-hero__tag")?.textContent?.trim() ?? null;
            const samples = note.match(/([\d,]+)\s*场/);
            const winrate = note.match(/胜率\s*([\d.]+)%/);
            return {
              name,
              iconUrl: icon,
              path: row.getAttribute("href"),
              tag,
              sampleCount: samples ? Number(samples[1].replaceAll(",", "")) : null,
              winrate: winrate ? Number(winrate[1]) : null,
              delta: row.querySelector(".hx-hero__row-value")?.textContent?.trim() ?? null,
            };
          });
          const itemRows = [...column.querySelectorAll<HTMLElement>(".hx-hero__row")].map((row) => {
            const note = row.querySelector(".hx-hero__row-note")?.textContent?.trim() ?? "";
            const items = [...row.querySelectorAll<HTMLAnchorElement>("a[href^='/item/']")].map((item) => ({
              name: item.querySelector("img")?.getAttribute("alt") ?? "",
              iconUrl: item.querySelector("img")?.getAttribute("src") ?? null,
              path: item.getAttribute("href"),
            })).filter((item) => item.name);
            const samples = note.match(/([\d,]+)\s*场/);
            const winrate = note.match(/胜率\s*([\d.]+)%/);
            const pickRate = note.match(/选取率\s*([\d.]+)%/);
            return {
              items,
              sampleCount: samples ? Number(samples[1].replaceAll(",", "")) : null,
              winrate: winrate ? Number(winrate[1]) : null,
              pickRate: pickRate ? Number(pickRate[1]) : null,
              rating: row.querySelector(".hx-hero__row-value")?.textContent?.trim() ?? null,
            };
          }).filter((row) => row.items.length > 0);
          return { title, augmentRows, itemRows };
        }));

        const toAugment = (row: { name: string; iconUrl: string | null; path: string | null; tag: string | null; sampleCount: number | null; winrate: number | null; delta: string | null }): AugmentRecommendation => ({
          name: row.name,
          iconUrl: row.iconUrl ? new URL(row.iconUrl, hexdataBase).toString() : null,
          source: row.path ? new URL(row.path, hexdataBase).toString() : url,
          tag: row.tag,
          sampleCount: row.sampleCount,
          winrate: row.winrate,
          delta: row.delta,
        });
        const prioritized = sections.find((section) => section.title === "优先拿");
        const cautious = sections.find((section) => section.title === "谨慎拿");
        const items = sections.find((section) => section.title === "精选装备");
        advice = {
          heroIconUrl,
          heroSplashUrl: splashUrl,
          haidou: await fetchHaidouData(url),
          recommendedAugments: (prioritized?.augmentRows ?? []).map(toAugment),
          cautiousAugments: (cautious?.augmentRows ?? []).map(toAugment),
          itemSets: (items?.itemRows ?? []).map((row) => ({
            items: row.items.map((item) => ({
              name: item.name,
              iconUrl: item.iconUrl ? new URL(item.iconUrl, hexdataBase).toString() : null,
              source: item.path ? new URL(item.path, hexdataBase).toString() : url,
            })),
            sampleCount: row.sampleCount,
            winrate: row.winrate,
            pickRate: row.pickRate,
            rating: row.rating,
          } satisfies RecommendedItemSet)),
          source: url,
        };
      } catch {
        // 详情建议区加载失败不会抹掉仍可读到的英雄头像和赛后统计。
        advice = null;
      }
    }

    return {
      splashUrl,
      advice,
      damage: {
        averageDamage: damage.value,
        averageDamageRank: damage.rank,
        teamDamageShare: share.value,
        teamDamageShareRank: share.rank,
        rankedHeroCount: damage.population ?? share.population,
      },
    };
  } finally {
    await page.close();
  }
}

/**
 * 生成第一步的纯数据比较结果。此函数只读 Hexdata，不接触 Ollama。
 * 每位候选英雄独立抓取，某一页失败时仍保留其他英雄的可用数据。
 */
async function buildComparison(knowledge: KnowledgeBase, candidates: string[]): Promise<CompareResponse> {
  const choices = await getHeroChoices(knowledge);
  const resolved = candidates.map((candidate) => choices.find((hero) => hero.name === candidate));
  if (resolved.some((hero) => !hero)) {
    const missing = candidates.filter((candidate, index) => !resolved[index]);
    throw new Error(`Hexdata 当前榜单未匹配到这些英雄：${missing.join("、")}。请重新选择。`);
  }

  const evidence = await Promise.all(resolved.map(async (choice): Promise<HeroEvidence> => {
    if (!choice) throw new Error("英雄候选解析失败。");
    const entry = knowledge.pages.heroes.entries.find((item) => item.url === choice.url && item.name !== "查看详情");
    if (!entry) throw new Error(`知识库中找不到英雄：${choice.name}`);
    try {
      const rendered = await fetchRenderedHeroData(choice.url);
      const rank = rendered.damage.averageDamageRank;
      const population = rendered.damage.rankedHeroCount;
      const percentile = rank && population ? rank / population : null;
      const damageTier: HeroEvidence["damageTier"] = percentile === null ? null : percentile <= 0.2 ? "T1" : percentile <= 0.4 ? "T2" : percentile <= 0.6 ? "T3" : percentile <= 0.8 ? "T4" : "T5";
      return {
        name: choice.name,
        iconUrl: choice.iconUrl,
        splashUrl: rendered.splashUrl ?? undefined,
        winrate: entry.winrate,
        samples: entry.samples,
        damage: rendered.damage,
        damageTier,
        source: choice.url,
      };
    } catch (error) {
      return {
        name: choice.name,
        winrate: entry.winrate,
        samples: entry.samples,
        damage: null,
        damageTier: null,
        source: choice.url,
        damageUnavailableReason: error instanceof Error ? error.message : "详情页统计读取失败",
      };
    }
  }));

  return {
    patch: knowledge.pages.heroes.title,
    sources: [...new Set(evidence.map((hero) => hero.source))],
    evidence: evidence.sort((left, right) => (right.damage?.averageDamage ?? -1) - (left.damage?.averageDamage ?? -1)),
  };
}

/**
 * 知识库以公开榜单页面为基础保存到本地。
 * 24h内复用快照，减少重复请求；过期或损坏时重新抓取当前版本。
 */
async function loadKnowledge(): Promise<KnowledgeBase> {
  try {
    const cached = JSON.parse(await readFile(knowledgePath, "utf8")) as KnowledgeBase;
    if (cached.schemaVersion === 2 && Date.now() - cached.fetchedAt < cacheDurationMs) return cached;
  } catch {
    // 首次运行或缓存损坏时，重新读取公开统计页面。
  }

  const pages = {
    heroes: await fetchPage("/heroes"),
    augments: await fetchPage("/augments"),
    items: await fetchPage("/items"),
  };
  const knowledge: KnowledgeBase = { schemaVersion: 2, fetchedAt: Date.now(), pages };
  await mkdir(path.dirname(knowledgePath), { recursive: true });
  await writeFile(knowledgePath, JSON.stringify(knowledge, null, 2), "utf8");
  return knowledge;
}

/** 所有模型请求仅发往本机 Ollama，不会把数据发送到云端模型服务。 */
async function ollamaRequest<T>(route: string, payload?: unknown): Promise<T> {
  const response = await fetch(new URL(route, ollamaBase), {
    method: payload ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Ollama 请求失败：${response.status} ${response.statusText}；${detail || "服务未提供错误详情"}`);
  }
  return (await response.json()) as T;
}

/**
 * 按本次候选英雄构造精简上下文：英雄榜匹配、英雄详情、海克斯评分和装备排行。
 * 不把整站资料塞给模型，优先提供与当前选择有关的证据以节省上下文并降低干扰。
 */
async function buildContext(knowledge: KnowledgeBase, candidates: string[]) {
  const { heroes, augments, items } = knowledge.pages;
  const selectedHeroes: KnowledgeEntry[] = [];
  const heroDetails: Array<{
    title: string;
    iconUrl?: string;
    splashUrl?: string;
    damage: HeroDamageStats | null;
    advice: HeroAdviceData | null;
    damageUnavailableReason?: string;
    recommendations: Array<Pick<KnowledgeEntry, "name" | "row" | "winrate" | "score" | "samples" | "url">>;
    source: string;
  }> = [];
  const heroChoices = await getHeroChoices(knowledge);

  for (const candidate of candidates) {
    const normalized = candidate.toLocaleLowerCase();
    const entry = heroes.entries.find((item) => {
      const name = item.name.toLocaleLowerCase();
      return name.includes(normalized) || normalized.includes(name);
    });
    if (!entry) continue;

    selectedHeroes.push(entry);
    const detail = await fetchPage(new URL(entry.url).pathname);
    const heroChoice = heroChoices.find((hero) => hero.url === entry.url);
    let damage: HeroDamageStats | null = null;
    let iconUrl: string | undefined;
    let splashUrl: string | undefined;
    let advice: HeroAdviceData | null = null;
    let damageUnavailableReason: string | undefined;
    try {
      const rendered = await fetchRenderedHeroData(entry.url, true, heroChoice?.iconUrl ?? null);
      damage = rendered.damage;
      iconUrl = heroChoice?.iconUrl;
      splashUrl = rendered.splashUrl ?? undefined;
      advice = rendered.advice;
    } catch (error) {
      // 页面渲染失败时保留其他统计，提示模型伤害字段不可用，不伪造数值。
      damageUnavailableReason = error instanceof Error ? error.message : "详情页赛后表现读取失败";
    }
    heroDetails.push({
      title: detail.title,
      iconUrl,
      splashUrl,
      damage,
      advice,
      damageUnavailableReason,
      // 英雄详情页可能包含大量站内导航，只保留表格里的实体和指标。
      recommendations: detail.entries.slice(0, 10).map((item) => ({
        name: item.name,
        row: item.row,
        winrate: item.winrate,
        score: item.score,
        samples: item.samples,
        url: item.url,
      })),
      source: detail.source,
    });
  }

  // 按场均伤害排名分档：前 20% 为 T1，之后每 20% 依次为 T2–T5。
  // 这是助手自己的输出分层，与 Hexdata 基于胜率计算的英雄层级无关。
  const evidence: HeroEvidence[] = selectedHeroes.map((hero) => {
    const detail = heroDetails.find((item) => item.source === hero.url);
    const damage = detail?.damage ?? null;
    const rank = damage?.averageDamageRank;
    const population = damage?.rankedHeroCount;
    const percentile = rank && population ? rank / population : null;
    const damageTier: HeroEvidence["damageTier"] = percentile === null ? null : percentile <= 0.2 ? "T1" : percentile <= 0.4 ? "T2" : percentile <= 0.6 ? "T3" : percentile <= 0.8 ? "T4" : "T5";
    return {
      name: hero.name,
      iconUrl: detail?.iconUrl,
      splashUrl: detail?.splashUrl,
      winrate: hero.winrate,
      samples: hero.samples,
      damage,
      damageTier,
      source: hero.url,
      damageUnavailableReason: detail?.damageUnavailableReason,
    };
  }).sort((left, right) => (right.damage?.averageDamage ?? -1) - (left.damage?.averageDamage ?? -1));

  return {
    patch: heroes.title,
    sources: [heroes.source, augments.source, items.source],
    // 只把挑选后的数据送进模型；移除原榜单行里的 T1/T2/T3 胜率层级，防止模型混淆目标。
    candidateHeroes: evidence,
    evidence,
    heroDetails,
    advice: heroDetails[0]?.advice ?? null,
    topAugments: augments.entries
      .filter((entry) => entry.score !== null)
      .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
      .slice(0, 12)
      .map(({ name, row, score, winrate, samples, url }) => ({ name, row, score, winrate, samples, url })),
    topItems: items.entries
      .filter((entry) => entry.winrate !== null)
      .sort((left, right) => (right.winrate ?? 0) - (left.winrate ?? 0))
      .slice(0, 12)
      .map(({ name, row, winrate, samples, url }) => ({ name, row, winrate, samples, url })),
  };
}

/** 读取并解析本地前端发来的 JSON 请求体。 */
async function readJsonBody<T>(request: import("node:http").IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

/** 统一 JSON 响应格式，供前端 API 调用使用。 */
function sendJson(response: import("node:http").ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  const route = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`).pathname;

  // 页面启动时读取英雄与别名清单；搜索结果保留标准名，避免别名误传给数据检索。
  if (request.method === "GET" && route === "/api/heroes") {
    try {
      const knowledge = await loadKnowledge();
      sendJson(response, 200, { heroes: await getHeroChoices(knowledge) });
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "读取英雄清单失败。" });
    }
    return;
  }

  // 前端启动时请求模型清单，用本机已经安装的模型填充下拉框。
  if (request.method === "GET" && route === "/api/models") {
    try {
      const result = await ollamaRequest<OllamaTagsResponse>("/api/tags");
      sendJson(response, 200, { models: (result.models ?? []).map((item) => item.name) });
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "无法连接本地 Ollama。" });
    }
    return;
  }

  if (request.method === "GET" && route === "/api/integrations") {
    sendJson(response, 200, { dtodoConfigured: Boolean(process.env.DTODO_API_KEY) });
    return;
  }

  // 用户选中一位英雄后即可单独加载海斗强化表，不必等待 Ollama 回答。
  if (request.method === "GET" && route.startsWith("/api/haidou/")) {
    try {
      const championId = route.slice("/api/haidou/".length);
      const knowledge = await loadKnowledge();
      const choices = await getHeroChoices(knowledge);
      const hero = choices.find((choice) => getHeroSlug(choice.url).match(/^\d+/)?.[0] === championId);
      if (!hero) {
        sendJson(response, 404, { error: "找不到该英雄对应的页面。" });
        return;
      }
      const data = await fetchHaidouData(hero.url);
      if (!data) throw new Error("海斗 PRO 页面暂时无法读取。");
      sendJson(response, 200, data);
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "读取海斗 PRO 数据失败。" });
    }
    return;
  }

  // Dtodo 的实时建议走其需密钥的 advise API；密钥只从本地环境读取，不传到浏览器。
  if (request.method === "POST" && route === "/api/dtodo/advise") {
    const apiKey = process.env.DTODO_API_KEY;
    if (!apiKey) {
      sendJson(response, 424, { error: "尚未配置 DTODO_API_KEY。请在本地 .env 中填写 Dtodo API Key 并重启服务。" });
      return;
    }
    try {
      const input = await readJsonBody<DtodoRequest>(request);
      if (!Number.isInteger(input.championId) || (input.championId ?? 0) <= 0) {
        sendJson(response, 400, { error: "需要提供有效的当前英雄 ID。" });
        return;
      }
      if ((input.enemyChampions?.length ?? 0) > 5 || (input.allyChampions?.length ?? 0) > 4) {
        sendJson(response, 400, { error: "敌方最多填写 5 位英雄，队友最多填写 4 位。" });
        return;
      }
      const payload = {
        myChampion: input.championId,
        enemyChampions: input.enemyChampions ?? [],
        allyChampions: input.allyChampions ?? [],
        myAugments: input.myAugments ?? [],
        candidateAugments: input.candidateAugments ?? [],
        myItems: input.myItems ?? [],
        enemyKeyItems: input.enemyKeyItems ?? [],
        ...(input.gold != null ? { gold: input.gold } : {}),
        options: { mode: "both", maxNextItems: 3 },
      };
      const result = await fetch(`${dtodoBase}/api/v1/zh-CN/advise`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await result.text();
      if (!result.ok) throw new Error(`Dtodo 返回 ${result.status}：${body.slice(0, 500)}`);
      sendJson(response, 200, { data: JSON.parse(body), source: `${dtodoBase}/api/v1/zh-CN/advise` });
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "Dtodo 实时建议读取失败。" });
    }
    return;
  }

  // MCP 决策工具走 Dtodo Streamable HTTP；与 REST advise 使用同一份本地密钥。
  if (request.method === "POST" && route === "/api/dtodo/mcp") {
    const apiKey = process.env.DTODO_API_KEY;
    if (!apiKey) {
      sendJson(response, 424, { error: "尚未配置 DTODO_API_KEY。请在本地 .env 中填写 Dtodo API Key 并重启服务。" });
      return;
    }
    try {
      const input = await readJsonBody<DtodoRequest>(request);
      if (!Number.isInteger(input.championId) || (input.championId ?? 0) <= 0) {
        sendJson(response, 400, { error: "需要提供有效的当前英雄 ID。" });
        return;
      }
      if ((input.enemyChampions?.length ?? 0) > 5 || (input.allyChampions?.length ?? 0) > 4) {
        sendJson(response, 400, { error: "敌方最多填写 5 位英雄，队友最多填写 4 位。" });
        return;
      }
      const argumentsPayload = {
        myChampion: input.championId,
        enemyChampions: input.enemyChampions ?? [],
        allyChampions: input.allyChampions ?? [],
        myAugments: input.myAugments ?? [],
        candidateAugments: input.candidateAugments ?? [],
        myItems: input.myItems ?? [],
        enemyKeyItems: input.enemyKeyItems ?? [],
        ...(input.gold != null ? { gold: input.gold } : {}),
        options: { mode: "both", maxNextItems: 3 },
      };
      const endpoint = `${dtodoBase}/api/mcp?locale=zh-CN`;
      const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
      const initialized = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "HexDamageHelper", version: "0.1.0" } } }),
        signal: AbortSignal.timeout(20_000),
      });
      const initializeText = await initialized.text();
      if (!initialized.ok) throw new Error(`Dtodo MCP 初始化返回 ${initialized.status}：${initializeText.slice(0, 500)}`);
      const sessionId = initialized.headers.get("mcp-session-id");
      const sessionHeaders = sessionId ? { ...headers, "Mcp-Session-Id": sessionId } : headers;
      const ready = await fetch(endpoint, {
        method: "POST",
        headers: sessionHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!ready.ok) throw new Error(`Dtodo MCP 会话初始化返回 ${ready.status}。`);
      const upstream = await fetch(endpoint, {
        method: "POST",
        headers: sessionHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "recommend_match_decision", arguments: argumentsPayload } }),
        signal: AbortSignal.timeout(20_000),
      });
      const responseText = await upstream.text();
      if (!upstream.ok) throw new Error(`Dtodo MCP 返回 ${upstream.status}：${responseText.slice(0, 500)}`);
      const jsonText = responseText.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).at(-1) ?? responseText;
      const result = JSON.parse(jsonText) as unknown;
      sendJson(response, 200, { data: result, source: `${dtodoBase}/api/mcp?locale=zh-CN` });
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "Dtodo MCP 决策请求失败。" });
    }
    return;
  }

  // 阶段一只读取 Hexdata 并返回候选统计；此分支不会连接或调用 Ollama。
  if (request.method === "POST" && route === "/api/compare") {
    try {
      const input = await readJsonBody<AskRequest>(request);
      const candidates = (input.candidates ?? []).map((name) => name.trim()).filter(Boolean);
      if (candidates.length < 1 || candidates.length > 3) {
        sendJson(response, 400, { error: "请提供 1 到 3 个候选英雄。" });
        return;
      }
      if (new Set(candidates).size !== candidates.length) {
        sendJson(response, 400, { error: "候选英雄不能重复。" });
        return;
      }
      const knowledge = await loadKnowledge();
      const result = await buildComparison(knowledge, candidates);
      sendJson(response, 200, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "候选数据比较失败。";
      const status = message.startsWith("Hexdata 当前榜单未匹配") ? 422 : 502;
      sendJson(response, status, { error: message });
    }
    return;
  }

  // 问答入口依次完成：输入校验、知识检索、提示词构造、本地模型生成。
  if (request.method === "POST" && route === "/api/ask") {
    try {
      const input = await readJsonBody<AskRequest>(request);
      const requestedCandidates = (input.candidates ?? []).map((name) => name.trim()).filter(Boolean);
      if (requestedCandidates.length !== 1) {
        sendJson(response, 400, { error: "第二步必须且只能分析一个已选定的英雄。" });
        return;
      }
      const knowledge = await loadKnowledge();
      const heroChoices = await getHeroChoices(knowledge);
      // 服务端也解析本地别名，保证非 UI 客户端提交别名时仍映射到正确英雄。
      const candidates = requestedCandidates.map((candidate) => {
        const normalized = candidate.toLocaleLowerCase();
        return heroChoices.find((hero) => [hero.name, ...hero.aliases].some((value) => value.toLocaleLowerCase() === normalized))?.name ?? candidate;
      });
      if (!candidates.length) {
        sendJson(response, 400, { error: "请至少选择一个候选英雄。" });
        return;
      }

      const context = await buildContext(knowledge, candidates);
      const matchedNames = context.candidateHeroes.map((entry) => entry.name);
      if (!matchedNames.length) {
        sendJson(response, 422, { error: `Hexdata 当前榜单未匹配到这些英雄：${candidates.join("、")}。请检查名称后重试。` });
        return;
      }

      // 稳定的角色、边界和回答格式放在 system；本轮候选英雄与检索证据放在 user。
      // Ollama 原生聊天接口有 system/user 等消息角色；此处不依赖并非所有本地模型都支持的 developer 角色。
      const systemPrompt = `你是海克斯大乱斗红包局选角助手。推荐目标是局内尽可能打出高伤害。请按以下规则回答：
1. 用户已在上一阶段自己选定英雄；不要再推荐或比较候选英雄。
2. 界面会把英雄、海克斯和装备的名称、图标、数据卡单独展示。回答正文不要重复任何英雄/海克斯/装备名称，不要复述伤害、胜率、样本等数字，不要输出长名单。
3. Hexdata 的“优先拿”“谨慎拿”“精选装备”作为主要建议证据；海斗 PRO 的强化排名、登场率和三强化组合可作补充参考。区分两站字段，不要把登场率或胜率说成伤害量，也不要把历史统计说成因果。
4. Hexdata 没有 A+B 海克斯组合记录；不得声称存在已验证的海克斯联动、编造组合胜率或把装备套装当海克斯组合。
使用简体中文，最多 60 字，固定两行且每行一句：海克斯思路（优先参考“优先拿”，谨慎对待“谨慎拿”，注明暂无 A+B 组合统计）；装备思路（参考“精选装备”，注明页面没有提供购买顺序）。不使用 Markdown 列表或额外标题。`;
      const selectedDetail = context.heroDetails[0];
      const modelContext = {
        selectedHero: context.candidateHeroes[0]?.name,
        hexdata: selectedDetail?.advice ? {
          recommendedAugments: selectedDetail.advice.recommendedAugments,
          cautiousAugments: selectedDetail.advice.cautiousAugments,
          itemSets: selectedDetail.advice.itemSets,
        } : null,
        haidouPro: selectedDetail?.advice?.haidou ? {
          version: selectedDetail.advice.haidou.version,
          rarityTiers: selectedDetail.advice.haidou.tiers,
          threeAugmentCombinations: selectedDetail.advice.haidou.trios,
          source: selectedDetail.advice.haidou.source,
        } : null,
        userQuestion: input.question ?? "无",
      };
      const userPrompt = `请结合 Hexdata 与海斗 PRO 的数据，为已选英雄给简短建议。表格和组合统计会在界面另行展示，不要复述数字。海斗三强化组合样本可能有限。\n${JSON.stringify(modelContext)}`;
      const model = input.model || "qwen3.5:4b";
      const result = await ollamaRequest<OllamaChatResponse>("/api/chat", {
        model,
        stream: false,
        // Qwen3.5 在较长检索上下文下可能只返回 thinking；关闭推理过程，保留可展示的最终建议。
        think: false,
        options: { num_ctx: 8192, temperature: 0.1 },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      });
      const answer: AskResponse = {
        answer: result.message?.content?.trim() || "本地模型没有返回回答内容，请重试或换一个模型。",
        model,
        sources: context.sources,
        patch: context.patch,
        evidence: context.evidence,
        advice: context.advice,
      };
      sendJson(response, 200, answer);
    } catch (error) {
      sendJson(response, 502, { error: error instanceof Error ? error.message : "本次分析失败。" });
    }
    return;
  }

  sendJson(response, 404, { error: "找不到这个接口。" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`本地问答服务已启动：http://127.0.0.1:${port}`);
});
