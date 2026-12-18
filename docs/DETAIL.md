# AI 测试台（初始包）

AI 测试台（`dsh-quality-workbench`）把测试任务整理成 DSH 原生会话草稿：不执行测试，也不读取会话内容。

## 界面

五个视图：工作台、技能库、提示词、分组、指南。文案随 DSH 中英文切换，颜色只取 `--dsw-alias-*` 主题变量。

- **工作台**：任务编辑器 + 提示词模板下拉，「在对话中开始」经 `uiWorkspace.startSession()` 把任务写入当前工作区的新会话草稿（`whenDraftExists: 'append'`，不自动发送，沿用工作区默认预设与模型）。四张统计卡：可用技能、提示词模板、分组数据、最近发起；技能开关卡列出本包注册的每个技能，三态「启用 / 仅手动 / 禁用」，单条或批量切换后 `invalidate()` 立即对运行中的会话生效；右侧「推荐提示词」每次随机取 3 个模板，「使用」填入编辑器并选中模板绑定的技能。最近发起按任务去重保留最新 5 条，只存浏览器 `localStorage`。
- **技能库**：内置 `web-test-case-generator`，其余为自建或导入的卡片。删除自建卡片只删卡片；已安装卡片还会删 `skills/<name>/` 与 `catalog.json` 条目；内置卡片只隐藏卡片并把技能移出会话目录，`skills/` 不动，技能库出现「已删除的内置技能 · 恢复」。
- **提示词**：内置「测试总结报告」+ 自建卡片；关键词模糊匹配、分组筛选、查看编辑、导出导入。内置模板同样可删除（隐藏，可恢复），「已删除的内置模板 · 恢复」在同一页。
- **分组**：技能 / 提示词两类共用一份数据，按创建时间倒序、每页 10 条（10/20/50、页码跳转）；名称在同一分类内忽略大小写唯一（≤32 字），每组可存 ≤200 字的说明；删除时把绑定内容迁到同分类「其他」，两个默认分组不可删。
- **指南**：四步工作流、任务描述的构成要素、示例开场与边界说明。

所有下拉都是可输入检索的组合框（210px 高度上限、↑/↓、Enter/Esc、空结果提示）；自由文本输入显示「已用 / 上限」（标题 300、一句话说明 1000、提示词正文 50000），超长粘贴会按上限截断并提示。

## 数据与存储

SQLite 在插件目录的 `data/quality-workbench.db`：`QUALITY_WORKBENCH_DB` 可指定其它文件，安装目录不可写时回落到 `~/.dsh/storages/quality-workbench/`（设置了 `DSH_HOME` 时在其下）。初始包只按当前代码新建数据库，不导入旧版本留下的库。数据库是插件级数据，备份复制整个文件即可；删除它会清空所有自定义内容，内置提示词与内置技能仍在包里。

| 表 | 内容 |
| --- | --- |
| `prompt_cards` | 自建提示词卡片：`id`、`title`、`description`、`prompt`、`skill_id`、`group_id`、`created_at`、`updated_at` |
| `prompt_overrides` | 内置模板的本地覆盖，主键为模板 id |
| `groups` | 分组：`id`、`kind`（`skill` / `prompt`）、`name`、`name_key`、`descr`、`created_at` |
| `skill_cards` | 技能卡片，含 `installed`、`skill_dir` |
| `skill_states` | 每个技能的三态开关 |
| `hidden_builtins` | 被删除的内置技能/模板：`kind`、`ref`、`prev_state`（恢复时还原的开关状态） |

首次打开只写入两个默认分组「其他（技能）」「其他（提示词）」。提示词导出为 JSON：`format`、`version`（2）、`exportedAt`、`counts`、`groups`（含 `descr`）、`templates`（生效快照，带 `edited` 标记）、`custom`、`overrides`；提示词页可按当前关键词与分组筛选后导出筛选结果（只含可见项及其模板覆盖、被引用的分组，文件名带 `-filtered`）。导入按 ID 合并，上限 8 MB，结构错误会提示并放弃；文件内 `kind: prompt` 的分组本地没有时自动创建（同名分组复用；id 被占用时重新分配并重映射），卡片与模板覆盖随分组归属导入，找不到的分组回落「其他」；技能分组不导入。

## 接口

六条同源路由，前缀 `/quality-workbench/api/`：

- `skills/import`、`skills/delete` — 导入 / 删除技能目录；
- `skills/state` — 读写三态开关；
- `skill-cards` — 技能卡片读写、隐藏与恢复内置卡片；
- `prompts` — 提示词卡片、模板覆盖、内置模板隐藏与恢复；
- `groups` — 分组读写。

写接口要求 `content-type: application/json` 与 `x-quality-workbench: 1`，并校验 `Origin` / `Sec-Fetch-Site`；读接口同样是同源要求。

## 导入与删除技能

「新建卡片」的「Skill 目录」可手填绝对路径，或用「浏览…」调 `uiWorkspace.pickDirectory()`。保存时 Host：校验路径存在、是目录、不在 `skills/` 内并读取 `SKILL.md`；技能名取 frontmatter 的 `name`（缺省用目录名，只允许字母数字点下划线连字符，≤64）；同名拒绝覆盖；整个目录递归复制到 `skills/<name>/`；追加 `catalog.json` 条目并 `invalidate()`；页面生成带「已安装」的卡片。

删除已安装卡片调用 `POST skills/delete`：内置技能拒绝（`bundled-skill`）；目标限制在 `skills/<name>/`，拒绝符号链接、非目录与越界路径；先把目录移到 `.trash/` 作备份，再从 `catalog.json` 移除（写回失败则回滚），成功后清理备份并 `invalidate()`。删除不可撤销；`.trash/` 不参与打包，也不会被注册为技能。

## 初始包说明（v0.1.2）

只带示例数据：1 个内置技能 `web-test-case-generator`、1 个示例提示词模板「测试总结报告」、2 个默认分组，不含本机卡片、导入技能或数据库文件。包名 `dsh-quality-workbench`、bundle 挂载 id `dsh-quality-workbench-host`、同源路由前缀 `/quality-workbench/api/*` 与 `localStorage` 前缀 `dsh-quality-workbench:v2:` 都是固定的，同一个 profile 里只应存在一份该插件。

## 限制与兼容性

- 本版本不执行测试、不读取会话内容，也不提供团队同步或后端存储；删除内置内容只写一条 `hidden_builtins` 记录，随时可恢复。
- 导入技能会真实写入包内 `skills/`，需要该目录可写；同名技能被拒绝，Git/远程目录不支持；多个包注册同名技能时由 DSH 按 provider 优先级选择，本包为 bundled 源（rank 600）。
- 不限制 DeepSeek Harness 版本（不声明 `engines.dsh`，也没有 DSH 的 `peerDependencies`），不会因版本被拒绝安装或激活。Client 半使用 `main` 与 `sidebar.panellist` Slot；Host 半使用 `ctx.skills` 与 `ctx.webServer`，缺少 `webServer` 时只有导入/删除接口不可用；数据库不可用时页面退化为只读的本地数据；打开会话依赖 `uiWorkspace.startSession`，失败会提示而不是静默。
