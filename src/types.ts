/** 单条 Hexdata 统计记录；缺失指标用 null 表示，不用 0 代替未知值。 */
export interface KnowledgeEntry {
  name: string;
  url: string;
  row: string;
  winrate: number | null;
  score: number | null;
  samples: number | null;
}

/** 从单个英雄详情页的可见“赛后表现”区提取的伤害统计。 */
export interface HeroDamageStats {
  averageDamage: number | null;
  averageDamageRank: number | null;
  teamDamageShare: number | null;
  teamDamageShareRank: number | null;
  rankedHeroCount: number | null;
}

/** 按场均伤害排名计算的项目内分档，不沿用 Hexdata 的胜率层级。 */
export interface HeroEvidence {
  name: string;
  iconUrl?: string;
  splashUrl?: string;
  winrate: number | null;
  samples: number | null;
  damage: HeroDamageStats | null;
  damageTier: "T1" | "T2" | "T3" | "T4" | "T5" | null;
  source: string;
  damageUnavailableReason?: string;
}

/** 阶段一只返回 Hexdata 候选数据，不调用语言模型。 */
export interface CompareResponse {
  patch: string;
  sources: string[];
  evidence: HeroEvidence[];
}

/** Hexdata 单个英雄详情页里的海克斯数据，包含明确的推荐/谨慎分类。 */
export interface AugmentRecommendation {
  name: string;
  iconUrl: string | null;
  source: string;
  tag: string | null;
  sampleCount: number | null;
  winrate: number | null;
  delta: string | null;
}

/** Hexdata 展示的一套装备组合；每件装备的图标和详情链接均来自页面。 */
export interface RecommendedItemSet {
  items: Array<{ name: string; iconUrl: string | null; source: string }>;
  sampleCount: number | null;
  winrate: number | null;
  pickRate: number | null;
  rating: string | null;
}

/** 阶段二可核验的站点推荐数据；模型建议与这些统计分开呈现。 */
export interface HeroAdviceData {
  heroIconUrl: string | null;
  heroSplashUrl: string | null;
  recommendedAugments: AugmentRecommendation[];
  cautiousAugments: AugmentRecommendation[];
  itemSets: RecommendedItemSet[];
  haidou: HaidouHeroData | null;
  source: string;
}

/** 海斗 PRO 的强化表现与三强化组合；数据按原站字段展示，不换算为胜率建议。 */
export interface HaidouHeroData {
  version: string | null;
  tiers: Array<{
    rarity: string;
    augments: Array<{ name: string; tier: string; rank: number | null; pickRate: number | null; iconUrl: string | null }>;
  }>;
  trios: Array<{ augments: Array<{ name: string; iconUrl: string | null }>; games: number | null; winrate: number | null; pickRate: number | null }>;
  source: string;
}

/** 一张榜单或详情页被清洗后的统一结构。 */
export interface KnowledgePage {
  title: string;
  summary: string;
  entries: KnowledgeEntry[];
  content: string;
  source: string;
}

/** 本地缓存的知识快照，包含更新时间和各类榜单数据。 */
export interface KnowledgeBase {
  schemaVersion: number;
  fetchedAt: number;
  pages: {
    heroes: KnowledgePage;
    augments: KnowledgePage;
    items: KnowledgePage;
  };
}

/** 前端展示的 Ollama 模型名称列表。 */
export interface ModelListResponse {
  models: string[];
}

/** 多选框使用的标准英雄项；别名仅用于搜索，提交时始终使用标准名称。 */
export interface HeroChoice {
  name: string;
  url: string;
  iconUrl?: string;
  aliases: string[];
}

/** 模型回答及其使用的模型、版本和来源页面。 */
export interface AskResponse {
  answer: string;
  model: string;
  sources: string[];
  patch: string;
  evidence: HeroEvidence[];
  advice: HeroAdviceData | null;
}
