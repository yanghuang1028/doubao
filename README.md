# doubao

# 海斗红包局助手

个人使用的 React + TypeScript 本地问答原型。先用 Hexdata 纯数据比较最多三位候选英雄（场均伤害、团队伤害占比和胜率），由用户选定一位后，再调用本地 Ollama / Qwen 分析海克斯和出装。英雄头像使用本地静态 ID 映射，海克斯、装备及英雄插画从对应公开页面取图。

## 运行

1. 启动 Ollama，并确认已有 Qwen 模型可用。
2. 在项目目录运行 `npm install`，首次安装依赖时需要联网。
3. 运行 `npm run dev`，打开 Vite 输出的本地地址。

本地排行榜知识快照缓存 30 分钟。比较候选时不调用 Ollama；进入建议阶段后只读取选中英雄的公开详情页，不抓取整站赛后表现数据。推荐以场均伤害为主、团队伤害占比为辅，胜率只作背景参考。Hexdata 当前详情页未发现 A+B 海克斯组合统计，因此不展示虚构的海克斯联动数据。

建议阶段会额外读取海斗 PRO 当前英雄详情页，展示按白银/黄金/棱彩分组的强化排名、登场率和三强化组合样本。海斗 PRO 关于页声明其游戏数据来自 aramgg 公开 API；它与 Dtodo/aramgg 可能同源，不视为独立交叉验证。Hexdata 仍作为独立来源显示。


Dtodo 实时决策需要开发者 API Key：复制 `.env.example` 为 `.env`，填写 `DTODO_API_KEY=hx_live_...` 后重启服务。界面可手动填写敌方英雄，并分别试用 REST `/advise` 与鉴权 MCP `recommend_match_decision`；两者每次决策调用消耗 3 credits。当前没有接入 League Client 游戏内状态捕获。请勿提交 `.env`。


候选英雄通过可搜索的多选框添加，最多选择 3 位；搜索支持英雄标准名和常见别名。别名保存在 `data/hero-aliases.json`，按 Hexdata 英雄 URL slug 对应，例如 `107-rengar` 对应雷恩加尔，可直接编辑数组维护别名。

## 检查

- `npm run lint`
- `npx tsc --noEmit`
- `npm run build`
