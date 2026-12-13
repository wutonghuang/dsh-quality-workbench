# dsh-quality-workbench · AI 测试台（初始包）

AI 测试台是 DSH 左侧栏里的 AI 测试入口：它不执行测试，只把「用哪个 QA 技能、要测什么、上下文是什么」整理成任务，填入一个新的原生会话草稿。

**兼容性**：需要 DeepSeek Harness `>=0.2.2-rc.5 <0.4.0-0`（`package.json` 的 `engines.dsh`，即 0.2.2-rc.5 起、0.4.0 之前的 0.2.x 与 0.3.x），区间外安装/激活会被拒绝。

> **初始包（v0.1.0）**：只带示例数据（1 个内置技能、1 个示例提示词模板、2 个默认分组），不含本机卡片、导入技能或数据库文件；首次加载按当前代码新建数据库，不接管历史数据目录里的旧库。包名固定为 `dsh-quality-workbench`，同一个 profile 里只应存在一份该插件。

## 功能

- **工作台**：任务编辑器 + 提示词模板下拉，「在对话中开始」写入新会话草稿；四张统计卡（可用技能 / 提示词模板 / 分组数据 / 最近发起）、三态技能开关卡（启用 / 仅手动 / 禁用，可单条或批量）和右侧「推荐提示词」（随机 3 个模板，点「使用」填入编辑器）。
- **技能库**：随包 1 个内置技能 `web-test-case-generator`；「新建卡片」可把本地技能目录复制进 `skills/` 并注册，无需重启。删除卡片时自建卡片连技能文件一起删；内置卡片只隐藏并把技能移出会话目录，可一键恢复。
- **提示词**：1 个内置示例模板「测试总结报告」，可增删改、按分组筛选、导出/导入 JSON；内置模板也能删除并恢复。
- **分组**：技能 / 提示词两类分组共用一份数据，按创建时间倒序 + 分页（10/20/50、页码跳转）；删除分组时内容回落到同分类的「其他」，两个「其他」不可删。
- **指南**：四步工作流与写法提示。页面所有下拉都是可输入检索的组合框。

业务数据都在插件自带的 SQLite（`data/quality-workbench.db`），只有最近发起列表留在浏览器 `localStorage`。

## 安装

把本目录作为 bundle 装入 DSH（**Plugins > Add plugin**，或 `plugin_manager` 的 `install_bundle`）。

## 文件

- `host.js` / `client.js` — Host 半（技能注册、六条同源接口、SQLite 存储）与 Client 半（侧栏入口、面板与各视图）。
- `data/quality-workbench.db` — 插件数据；`QUALITY_WORKBENCH_DB` 可改路径，安装目录不可写时回落到 DSH 存储目录；初始包只新建库、不导入旧库；`data/` 不参与打包。
- `skills/`、`catalog.json` — 内置技能与目录元数据。
- `locale/*.json`、`cordis.patch.yml`、`docs/DETAIL.md` — 插件元数据、bundle 行与详情文档。
- `tools/smoke-*.cjs|*.mjs` — 渲染、SQLite、技能 provider 三套冒烟测试（仓库内开发用，不随 npm 包发布）。

界面细节、数据库表、接口与限制见 [docs/DETAIL.md](docs/DETAIL.md)，发布内容见 [CHANGELOG.md](CHANGELOG.md)。
