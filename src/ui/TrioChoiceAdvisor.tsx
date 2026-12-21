import { useState } from "react";
import type { HaidouHeroData } from "../types";
import { DataIcon } from "./DataIcon";

/** 使用海斗公开的三强化样本对比本轮候选；页面没有直接伤害字段时只展示胜率代理。 */
export function TrioChoiceAdvisor({ data }: { data: HaidouHeroData }) {
  const [owned, setOwned] = useState<[string, string]>(["", ""]);
  const [offered, setOffered] = useState<[string, string, string]>(["", "", ""]);
  const augmentNames = [...new Set([
    ...data.tiers.flatMap((group) => group.augments.map((augment) => augment.name)),
    ...data.trios.flatMap((trio) => trio.augments.map((augment) => augment.name)),
  ])].sort((left, right) => left.localeCompare(right, "zh-CN"));
  const normalizeName = (value: string) => {
    const trimmed = value.trim();
    return augmentNames.find((name) => name.toLocaleLowerCase() === trimmed.toLocaleLowerCase()) ?? trimmed;
  };
  const updateOwned = (index: number, value: string) => setOwned((current) => current.map((name, itemIndex) => itemIndex === index ? value : name) as [string, string]);
  const updateOffered = (index: number, value: string) => setOffered((current) => current.map((name, itemIndex) => itemIndex === index ? value : name) as [string, string, string]);
  const duplicateOwned = Boolean(owned[0] && owned[0] === owned[1]);
  const invalidOwned = owned.filter((name) => name && !augmentNames.includes(name));
  const hasTwoOwned = owned.every((name) => name && augmentNames.includes(name)) && !duplicateOwned;
  const duplicateOffered = offered.filter(Boolean).some((name, index, allNames) => allNames.indexOf(name) !== index);

  const recommendations = [...new Set(offered.map((name) => normalizeName(name)).filter(Boolean))].map((name) => {
    const trio = hasTwoOwned
      ? data.trios.find((row) => {
        const actual = row.augments.map((augment) => augment.name).sort().join("\u0000");
        const expected = [...owned, name].sort().join("\u0000");
        return actual === expected;
      })
      : undefined;
    const individual = data.tiers.flatMap((group) => group.augments).find((augment) => augment.name === name);
    return { name, trio, individual };
  }).sort((left, right) => {
    if (left.trio && right.trio && left.trio.winrate != null && right.trio.winrate != null) return right.trio.winrate - left.trio.winrate;
    if (left.trio && left.trio.winrate != null) return -1;
    if (right.trio && right.trio.winrate != null) return 1;
    return (left.individual?.rank ?? Number.MAX_SAFE_INTEGER) - (right.individual?.rank ?? Number.MAX_SAFE_INTEGER);
  });

  return (
    <section className="trio-advisor" aria-labelledby="trio-advisor-title">
      <div className="trio-advisor-heading">
        <div><h5 id="trio-advisor-title">本局三选一 · 历史组合参考</h5><p>填已拿的两项和本轮三项候选，只查完全匹配的三强化组合。</p></div>
        <button type="button" className="text-button" onClick={() => { setOwned(["", ""]); setOffered(["", "", ""]); }}>清空</button>
      </div>
      <datalist id="haidou-augment-options">{augmentNames.map((name) => <option key={name} value={name} />)}</datalist>
      <div className="trio-advisor-fields">
        <fieldset>
          <legend>已拿的强化（两项）</legend>
          {owned.map((name, index) => (
            <label key={`owned-${index}`}>
              <span>第 {index + 1} 项</span>
              <input list="haidou-augment-options" value={name} onChange={(event) => updateOwned(index, event.target.value)} onBlur={(event) => updateOwned(index, normalizeName(event.target.value))} placeholder="输入或搜索" />
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>本轮候选（三项）</legend>
          {offered.map((name, index) => (
            <label key={`offered-${index}`}>
              <span>候选 {index + 1}</span>
              <input list="haidou-augment-options" value={name} onChange={(event) => updateOffered(index, event.target.value)} onBlur={(event) => updateOffered(index, normalizeName(event.target.value))} placeholder="输入或搜索" />
            </label>
          ))}
        </fieldset>
      </div>
      {duplicateOwned && <p className="trio-validation-warning">两项已拿强化不能重复，请检查输入。</p>}
      {invalidOwned.length > 0 && <p className="trio-validation-warning">已拿强化名称未匹配到本次读取的海克斯列表，请检查输入或查看来源页。</p>}
      {duplicateOffered && <p className="trio-validation-warning">候选项有重复名称，结果只保留一条。</p>}
      {recommendations.length ? (
        <div className="trio-choice-results">
          <p className="trio-choice-sort">先显示有精确组合记录的候选，按历史组合胜率排序；该排序不是伤害排名。</p>
          {recommendations.map(({ name, trio, individual }) => (
            <article className="trio-choice-card" key={name}>
              <DataIcon name={name} iconUrl={individual?.iconUrl ?? trio?.augments.find((augment) => augment.name === name)?.iconUrl} />
              <div className="trio-choice-copy"><strong>{name}</strong>
                {!augmentNames.includes(name) ? <span>未匹配到本次读取的强化列表；请检查名称或查看来源页面。</span>
                  : owned.includes(name) ? <span>该项已在已拿强化中，请检查候选输入。</span>
                    : trio ? <span>精确三强化样本：胜率 {trio.winrate == null ? "暂无" : `${trio.winrate}%`} · {trio.games?.toLocaleString() ?? "样本量未知"} 场 · 登场 {trio.pickRate == null ? "暂无" : `${trio.pickRate}%`}</span>
                      : hasTwoOwned ? <span>当前页面展示的组合中未找到{individual?.rank != null ? ` · 单项排名 #${individual.rank}` : ""}{individual?.pickRate != null ? ` · 登场 ${individual.pickRate}%` : ""}</span>
                    : <span>补全两项已拿强化后可查组合；{individual?.rank != null ? `单项排名 #${individual.rank}` : "单项排名暂无"}{individual?.pickRate != null ? ` · 登场 ${individual.pickRate}%` : ""}</span>}
              </div>
            </article>
          ))}
        </div>
      ) : <p className="data-empty">先填已拿的两项强化和本轮候选；尚未输入候选时不会显示比较结果。</p>}
      <p className="trio-advisor-note">数据来自海斗 PRO 当前页面展示并采集到的强化、组合列表，页面标注为世界服上传数据。未命中仅表示当前展示列表里没有精确记录。胜率和登场率不是伤害统计，也不代表因果。</p>
    </section>
  );
}
