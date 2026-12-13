# 变更记录

本文件记录本插件的发布内容。版本号遵循 `package.json` 的 `version`。

## v0.1.1（2026-12-13）

兼容升级。

### 变更

- 包名由 `@local/dsh-quality-workbench` 调整为 `dsh-quality-workbench`，并移除 `private`，可用于 npm 发布；Client 模块 id 与 bundle 配置同步更新。
- `engines.dsh` 上限由 `0.3.0` 放宽到 `0.4.0`，兼容 `>=0.2.2-rc.5 <0.4.0-0`（即 0.2.x 与 0.3.x）。
- README、DETAIL 与中英文 locale 的兼容性说明同步更新。
- 渲染冒烟测试改为从 `package.json` 读取模块 id，避免包名变更后误报。

## v0.1.0（2026-12-11）

初次发布。DSH 左侧栏的 AI 测试工作台：把测试任务整理成原生会话草稿；随包带 1 个可直接调用的 QA 技能与 1 个示例提示词模板，业务数据存插件自带的 SQLite。

### 包含

- **工作台**：任务编辑器 + 提示词模板下拉，「在对话中开始」写入当前工作区的新会话草稿（`append`，不覆盖已输入内容、不自动发送）；四张统计卡（可用技能 / 提示词模板 / 分组数据 / 最近发起）；三态技能开关（启用 / 仅手动 / 禁用，单条与全部切换，写入即对运行中的会话生效）；「推荐提示词」随机取 3 个模板，「使用」填入编辑器并选中模板绑定的技能；最近发起按任务去重保留最新 5 条。
- **技能库**：内置 `web-test-case-generator`；「新建卡片」把本地技能目录复制进 `skills/`、写入 `catalog.json` 并刷新 provider，无需重启即可调用；已安装卡片删除同时删 `skills/<name>/` 与目录条目；内置卡片删除只隐藏卡片并把技能移出会话目录，`skills/` 保留，可恢复。
- **提示词**：内置「测试总结报告」+ 自建卡片；关键词模糊匹配、分组筛选、查看与编辑（内置模板的修改存为覆盖）、导出/导入 JSON（`version: 2`，上限 8 MB，按 ID 合并）；内置模板可删除并恢复。
- **分组**：技能 / 提示词两类共用一份数据；创建时间倒序、每页 10 条（10/20/50 + 页码跳转）；名称同分类忽略大小写唯一（≤32 字），每组可存 ≤200 字说明；删除分组时内容回落到同分类「其他」，两个默认分组不可删。
- **交互**：所有下拉均为可输入检索的组合框（210px 高度上限、↑/↓、Enter/Esc、空结果提示）；自由文本显示「已用 / 上限」（标题 300、一句话说明 1000、正文 50000），超长粘贴按上限截断并提示；回到顶部按钮；文案随 DSH 中英文切换。
- **接口**：六条同源路由（`skills/import`、`skills/delete`、`skills/state`、`skill-cards`、`prompts`、`groups`）；写接口要求 `content-type: application/json` 与 `x-quality-workbench: 1`，并校验 `Origin` / `Sec-Fetch-Site`。
- **存储**：`data/quality-workbench.db`，六张表（`prompt_cards`、`prompt_overrides`、`groups`、`skill_cards`、`skill_states`、`hidden_builtins`）；仅最近发起列表留在浏览器 `localStorage`；首次加载新建库，不接管历史数据目录里的旧库。
- **兼容**：DeepSeek Harness `>=0.2.2-rc.5 <0.4.0-0`（`engines.dsh`）。

### 校验

- `tools/smoke-render.cjs` 38 个渲染场景通过。
- `tools/smoke-prompts.mjs` 6 项通过，含内置模板删除与恢复。
- `tools/smoke-skills.mjs` 4 项通过，含三态开关驱动 provider、内置卡片删除/恢复、内置技能加载、`catalog.json` 即时重读。
- 随包 `skills/catalog.json` 仅 1 条；包内不含 `data/` 目录。

### 限制

- 不执行测试、不读取会话内容，也不提供团队同步或后端存储。
- 导入技能会真实写入包内 `skills/`，需要该目录可写；Git/远程目录不支持；同名技能由 DSH 按 provider 优先级选择。
- 删除导入技能不可撤销；`.trash/` 不参与打包，也不会被注册为技能。
