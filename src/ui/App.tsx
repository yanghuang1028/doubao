import { useEffect, useState } from "react";
import type { AskResponse, AugmentRecommendation, CompareResponse, HaidouHeroData, HeroAdviceData, HeroChoice, HeroEvidence, ModelListResponse, RecommendedItemSet } from "../types";

/** 以 React 文本节点渲染有限的 Markdown 子集，不把模型内容当 HTML 执行。 */
function InlineMarkdown({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{parts.map((part, index) => part.startsWith("**") && part.endsWith("**")
    ? <strong key={index}>{part.slice(2, -2)}</strong>
    : <span key={index}>{part}</span>)}</>;
}

function MarkdownAnswer({ text }: { text: string }) {
  return (
    <div className="markdown-answer">
      {text.split(/\r?\n/).map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) return <div className="markdown-gap" key={index} />;
        const heading = line.match(/^#{1,3}\s+(.+)$/);
        if (heading) return <h3 key={index}><InlineMarkdown text={heading[1]} /></h3>;
        const bullet = line.match(/^(?:[-*•])\s+(.+)$/);
        if (bullet) return <p className="markdown-bullet" key={index}><span aria-hidden="true">•</span><InlineMarkdown text={bullet[1]} /></p>;
        const numbered = line.match(/^\d+[.)]\s+(.+)$/);
        if (numbered) return <p className="markdown-numbered" key={index}><InlineMarkdown text={line} /></p>;
        return <p key={index}><InlineMarkdown text={line} /></p>;
      })}
    </div>
  );
}

/** 伤害比较优先展示真实统计；缺失值保持为空态，不由胜率或模型推算填充。 */
function DataIcon({ name, iconUrl, className = "data-icon" }: { name: string; iconUrl: string | null | undefined; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`${className} ${iconUrl && !failed ? "has-image" : "icon-placeholder"}`} aria-hidden="true">
      {iconUrl && !failed
        ? <img src={iconUrl} alt="" onError={() => setFailed(true)} />
        : <span>{name.trim().slice(0, 1) || "?"}</span>}
    </span>
  );
}

function HeroIcon({ hero }: { hero: HeroEvidence }) {
  return <DataIcon name={hero.name} iconUrl={hero.iconUrl} className="hero-avatar" />;
}

/** 选定英雄后仅显示一张低透明度插画，作为整个页面的装饰背景。 */
function HeroBackdrop({ imageUrl }: { imageUrl: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!imageUrl || failed) return null;
  return (
    <div className="hero-backdrop" aria-hidden="true">
      <img src={imageUrl} alt="" onError={() => setFailed(true)} />
    </div>
  );
}

function AugmentEvidenceCard({ augment, cautious = false }: { augment: AugmentRecommendation; cautious?: boolean }) {
  return (
    <article className={`recommendation-evidence-card${cautious ? " cautious-card" : ""}`}>
      <DataIcon name={augment.name} iconUrl={augment.iconUrl} />
      <div className="recommendation-copy">
        <div className="recommendation-title"><strong>{augment.name}</strong>{augment.tag && <span>{augment.tag}</span>}</div>
        <div className="recommendation-metrics">
          {augment.winrate != null && <span>胜率 <strong>{augment.winrate}%</strong></span>}
          {augment.delta && <span>差值 <strong>{augment.delta}</strong></span>}
          {augment.sampleCount != null && <span>{augment.sampleCount.toLocaleString()} 场</span>}
        </div>
      </div>
    </article>
  );
}

function ItemSetCard({ itemSet }: { itemSet: RecommendedItemSet }) {
  return (
    <article className="item-set-card">
      <div className="item-icons" aria-label="该装备组合包含">
        {itemSet.items.map((item, index) => (
          <a className="item-icon-link" href={item.source} target="_blank" rel="noreferrer" title={item.name} key={`${item.name}-${index}`}>
            <DataIcon name={item.name} iconUrl={item.iconUrl} />
          </a>
        ))}
      </div>
      <div className="item-set-names">{itemSet.items.map((item) => item.name).join(" · ") || "装备名称未提供"}</div>
      <div className="recommendation-metrics">
        {itemSet.winrate != null && <span>胜率 <strong>{itemSet.winrate}%</strong></span>}
        {itemSet.pickRate != null && <span>选择率 <strong>{itemSet.pickRate}%</strong></span>}
        {itemSet.rating && <span>{itemSet.rating}</span>}
        {itemSet.sampleCount != null && <span>{itemSet.sampleCount.toLocaleString()} 场</span>}
      </div>
    </article>
  );
}

function StructuredAdvice({ advice, heroName }: { advice: HeroAdviceData | null | undefined; heroName: string }) {
  const recommended = advice?.recommendedAugments ?? [];
  const cautious = advice?.cautiousAugments ?? [];
  const itemSets = advice?.itemSets ?? [];
  const sourceUnavailable = !advice;

  return (
    <div className="structured-advice">
      <header className="structured-advice-header">
        <DataIcon name={heroName} iconUrl={advice?.heroIconUrl} className="hero-avatar" />
        <div><p className="eyebrow">HEXDATA DETAIL</p><h3>{heroName} · 可核验数据</h3></div>
        {advice?.source && <a href={advice.source} target="_blank" rel="noreferrer">详情页 ↗</a>}
      </header>
      <section className="advice-group">
        <h4>优先拿</h4>
        {recommended.length
          ? <div className="recommendation-grid">{recommended.map((augment, index) => <AugmentEvidenceCard key={`${augment.name}-${index}`} augment={augment} />)}</div>
          : <p className="data-empty">{sourceUnavailable ? "Hexdata 本次详情数据未能读取。" : "Hexdata 本次未提供可核验的优先海克斯数据。"}</p>}
      </section>
      <section className="advice-group">
        <h4>谨慎拿</h4>
        {cautious.length
          ? <div className="recommendation-grid">{cautious.map((augment, index) => <AugmentEvidenceCard key={`${augment.name}-${index}`} augment={augment} cautious />)}</div>
          : <p className="data-empty">{sourceUnavailable ? "Hexdata 本次详情数据未能读取。" : "Hexdata 本次未提供明确的谨慎选择海克斯记录。"}</p>}
      </section>
      <section className="advice-group">
        <h4>精选装备</h4>
        {itemSets.length
          ? <div className="item-set-grid">{itemSets.map((itemSet, index) => <ItemSetCard key={`${itemSet.items.map((item) => item.name).join("-")}-${index}`} itemSet={itemSet} />)}</div>
          : <p className="data-empty">{sourceUnavailable ? "Hexdata 本次详情数据未能读取。" : "Hexdata 本次未提供可核验的装备组合数据。"}</p>}
      </section>
      <p className="synergy-empty">当前 Hexdata 英雄详情页未发现 A+B 海克斯组合统计。装备三件套和英雄同队胜率不代表海克斯联动。</p>
    </div>
  );
}

/** 按海斗原站的稀有度表格展示登场率和排名，并单独列出真实三强化组合。 */
function HaidouTable({ data, loading, error }: { data: HaidouHeroData | null; loading: boolean; error: string }) {
  if (!data) return <div className="haidou-panel"><h4>海斗 PRO 强化数据</h4><p className="data-empty">{loading ? "正在读取海斗 PRO 当前英雄页…" : error || "等待读取海斗 PRO 英雄页。"}</p></div>;
  return (
    <div className="haidou-panel">
      <header className="haidou-header"><div><p className="eyebrow">HAIDOU PRO · {data.version ?? "当前页面"}</p><h4>强化表格</h4></div><a href={data.source} target="_blank" rel="noreferrer">查看原始数据 ↗</a></header>
      <p className="haidou-caption">数字为该英雄下排名与登场率；此表不代表伤害量或胜率。</p>
      <div className="haidou-tier-grid">
        {data.tiers.map((group) => (
          <section className="haidou-tier" key={group.rarity}>
            <h5>{group.rarity}</h5>
            {group.augments.map((augment) => (
              <div className="haidou-augment-row" key={`${group.rarity}-${augment.name}`}>
                <span className={`haidou-grade grade-${augment.tier.toLowerCase()}`}>{augment.tier || "—"}</span>
                <DataIcon name={augment.name} iconUrl={augment.iconUrl} />
                <strong title={augment.name}>{augment.name}</strong>
                <span className="haidou-rank">#{augment.rank ?? "—"} · {augment.pickRate == null ? "—" : `${augment.pickRate}%`}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <h5 className="trio-heading">三强化组合 <small>海斗页面标注为世界服上传数据</small></h5>
      {data.trios.length ? <div className="haidou-trios">{data.trios.map((trio, index) => (
        <article className="haidou-trio" key={`${index}-${trio.augments.map((item) => item.name).join("-")}`}>
          <div className="trio-augments">{trio.augments.map((augment) => <span className="trio-augment" key={augment.name}><DataIcon name={augment.name} iconUrl={augment.iconUrl} /><strong>{augment.name}</strong></span>)}</div>
          <div className="trio-stats"><strong>{trio.winrate == null ? "—" : `${trio.winrate}%`}</strong><span>胜率</span><span>{trio.games?.toLocaleString() ?? "—"} 场</span><span>登场 {trio.pickRate == null ? "—" : `${trio.pickRate}%`}</span></div>
        </article>
      ))}</div> : <p className="data-empty">该页面没有公开三强化组合记录。</p>}
      <p className="haidou-footnote">海斗 PRO 数据来自其公开英雄页；海斗关于页声明游戏数据来源于 aramgg 公开 API。可能与 Dtodo/aramgg 属于同一数据体系，不视为独立交叉验证。</p>
    </div>
  );
}

/** 选中英雄后在两个来源页签间切换，避免 Hexdata 与海斗卡片混排。 */
function HeroDataTabs({
  activeTab,
  onChange,
  advice,
  heroName,
  haidouData,
  haidouLoading,
  haidouError,
}: {
  activeTab: "hexdata" | "haidou";
  onChange: (tab: "hexdata" | "haidou") => void;
  advice: HeroAdviceData | null | undefined;
  heroName: string;
  haidouData: HaidouHeroData | null;
  haidouLoading: boolean;
  haidouError: string;
}) {
  return (
    <section className="hero-data-tabs" aria-label="英雄数据来源">
      <div className="data-tab-list" role="tablist" aria-label="数据来源">
        <button id="tab-hexdata" type="button" role="tab" aria-selected={activeTab === "hexdata"} aria-controls="panel-hexdata" className={activeTab === "hexdata" ? "is-active" : ""} onClick={() => onChange("hexdata")}>Hexdata · 推荐与装备</button>
        <button id="tab-haidou" type="button" role="tab" aria-selected={activeTab === "haidou"} aria-controls="panel-haidou" className={activeTab === "haidou" ? "is-active" : ""} onClick={() => onChange("haidou")}>海斗 PRO · 强化表</button>
      </div>
      {activeTab === "hexdata" ? (
        <div id="panel-hexdata" className="data-tab-panel" role="tabpanel" aria-labelledby="tab-hexdata">
          {advice ? <StructuredAdvice advice={advice} heroName={heroName} /> : <p className="data-empty">点击“生成海克斯与出装建议”后加载 Hexdata 的优先拿、谨慎拿和装备推荐。</p>}
        </div>
      ) : (
        <div id="panel-haidou" className="data-tab-panel" role="tabpanel" aria-labelledby="tab-haidou">
          <HaidouTable data={haidouData} loading={haidouLoading} error={haidouError} />
        </div>
      )}
    </section>
  );
}

export function App() {
  const [heroChoices, setHeroChoices] = useState<HeroChoice[]>([]);
  const [selectedHeroes, setSelectedHeroes] = useState<HeroChoice[]>([]);
  const [heroSearch, setHeroSearch] = useState("");
  const [question, setQuestion] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [status, setStatus] = useState("先选候选英雄，再比较 Hexdata 数据。");
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState("");
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [chosenHero, setChosenHero] = useState("");
  const [dataTab, setDataTab] = useState<"hexdata" | "haidou">("hexdata");
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [compareError, setCompareError] = useState("");
  const [askError, setAskError] = useState("");
  const [enemyInput, setEnemyInput] = useState("");
  const [dtodoConfigured, setDtodoConfigured] = useState(false);
  const [dtodoBusy, setDtodoBusy] = useState(false);
  const [dtodoError, setDtodoError] = useState("");
  const [dtodoResult, setDtodoResult] = useState<unknown>(null);
  const [dtodoSource, setDtodoSource] = useState("");
  const [haidouData, setHaidouData] = useState<HaidouHeroData | null>(null);
  const [haidouLoading, setHaidouLoading] = useState(false);
  const [haidouError, setHaidouError] = useState("");

  useEffect(() => {
    // 初始页面只读取本地候选清单，不连接 Ollama，保证数据比较阶段完全不触发模型服务。
    let active = true;
    fetch("/api/heroes")
      .then(async (response) => {
        const result = (await response.json()) as { heroes?: HeroChoice[]; error?: string };
        if (!response.ok) throw new Error(result.error || "读取英雄清单失败");
        return result;
      })
      .then((result) => active && setHeroChoices(result.heroes ?? []))
      .catch((error: Error) => active && setStatus(`读取英雄清单失败：${error.message}`));

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!chosenHero || !comparison) {
      setHaidouData(null);
      return;
    }
    const hero = comparison.evidence.find((item) => item.name === chosenHero);
    const championId = hero?.source.split("/").filter(Boolean).at(-1)?.match(/^\d+/)?.[0];
    if (!championId) return;
    let active = true;
    setHaidouLoading(true);
    setHaidouError("");
    setHaidouData(null);
    fetch(`/api/haidou/${championId}`)
      .then(async (response) => {
        const result = await response.json() as HaidouHeroData & { error?: string };
        if (!response.ok) throw new Error(result.error || "读取海斗数据失败。");
        return result;
      })
      .then((result) => active && setHaidouData(result))
      .catch((error: Error) => active && setHaidouError(error.message))
      .finally(() => active && setHaidouLoading(false));
    return () => { active = false; };
  }, [chosenHero, comparison]);

  useEffect(() => {
    fetch("/api/integrations").then((response) => response.json() as Promise<{ dtodoConfigured?: boolean }>)
      .then((result) => setDtodoConfigured(Boolean(result.dtodoConfigured))).catch(() => setDtodoConfigured(false));
  }, []);

  useEffect(() => {
    // 用户在比较结果里选定英雄后才读取模型清单；这仍只是元数据查询，不会运行推理。
    if (!comparison || !chosenHero || models.length > 0) return;
    let active = true;
    setModelLoading(true);
    fetch("/api/models")
      .then(async (response) => {
        const result = (await response.json()) as ModelListResponse & { error?: string };
        if (!response.ok) throw new Error(result.error || "连接 Ollama 失败");
        return result;
      })
      .then((result) => {
        if (!active) return;
        setModels(result.models);
        setModel(result.models[0] || "");
        if (!result.models.length) setModelError("Ollama 中还没有可用模型，请先启动并下载模型。");
      })
      .catch((error: Error) => active && setModelError(`Ollama 未连接：${error.message}`))
      .finally(() => active && setModelLoading(false));
    return () => {
      active = false;
    };
  }, [comparison, chosenHero, models.length]);

  function changeCandidates(next: HeroChoice[]) {
    // 任何候选变化都会让旧对比和旧建议失效，避免把不同候选的数据混在一起。
    setSelectedHeroes(next);
    setComparison(null);
    setChosenHero("");
    setAnswer(null);
    setDataTab("hexdata");
    setCompareError("");
    setAskError("");
  }

  async function compareHeroes() {
    if (!selectedHeroes.length) {
      setCompareError("请先选择至少一位候选英雄。");
      return;
    }
    setCompareBusy(true);
    setCompareError("");
    setComparison(null);
    setChosenHero("");
    setAnswer(null);
    setAskError("");
    try {
      // 阶段一只请求数据接口，不触发本地模型推理。
      const response = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidates: selectedHeroes.map((hero) => hero.name) }),
      });
      const result = (await response.json()) as CompareResponse & { error?: string };
      if (!response.ok) throw new Error(result.error || "候选数据比较失败");
      setComparison(result);
    } catch (error) {
      setCompareError(error instanceof Error ? error.message : "比较失败，请检查本地服务后重试。");
    } finally {
      setCompareBusy(false);
    }
  }

  async function askForBuild() {
    if (!chosenHero || !comparison) {
      setAskError("请先从对比结果中选择一位英雄。");
      return;
    }
    setAskBusy(true);
    setAskError("");
    setAnswer(null);
    try {
      // 阶段二只把用户单选的英雄交给 Ollama，问题可附带敌方阵容或当前选项。
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidates: [chosenHero], question, model }),
      });
      const result = (await response.json()) as AskResponse & { error?: string };
      if (!response.ok) throw new Error(result.error || "建议生成失败");
      setAnswer(result);
    } catch (error) {
      setAskError(error instanceof Error ? error.message : "建议生成失败，请检查模型连接后重试。");
    } finally {
      setAskBusy(false);
    }
  }

  async function requestDtodoAdvice(mode: "api" | "mcp") {
    if (!chosenHero) return;
    setDtodoBusy(true);
    setDtodoError("");
    setDtodoResult(null);
    setDtodoSource("");
    try {
      const tokens = enemyInput.split(/[\n,，、]+/).map((value) => value.trim()).filter(Boolean);
      const enemies = tokens.map((token) => heroChoices.find((hero) => [hero.name, ...hero.aliases].some((value) => value.toLocaleLowerCase() === token.toLocaleLowerCase())));
      if (!enemies.length) throw new Error("请至少填写一位敌方英雄，避免发送空阵容请求。");
      if (enemies.some((hero) => !hero)) throw new Error("敌方英雄未匹配，请使用英雄标准名或本地别名，每个英雄用逗号或换行分隔。");
      if (enemies.length > 5) throw new Error("敌方英雄最多填写 5 位。");
      const championId = Number(chosenHero === selectedEvidence?.name ? selectedEvidence.source.split("/").filter(Boolean).at(-1)?.match(/^\d+/)?.[0] : "");
      if (!championId) throw new Error("当前英雄 ID 未找到。");
      const enemyIds = enemies.map((hero) => Number(hero?.url.split("/").filter(Boolean).at(-1)?.match(/^\d+/)?.[0])).filter(Number.isFinite);
      const response = await fetch(mode === "api" ? "/api/dtodo/advise" : "/api/dtodo/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ championId, enemyChampions: enemyIds }),
      });
      const result = await response.json() as { data?: unknown; source?: string; error?: string };
      if (!response.ok) throw new Error(result.error || "Dtodo 实时建议请求失败。");
      setDtodoResult(result.data ?? result);
      setDtodoSource(result.source ?? "");
    } catch (error) {
      setDtodoError(error instanceof Error ? error.message : "Dtodo 实时建议请求失败。");
    } finally {
      setDtodoBusy(false);
    }
  }

  const normalizedSearch = heroSearch.trim().toLocaleLowerCase();
  const filteredHeroes = normalizedSearch
    ? heroChoices.filter((hero) => [hero.name, ...hero.aliases].some((value) => value.toLocaleLowerCase().includes(normalizedSearch))
      && !selectedHeroes.some((selected) => selected.url === hero.url)).slice(0, 8)
    : [];

  function addHero(hero: HeroChoice) {
    if (selectedHeroes.length >= 3 || selectedHeroes.some((selected) => selected.url === hero.url)) return;
    changeCandidates([...selectedHeroes, hero]);
    setHeroSearch("");
  }

  const selectedEvidence = comparison?.evidence.find((hero) => hero.name === chosenHero);
  const backgroundUrl = selectedEvidence?.splashUrl ?? answer?.advice?.heroSplashUrl;

  return (
    <main className="page-shell">
      {chosenHero && <HeroBackdrop imageUrl={backgroundUrl} />}
      <header className="page-header">
        <p className="eyebrow">HEXTECH MAYHEM · PERSONAL ASSISTANT</p>
        <h1>海斗红包局助手</h1>
        <p className="subtitle">先对比候选英雄的实际表现，再为选中的英雄分析海克斯与装备。</p>
      </header>

      <section className="panel selection-panel">
        <div className="section-heading">
          <div><p className="eyebrow">第一步 · 数据对比</p><h2>选择候选英雄</h2></div>
          <span className="step-count">最多 3 位</span>
        </div>
        <label className="field-label" htmlFor="candidate-heroes">搜索英雄名或别名</label>
        <div className="hero-multiselect">
          <div className="selected-heroes" aria-live="polite">
            {selectedHeroes.map((hero) => (
              <span className="hero-chip" key={hero.url}>{hero.name}
                  <button type="button" aria-label={`移除${hero.name}`} disabled={compareBusy || askBusy} onClick={() => changeCandidates(selectedHeroes.filter((item) => item.url !== hero.url))}>×</button>
              </span>
            ))}
            <input
              id="candidate-heroes"
              value={heroSearch}
              onChange={(event) => setHeroSearch(event.target.value)}
              placeholder={selectedHeroes.length >= 3 ? "已达到 3 位上限" : "例如：狮子狗、亚索"}
              disabled={selectedHeroes.length >= 3 || heroChoices.length === 0 || compareBusy || askBusy}
              autoComplete="off"
              role="combobox"
              aria-expanded={filteredHeroes.length > 0}
              aria-controls="hero-options"
            />
          </div>
          {filteredHeroes.length > 0 && (
            <ul className="hero-options" id="hero-options" role="listbox" aria-label="英雄搜索结果">
              {filteredHeroes.map((hero) => <li key={hero.url}><button type="button" role="option" disabled={compareBusy || askBusy} onClick={() => addHero(hero)}><span>{hero.name}</span><small>{hero.aliases.join(" / ")}</small></button></li>)}
            </ul>
          )}
        </div>
        <div className="action-row">
          <button className="primary-button" type="button" onClick={compareHeroes} disabled={compareBusy || askBusy || !selectedHeroes.length}>
            {compareBusy ? "正在读取 Hexdata…" : "比较数据"}
          </button>
          <span className="status-line" role="status">{status}</span>
        </div>
        {compareError && <p className="inline-error" role="alert">{compareError}</p>}
      </section>

      {comparison && (
        <section className="panel comparison-panel" aria-labelledby="comparison-title">
          <div className="section-heading results-heading">
            <div><p className="eyebrow">HEXDATA · {comparison.patch}</p><h2 id="comparison-title">候选表现</h2></div>
            <button className="text-button" type="button" disabled={compareBusy || askBusy} onClick={() => changeCandidates(selectedHeroes)}>更换候选</button>
          </div>
          <p className="section-hint">按场均伤害优先参考；单选一位英雄后，再生成专属建议。</p>
          <div className="comparison-list">
            {comparison.evidence.map((rawHero) => {
              const hero = rawHero;
              const isChosen = chosenHero === hero.name;
              return (
                <button className={`comparison-card${isChosen ? " is-chosen" : ""}`} type="button" key={hero.name} disabled={compareBusy || askBusy} onClick={() => { setChosenHero(hero.name); setAnswer(null); setAskError(""); }} aria-pressed={isChosen}>
                  <span className="comparison-hero"><HeroIcon hero={hero} /><strong>{hero.name}</strong><span className="choice-indicator" aria-hidden="true">{isChosen ? "已选" : "选择"}</span></span>
                  <span className="comparison-stats">
                    <span className="stat-cell stat-primary"><small>场均伤害</small><strong>{hero.damage?.averageDamage?.toLocaleString() ?? "暂无数据"}</strong><em>{hero.damage?.averageDamageRank ? `第 ${hero.damage.averageDamageRank} / ${hero.damage.rankedHeroCount ?? "—"}` : "暂无排名"}</em></span>
                    <span className="stat-cell"><small>团队伤害占比</small><strong>{hero.damage?.teamDamageShare == null ? "暂无数据" : `${hero.damage.teamDamageShare}%`}</strong><em>{hero.damage?.teamDamageShareRank ? `第 ${hero.damage.teamDamageShareRank} / ${hero.damage.rankedHeroCount ?? "—"}` : "暂无排名"}</em></span>
                    <span className="stat-cell"><small>胜率 · 背景参考</small><strong>{hero.winrate == null ? "暂无数据" : `${hero.winrate}%`}</strong><em>{hero.samples == null ? "样本量未知" : `${hero.samples.toLocaleString()} 场`}</em></span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {comparison && (
        <section className="panel recommendation-panel">
          <div className="section-heading">
            <div><p className="eyebrow">第二步 · 专属建议</p><h2>{selectedEvidence ? `分析 ${selectedEvidence.name}` : "选择一位英雄继续"}</h2></div>
            {models.length > 0 && <label className="model-picker"><span>本地模型</span><select value={model} onChange={(event) => setModel(event.target.value)}><option value="">选择模型</option>{models.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>}
          </div>
          {selectedEvidence ? <div className="selected-summary"><HeroIcon hero={selectedEvidence} /><div><strong>{selectedEvidence.name}</strong><small>场均伤害 {selectedEvidence.damage?.averageDamage?.toLocaleString() ?? "暂无数据"} · 团队伤害占比 {selectedEvidence.damage?.teamDamageShare == null ? "暂无数据" : `${selectedEvidence.damage.teamDamageShare}%`}</small></div></div> : <p className="section-hint">先在上方候选卡片中单选英雄。</p>}
          {selectedEvidence && <HeroDataTabs activeTab={dataTab} onChange={setDataTab} advice={answer?.advice} heroName={chosenHero} haidouData={haidouData} haidouLoading={haidouLoading} haidouError={haidouError} />}
          {selectedEvidence && <section className="dtodo-panel">
            <div className="dtodo-heading"><div><p className="eyebrow">DTODO · MATCH DECISION</p><h3>局内实时决策测试</h3></div><span className={dtodoConfigured ? "integration-ready" : "integration-missing"}>{dtodoConfigured ? "API Key 已配置" : "等待 API Key"}</span></div>
            <p className="dtodo-hint">当前采用手动录入阵容；暂未接入客户端实时对局捕获。每次调用 Dtodo 决策接口会消耗 3 credits。</p>
            <label className="field-label" htmlFor="enemy-team">敌方英雄（最多 5 位，逗号或换行分隔）</label>
            <textarea id="enemy-team" value={enemyInput} onChange={(event) => setEnemyInput(event.target.value)} placeholder="例如：盖伦，拉克丝，薇恩" rows={2} />
            <div className="action-row"><button className="secondary-button" type="button" onClick={() => requestDtodoAdvice("api")} disabled={dtodoBusy || !chosenHero}>{dtodoBusy ? "请求 Dtodo…" : "REST API 决策"}</button><button className="secondary-button" type="button" onClick={() => requestDtodoAdvice("mcp")} disabled={dtodoBusy || !chosenHero}>{dtodoBusy ? "请求 Dtodo…" : "MCP Server 决策"}</button>{!dtodoConfigured && <span className="status-line">配置本地 DTODO_API_KEY 后可用。</span>}</div>
            {dtodoError && <p className="inline-error" role="alert">{dtodoError}</p>}
            {dtodoResult !== null ? <><pre className="dtodo-result">{JSON.stringify(dtodoResult, null, 2) ?? ""}</pre>{dtodoSource && <p className="dtodo-hint">来源：{dtodoSource.includes("/mcp") ? "Dtodo MCP Server" : "Dtodo REST API"}</p>}</> : null}
          </section>}
          <label className="field-label" htmlFor="extra-context">补充信息（可选）</label>
          <textarea id="extra-context" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="例如对手阵容、当前海克斯选项或想追问的问题" rows={2} />
          <div className="action-row">
            <button className="primary-button" type="button" onClick={askForBuild} disabled={askBusy || !chosenHero || !models.length}>
              {askBusy ? "正在生成建议…" : "生成海克斯与出装建议"}
            </button>
            {!models.length && <span className="status-line">{modelLoading ? "正在读取本地模型清单…" : modelError || "选定英雄后读取本地模型清单。"}</span>}
          </div>
          {askError && <p className="inline-error" role="alert">{askError}</p>}
          {answer && (
            <div className="advice-result">
              <div className="advice-heading"><h3>分析结果</h3><span>{answer.model}</span></div>
              {answer.answer.trim()
                ? <MarkdownAnswer text={answer.answer} />
                : <p className="data-empty" role="status">模型没有返回文字建议，以上 Hexdata 结构化数据仍可参考。</p>}
            </div>
          )}
        </section>
      )}

      <footer className="note-panel"><strong>数据口径</strong><p>场均伤害为主要比较指标，团队伤害占比作为辅助，胜率仅作背景参考。缺失字段会显示“暂无数据”，不会使用胜率或模型推断补值。</p><a href="https://hexdata.com.cn/methodology" target="_blank" rel="noreferrer">查看 Hexdata 统计方法 ↗</a></footer>
    </main>
  );
}
