window.__ModuleLoader__.load({
  id: 'dsh-quality-workbench',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;

    const NS = 'dsh-quality-workbench';
    const PANEL_ID = 'dsh-quality-workbench';
    const STORAGE_PREFIX = 'dsh-quality-workbench:v2:';
    const RECENT_LIMIT = 5;
const GROUP_PAGE_SIZE = 10;
const GROUP_PAGE_SIZES = [10, 20, 50];

    /**
     * The native directory picker, installed by `apply` when `uiWorkspace` is
     * available. The wrapper keeps a stable identity for the dialog.
     */
    let directoryPicker = null;
    async function pickDirectoryFromHost() {
      if (directoryPicker === null) return null;
      try {
        return await directoryPicker();
      } catch (error) {
        return null;
      }
    }

    /* ------------------------------------------------------------------ */
    /* QA skills and prompt templates                                      */
    /* ------------------------------------------------------------------ */

/**
 * Length limits for the free-text fields. They mirror the Host validation in
 * `host.js` (title 300, description 1000, prompt 50000), so the page never
 * silently drops text the database would have accepted.
 */
const LIMITS = {
  title: 300,
  desc: 1000,
  prompt: 50000,
  cardName: 60,
  groupName: 32,
  groupDescr: 200,
};

    /** Icons for the seeded groups; user-created groups fall back to a folder. */
    const GROUP_ICONS = {
      '准备': 'doc',
      '用例': 'layers',
      '接口': 'braces',
      '自动化': 'terminal',
      '数据': 'database',
      '评审': 'check',
      '性能': 'chart',
      '安全': 'shield',
      'AI 质量': 'spark',
      '顾问': 'user',
      plan: 'doc',
      case: 'layers',
      defect: 'bug',
      api: 'braces',
      report: 'chart',
      other: 'folder',
      'skill-other': 'folder',
    };


    /** Group kinds: skill cards are labelled by `skill` groups, prompts by `prompt` groups. */
    const GROUP_KINDS = ['skill', 'prompt'];

    /** Default group per kind; both are protected from deletion. */
    const FALLBACK_GROUPS = { skill: 'skill-other', prompt: 'other' };

    /**
     * Taxonomy used until the Host group list arrives, and as the offline
     * fallback when the local database is unavailable. It mirrors what the Host
     * seeds on first run: one 其他 per kind.
     */
    const DEFAULT_GROUPS = [
      { id: 'skill-other', kind: 'skill', name: '其他', descr: '', createdAt: '' },
      { id: 'other', kind: 'prompt', name: '其他', descr: '', createdAt: '' },
    ];

    function groupIcon(id) {
      return GROUP_ICONS[id] || 'folder';
    }

    /** Coerce any stored value to a known kind. */
    function groupKind(value) {
      return value === 'skill' ? 'skill' : 'prompt';
    }

    /** Groups of one kind, in display order. */
    function groupsOfKind(groups, kind) {
      return (Array.isArray(groups) ? groups : []).filter((group) => group && group.kind === kind);
    }

    /** Find one group by id, restricted to its kind when a kind is given. */
    function findGroup(value, groups, kind) {
      const id = typeof value === 'string' ? value.trim() : '';
      if (id === '') return null;
      const wanted = kind ? groupKind(kind) : null;
      return (Array.isArray(groups) ? groups : [])
        .find((group) => group && group.id === id && (!wanted || group.kind === wanted)) || null;
    }

    /** Map a stored group value onto an existing group of the same kind. */
    function resolveGroupId(value, groups, kind = 'prompt') {
      const found = findGroup(value, groups, kind);
      return found ? found.id : FALLBACK_GROUPS[groupKind(kind)];
    }

    /** Display name of a group value, resolved through the live taxonomy. */
    function groupLabel(value, groups, kind = 'prompt') {
      const found = findGroup(value, groups, kind)
        || findGroup(FALLBACK_GROUPS[groupKind(kind)], groups, kind);
      return found ? found.name : '其他';
    }

    /**
     * One flat list ordered by creation time, newest first. Kinds are no longer
     * gathered together: the table is a single running list, and a default group
     * ends up last on its own because it is the oldest row of its kind.
     */
    function sortGroups(list) {
      return list.slice().sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
        || String(right.id).localeCompare(String(left.id)));
    }

    /** Normalise a group list coming from the Host. */
    function readGroups(data) {
      const list = data && Array.isArray(data.groups) ? data.groups : [];
      const groups = list
        .filter((group) => group && typeof group.id === 'string' && typeof group.name === 'string')
        .map((group) => ({
          id: group.id,
          kind: groupKind(group.kind),
          name: group.name,
          descr: typeof group.descr === 'string' ? group.descr : '',
          createdAt: String(group.createdAt || ''),
        }));
      for (const group of DEFAULT_GROUPS) {
        if (!groups.some((item) => item.id === group.id)) groups.push({ ...group });
      }
      return sortGroups(groups);
    }

    const QA_SKILLS = [
      {
        id: 'web-test-case-generator',
        name: 'web-test-case-generator',
        title: '用例编写（Web）',
        category: '用例',
        icon: 'layers',
        tone: 'success',
        summary: '根据 Web 功能描述或需求，生成覆盖功能与安全场景的 .xlsx 测试用例表。',
        triggers: ['用例编写', 'Web 用例', '功能测试', 'xlsx'],
        prompt: '请使用 web-test-case-generator 技能，根据下面的 Web 功能描述生成测试用例，并输出为 .xlsx 用例表。\n\n功能 / 需求：\n【粘贴功能描述、页面地址或需求文档】\n\n要求：覆盖主流程、异常、边界、权限与安全场景；标注优先级与前置条件；保证功能点 100% 覆盖。',
      },
    ];

    /**
     * Built-in prompt templates. The package ships one example — the test
     * summary report — and every other workflow is a local card the user adds
     * by hand or imports from an exported JSON file.
     */
    const TEMPLATES = [
      {
        id: 'test-summary-report',
        title: '测试总结报告',
        desc: '汇总测试范围、执行数据、缺陷分布和上线风险，形成可直接发出的结论。',
        skillId: '',
        group: 'report',
        prompt: [
          '请根据下面的测试数据，生成一份可直接发给项目组的测试总结报告。',
          '',
          '测试信息：',
          '【版本与变更范围、测试环境与版本号、起止时间、用例总数 / 执行数 / 通过率、缺陷总数与按模块和严重程度的分布、遗留缺陷与豁免、性能与安全结果、参与人与分工】',
          '',
          '输出要求：',
          '1. 一句话结论 + 上线建议（建议上线 / 有条件上线 / 不建议上线），并列出支撑结论的 2~3 个关键数据；',
          '2. 测试范围与环境：测了什么、明确不测什么、环境与版本号；',
          '3. 执行统计：表格输出 模块 | 用例数 | 执行数 | 通过 | 失败 | 阻塞 | 通过率，并给出合计行；',
          '4. 缺陷分析：按模块、严重程度、状态分布，列出未关闭缺陷及其影响；',
          '5. 遗留风险与规避：风险 | 影响 | 概率 | 规避或回滚方案 | 负责人；',
          '6. 未覆盖项与原因，以及本次暴露的用例、环境、流程缺口与改进项（事项 | 负责人 | 截止时间）；',
          '7. 附录：关键证据与产物路径（报告、脚本、截图、日志）。',
          '',
          '纪律：所有数字只能来自上面的信息，缺失的写【待补充】并说明影响；不要编造数据，也不要用「整体较好」这类没有依据的评价；结论与数据不一致时以数据为准，并指出冲突。',
        ].join('\n'),
      },
    ];

    const GUIDE_STEPS = [
      { title: '选择技能', desc: '从「技能库」挑一个懂这类测试的方法包；拿不准就保持「自动识别」，让 AI 先判断。' },
      { title: '描述任务与上下文', desc: '说清楚要测什么、不测什么；把需求、接口、页面地址、环境和验收标准一起给出，AI 就不用猜。' },
      { title: '在对话中迭代', desc: '先看方案，再要产物；哪一段不满意，直接追问或给一个反例让它改。' },
      { title: '让结果可执行', desc: '让它给出文件路径、运行命令和验证方法；AI 的产出仍要人工复核，重要结论要有真实执行证据。' },
    ];

    const GUIDE_TIPS = [
      { title: '目标与范围', desc: '要测什么、不测什么，先说清边界，避免 AI 越做越大。' },
      { title: '输入材料', desc: '需求、接口文档、页面地址、账号获取方式、历史缺陷。' },
      { title: '约束与假设', desc: '技术栈、框架版本、时间预算，以及不能用的工具或数据。' },
      { title: '期望产物', desc: '用例表、脚本、JMX、报告或缺陷单，以及想要的格式和保存位置。' },
      { title: '验收标准', desc: '什么算完成：覆盖哪些场景、脚本能否跑通、断言能否验证。' },
    ];

    /* ------------------------------------------------------------------ */
    /* Locale                                                              */
    /* ------------------------------------------------------------------ */

    const EN = {
      'AI 测试台': 'AI test workbench',
      'AI 测试 · 质量工程': 'AI testing · Quality engineering',
      '添加技能': 'Add skill',
      '新建卡片': 'New card',
      '新建技能卡片': 'New skill card',
      '编辑技能卡片': 'Edit skill card',
      '保存修改': 'Save changes',
      '编辑': 'Edit',
      '已更新卡片「{name}」': 'Card "{name}" updated',
      '已安装卡片只修改卡片信息，技能目录和技能名保持不变。': 'For an installed card, only the card details change; the skill directory and skill name stay the same.',
      '本机卡片没有关联技能目录。': 'A local card has no linked skill directory.',
      'Skill 目录': 'Skill directory',
      '包含 SKILL.md 的目录，可留空': 'A directory containing SKILL.md; leave empty for a local card',
      '浏览…': 'Browse…',
      '选择目录后，保存时会把整个目录复制到插件 skills 目录；留空则只创建本机卡片。': 'When a directory is selected, saving copies it into the plugin’s skills directory; leave it empty for a local card.',
      '正在复制…': 'Copying…',
      '复制并创建': 'Copy and create',
      '已安装': 'Installed',
      '已复制并安装技能「{name}」': 'Copied and installed skill "{name}"',
      '安装位置': 'Install location',
      '当前环境不支持目录选择，请手动输入路径': 'Directory picking is unavailable here; enter the path manually.',
      '技能目录不存在': 'The skill directory does not exist.',
      '目录不存在': 'The directory does not exist.',
      '请选择文件夹，而不是文件': 'Choose a folder, not a file.',
      '该目录下没有 SKILL.md': 'The directory has no SKILL.md.',
      'SKILL.md 中的 name 不合法': 'The name in SKILL.md is not valid.',
      '插件 skills 目录下已存在同名技能': 'A skill with this name already exists in the plugin’s skills directory.',
      '正在复制另一个技能，请稍后再试': 'Another skill is being copied; try again shortly.',
      '当前 DSH 环境不支持导入技能目录': 'This DSH environment does not support importing skill directories.',
      '复制技能目录失败：{error}': 'Could not copy the skill directory: {error}',
      '写入技能目录索引失败：{error}': 'Could not update the skill catalog: {error}',
      '添加提示词卡片': 'Add prompt card',
      '提示词标题': 'Prompt card title',
      '提示词内容': 'Prompt content',
      '创建提示词卡片': 'Create prompt card',
      '提示词不能为空': 'Prompt is required',
      '已存在同名提示词卡片': 'A prompt card with this title already exists',
      '已添加提示词卡片「{name}」': 'Added prompt card "{name}"',
      '已删除提示词卡片「{name}」': 'Deleted prompt card "{name}"',
      '已更新提示词卡片「{name}」': 'Prompt card "{name}" updated',
      '提示词数据不合法': 'The prompt data is not valid.',
      '提示词数据库操作不合法': 'The prompt database request is not valid.',
      '提示词数据库操作失败：{error}': 'Prompt database operation failed: {error}',
      '当前 DSH 环境不支持提示词数据库': 'This DSH environment does not support the prompt database.',
      '提示词数据库不可用，已回退到浏览器本地存储': 'The prompt database is unavailable; using browser local storage instead.',
      '提示词卡片保存在本机 SQLite 数据库。': 'Prompt cards are stored in the local SQLite database.',
      '保存提示词到数据库失败：{error}': 'Could not save the prompt to the database: {error}',
      '删除提示词卡片失败：{error}': 'Could not delete the prompt card: {error}',
      '导出': 'Export',
      '导入': 'Import',
      '导出提示词': 'Export prompts',
      '导入提示词': 'Import prompts',
      '正在导入…': 'Importing…',
      '已导出提示词': 'Prompts exported',
      '已导出提示词：{t} 条模板、{c} 条自建卡片、{o} 条模板修改': 'Prompts exported: {t} templates, {c} custom cards, {o} template edits',
      '导出筛选结果': 'Export filtered',
      '导出当前筛选出的模板': 'Export the templates that match the current filters',
      '已导出筛选结果：{t} 条模板、{c} 条自建卡片、{o} 条模板修改': 'Filtered prompts exported: {t} templates, {c} custom cards, {o} template edits',
      '该文件只有 {n} 条模板快照，没有可导入的自建卡片或模板修改': 'This file only holds {n} template snapshots; there are no custom cards or template edits to import.',
      '导出提示词失败：{error}': 'Could not export prompts: {error}',
      '已导入提示词：{custom} 个卡片，{overrides} 个模板覆盖': 'Imported {custom} cards and {overrides} template overrides',
      '已导入提示词：{custom} 个卡片，{overrides} 个模板覆盖，新建 {groups} 个分组': 'Imported {custom} cards and {overrides} template overrides, and created {groups} groups',
      '导入文件不是有效的 JSON': 'The import file is not valid JSON.',
      '导入文件不是有效的提示词备份': 'The import file is not a valid prompt backup.',
      '导入文件没有提示词数据': 'The import file contains no prompt data.',
      '导入文件过大（最大 8 MB）': 'The import file is too large (8 MB maximum).',
      '读取文件失败：{error}': 'Could not read the file: {error}',
      '导入提示词会合并到当前数据库，同 ID 的卡片和模板覆盖会被替换。继续导入 {n} 个卡片、{m} 个模板覆盖？': 'Importing merges into the current database and replaces cards or overrides with the same ID. Import {n} cards and {m} template overrides?',
      '导入提示词失败：{error}': 'Could not import prompts: {error}',
      '删除提示词卡片': 'Delete prompt card',
      '卡片名称': 'Card name',
      '创建卡片': 'Create card',
      '已添加卡片「{name}」': 'Added card "{name}"',
      '已删除卡片「{name}」': 'Deleted card "{name}"',
      '已删除卡片和技能文件「{name}」': 'Deleted card and skill files "{name}"',
      '删除内置模板': 'Delete built-in template',
      '删除内置技能卡片（不会删除 skills 目录，可在技能库恢复）': 'Delete the built-in skill card (the skills folder stays; restore it from the skills page)',
      '已删除的内置技能：{n}': 'Removed built-in skills: {n}',
      '已删除的内置模板：{n}': 'Removed built-in templates: {n}',
      '恢复': 'Restore',
      '已删除内置技能卡片「{name}」，可在技能库恢复': 'Removed the built-in skill card "{name}"; restore it on the skills page',
      '已删除内置模板「{name}」，可在提示词页恢复': 'Removed the built-in template "{name}"; restore it on the prompts page',
      '已恢复内置技能卡片': 'Built-in skill card restored',
      '已恢复内置模板': 'Built-in template restored',
      '技能文件已不存在，已删除卡片「{name}」': 'Skill files were already gone; deleted card "{name}"',
      '无法删除技能文件，已仅删除卡片「{name}」': 'Could not delete the skill files; removed only the card "{name}"',
      '删除卡片和技能文件': 'Delete card and skill files',
      '删除卡片时会同时删除 skills 目录中的技能文件，操作不可撤销。': 'Deleting the card also removes the skill files under skills/. This cannot be undone.',
      '删除卡片和 skills 目录中的技能文件。': 'Delete the card and the skill files under skills/.',
      '内置技能不能删除，请直接删除卡片': 'Built-in skills cannot be deleted; delete the card instead.',
      '技能名不合法': 'The skill name is not valid.',
      '技能目录不安全，已拒绝删除': 'The skill directory is not safe to delete; the request was refused.',
      '正在处理另一个技能，请稍后再试': 'Another skill is being processed; try again shortly.',
      '删除技能文件失败：{error}': 'Could not delete the skill files: {error}',
      '当前 DSH 环境不支持删除技能文件': 'This DSH environment does not support deleting skill files.',
      '删除卡片': 'Delete card',
      '删除': 'Delete',
      '仅本机': 'Local only',
      '自定义卡片保存在插件的 SQLite 数据库，不会安装到 DSH 技能目录。': 'Custom cards live in the plugin SQLite database and are not installed as DSH skills.',
      '开始测试任务': 'Start a testing task',
      '回到任务输入': 'Back to task input',
      '回到工作台填写任务': 'Back to the workbench to write the task',
      '工作台': 'Workbench',
      '技能库': 'Skills',
      '提示词': 'Prompts',
      '指南': 'Guide',
      '当前工作区': 'Current workspace',
      '模型跟随当前会话': 'Model follows the session',
      '对话由 DSH 原生会话承载': 'Conversations use native DSH sessions',
      'AI QA COPILOT': 'AI QA COPILOT',
      '把测试任务交给 AI，从一个对话开始': 'Hand a testing task to AI, starting from one conversation',
      '补全上下文、挑一个模板，任务会填入当前工作区的新会话草稿。': 'Add context, pick a template, and the task is placed in a new session draft in the current workspace.',
      '描述功能、粘贴需求 / 接口文档，或写下要验证的风险…': 'Describe a feature, paste requirements or API docs, or name the risk to verify…',
      '描述你的测试任务': 'Describe your testing task',
      '关闭': 'Close',
      '内置技能 + 本机卡片': 'Built-in skills + local cards',
      '从提示词模板开始': 'Start from a prompt template',
      '自动识别': 'Auto-detect',
      '提示词模板': 'Prompt template',
      '自定义任务': 'Custom task',
      '在对话中开始': 'Start in conversation',
      '任务会填入当前工作区的新会话草稿，确认后再发送。': 'The task is placed in a new session draft; review it before sending.',
      '请先描述测试任务': 'Describe the task first',
      '任务已填入新会话草稿': 'Task placed in the new session draft',
      '无法打开会话：{error}': 'Could not open a conversation: {error}',
      '已填入工作台，可继续编辑': 'Loaded into the composer',
      '可用技能': 'Available skills',
      '自定义技能': 'Custom skills',
      '自定义卡片': 'Custom cards',
      '分组数据': 'Group data',
      '技能 {skill} · 提示词 {prompt}': 'Skills {skill} · Prompts {prompt}',
      '填入 {name} 任务': 'Fill the {name} task',
      '填入任务草稿': 'Fill the task draft',
      '最近发起': 'Recent launches',
      '推荐提示词': 'Suggested prompts',
      '还没有可用提示词': 'No prompts available yet',
      '到提示词页添加或导入一个模板。': 'Add or import a template on the prompts page.',
      '「使用」会把该提示词填入任务编辑框，替换其中已有内容。': 'Use loads that prompt into the task editor, replacing what was there.',
      '技能开关': 'Skill switches',
      '启用 {on} · 仅手动 {manual} · 禁用 {off}': '{on} on · {manual} manual · {off} off',
      '匹配 {n} / {m}': 'Showing {n} / {m}',
      '筛选技能': 'Filter skills',
      '批量设置': 'Bulk actions',
      '全部启用': 'All on',
      '全部仅手动': 'All manual',
      '全部禁用': 'All off',
      '把所有技能设为启用': 'Switch every skill on',
      '把所有技能设为仅手动': 'Switch every skill to manual',
      '把所有技能设为禁用': 'Switch every skill off',
      '已把全部技能设为：{state}': 'Every skill is now: {state}',
      '会话里输入 {cmd} 手动调用': 'Type {cmd} in a conversation to load it yourself',
      '手动调用：在会话里输入 /技能名（英文名，见每行），中文标题不能触发。': 'Manual load: type /skill-name (the English name shown on each row); a Chinese title is not a trigger.',
      '技能状态': 'Skill state',
      '启用': 'On',
      '仅手动': 'Manual',
      '禁用': 'Off',
      '已禁用': 'Off',
      '会话里可以看到，AI 也可以调用。': 'Visible in every session catalog and callable by the AI.',
      'AI 不会自动调用，你可以手动 /技能名 加载。': 'The AI will not pick it; you can still load it by name.',
      '从所有会话的技能目录里移除，不删除磁盘文件。': 'Removes it from every session skill catalog without touching the files.',
      '「仅手动」只禁止 AI 自动挑选，「禁用」会从所有会话的技能目录移除；两者都不动磁盘文件。': 'Manual keeps a skill out of the AI catalog; Off removes it from every session catalog. Neither touches the files on disk.',
      '这些开关只管技能目录，模型若直接读取 skills/ 下的文件仍可能用上它。': 'These switches only cover the skill catalog: a model that reads the files under skills/ directly can still use the content.',
      '「仅手动」只禁止 AI 自动挑选，「禁用」会从所有会话的技能目录移除。': 'Manual keeps a skill out of the AI catalog; Off removes it from every session catalog.',
      '正在读取技能状态…': 'Reading skill states…',
      '当前 DSH 环境不支持技能状态。': 'This DSH build does not expose skill states.',
      '还没有注册任何技能': 'No skills registered yet',
      '导入一个技能目录后，这里会出现它的开关。': 'Import a skill directory and its switch appears here.',
      '已更新技能状态': 'Skill state updated',
      '更新技能状态失败：{error}': 'Could not update the skill state: {error}',
      '刷新': 'Refresh',
      '输入关键词筛选': 'Type to filter',
      '一句话说明（可选）': 'One-line description (optional)',
      '已按上限截断': 'Truncated at the limit',
      '会显示在提示词页的分组标题下面。': 'Shown under the group heading on the prompts page.',
      '没有匹配的选项': 'No matching options',
      '共 {n} 条': '{n} in total',
      '协作流程': 'How it works',
      '技能是 AI 在对话中加载的方法包；本页只负责选择与填入。': 'Skills are method packs the AI loads in a conversation; this page selects and fills them.',
      '查看': 'Details',
      '使用': 'Use',
      '搜索技能或说明': 'Search skills or summaries',
      '全部分类': 'All categories',
      '共 {n} 个技能': '{n} skills',
      '没有匹配的技能': 'No matching skills',
      '试试换个关键词，或添加一个自定义技能。': 'Try another keyword, or add a custom skill.',
      '技能详情': 'Skill details',
      '适用场景': 'Use when',
      '示例提示词': 'Example prompt',
      '复制提示词': 'Copy prompt',
      '提示词已复制': 'Prompt copied',
      '删除技能': 'Delete skill',
      '确认删除': 'Confirm delete',
      '技能名称': 'Skill name',
      '分类': 'Kind',
      '一句话说明': 'Summary',
      '示例提示词（可留空）': 'Example prompt (optional)',
      '创建技能': 'Create skill',
      '名称不能为空': 'Name is required',
      '已存在同名技能': 'A skill with this name already exists',
      '已添加技能「{name}」': 'Added skill "{name}"',
      '已删除技能「{name}」': 'Deleted skill "{name}"',
      '自定义': 'Custom',
      '把常见测试动作存成可直接使用的提示词。': 'Turn common testing moves into ready-to-use prompts.',
      '从 PRD 到测试计划': 'From PRD to test plan',
      '先判断需求能不能测，再给范围、策略、准入与准出。': 'Decide whether the requirement is testable, then give scope, strategy, entry and exit criteria.',
      '新功能：用例 + 自动化': 'New feature: cases + automation',
      '一次对话里先设计用例，再挑主流程生成 E2E 脚本。': 'Design cases first, then turn the main flow into E2E scripts in one conversation.',
      '上线前回归清单': 'Pre-release regression checklist',
      '按风险排出回归范围、执行顺序与放行标准。': 'Rank regression scope, execution order and release criteria by risk.',
      '缺陷复现与最小化': 'Reproduce and minimize a defect',
      '把模糊的线上问题变成可复现步骤与最小输入。': 'Turn a vague production issue into reproducible steps and a minimal input.',
      '接口联调排查': 'API integration triage',
      '从 OpenAPI 到请求重放，定位参数、鉴权与状态问题。': 'From OpenAPI to request replay, locate parameter, auth and state issues.',
      '测试数据与脱敏': 'Test data and masking',
      '构造覆盖边界的数据集，并检查敏感信息。': 'Build boundary-covering datasets and check sensitive data.',
      '缺陷单整理': 'Polish a defect ticket',
      '把零散信息整理成可直接提交、方便开发的缺陷单。': 'Turn scattered details into a ready-to-submit defect ticket for developers.',
      '测试进展汇报': 'Test status update',
      '把当天进展整理成可量化、能直接发群的测试日报。': 'Turn daily progress into a quantified test update ready to post.',
      '补充边界与异常用例': 'Fill boundary and error cases',
      '不写完整用例表，专门补齐容易漏掉的边界、异常和权限场景。': 'Skip the full case sheet; fill the boundary, error and permission cases that are easy to miss.',
      '提测准入检查': 'Ready-for-QA checklist',
      '判断当前构建能不能开始测试，列出缺失项和责任人。': 'Decide whether the build is ready for testing and list gaps with owners.',
      '线上问题复盘': 'Production incident review',
      '从现象到根因，整理时间线、影响范围、测试缺口和改进项。': 'From symptom to root cause: timeline, impact, test gaps and action items.',
      '测试总结报告': 'Test summary report',
      '汇总测试范围、执行数据、缺陷分布和上线风险，形成结论。': 'Summarize scope, execution data, defect distribution and release risk into a conclusion.',
      '需求评审': 'Requirement review',
      '测试计划': 'Test plan',
      '用例设计': 'Test design',
      '回归': 'Regression',
      '发布': 'Release',
      '缺陷复现': 'Defect reproduction',
      '接口联调': 'API integration',
      '脱敏': 'Masking',
      '缺陷单': 'Defect ticket',
      '沟通': 'Communication',
      '汇报': 'Reporting',
      '进度': 'Progress',
      '边界值': 'Boundary values',
      '提测': 'Ready for QA',
      '准入': 'Entry criteria',
      '复盘': 'Postmortem',
      '线上': 'Production',
      '报告': 'Report',
      '通用': 'General',
      '无需技能': 'No skill required',
      '分组': 'Group',
      '向前': 'Scroll left',
      '向后': 'Scroll right',
      '按分组筛选': 'Filter by group',
      '全部分组': 'All groups',
      '没有匹配的模板': 'No matching templates',
      '需求与计划': 'Requirements & planning',
      '用例与自动化': 'Cases & automation',
      '缺陷与复盘': 'Defects & reviews',
      '接口与数据': 'API & data',
      '报告与发布': 'Reports & release',
      '其他': 'Other',
      '评审需求、制定测试计划、把好提测准入。': 'Review requirements, plan testing and gate QA readiness.',
      '设计用例，补齐边界、异常和权限场景。': 'Design cases and fill boundary, error and permission scenarios.',
      '复现缺陷、整理缺陷单、复盘线上问题。': 'Reproduce defects, write tickets and review production incidents.',
      '接口联调、测试数据构造与脱敏。': 'API triage, test data construction and masking.',
      '回归发布、进展汇报与测试总结。': 'Regression and release, status updates and test summaries.',
      '你自己新增的提示词卡片。': 'Your own prompt cards.',
      '换个关键词或分组试试。': 'Try another keyword or group.',
      '搜索标题或说明': 'Search title or summary',
      '共 {n} 个模板': '{n} templates',
      '筛选出 {n} / {m} 个模板': 'Showing {n} of {m} templates',
      '填入工作台': 'Load into composer',
      '编辑提示词卡片': 'Edit prompt card',
      '取消': 'Cancel',
      '确认': 'Confirm',
      '复制': 'Copy',
      '模板已复制': 'Template copied',
      '复制失败，请手动选择': 'Copy failed; select the text manually',
      '从模板开始': 'Start from a template',
      '适用技能': 'Skill',
      '适用技能（可选）': 'Skill (optional)',
      '不指定': 'Not specified',
      '不指定时按自动识别处理。': 'When not specified, Auto-detect is used.',
      '最近发起为空': 'No recent launches',
      '从任务编辑框或技能库开始第一个任务。': 'Start from the task editor or from the skill library.',
      '再次发起': 'Launch again',
      '清空记录': 'Clear',
      '已清空最近发起': 'Recent launches cleared',
      '刚刚': 'just now',
      '任务': 'Task',
      '技能': 'Skill',
      'AI 测试工作流': 'AI testing workflow',
      '四步把一次测试任务交给 AI': 'Four steps to hand a testing task to AI',
      '选择技能': 'Choose a skill',
      '从「技能库」挑一个懂这类测试的方法包；拿不准就保持「自动识别」，让 AI 先判断。': 'Pick a method pack from the Skills tab that knows this kind of testing; when unsure, keep Auto-detect and let the AI choose.',
      '描述任务与上下文': 'Describe the task and context',
      '说清楚要测什么、不测什么；把需求、接口、页面地址、环境和验收标准一起给出，AI 就不用猜。': 'Say what to test and what not to test; include requirements, APIs, page URLs, environment and acceptance criteria so the AI does not guess.',
      '在对话中迭代': 'Iterate in conversation',
      '先看方案，再要产物；哪一段不满意，直接追问或给一个反例让它改。': 'Review the plan first, then ask for the artifact; push back on weak parts or give a counterexample.',
      '让结果可执行': 'Make results executable',
      '让它给出文件路径、运行命令和验证方法；AI 的产出仍要人工复核，重要结论要有真实执行证据。': 'Ask for file paths, run commands and verification steps; AI output still needs human review, and critical conclusions need real execution evidence.',
      '目标与范围': 'Goal and scope',
      '要测什么、不测什么，先说清边界，避免 AI 越做越大。': 'What to test and what not to test — set the boundary first so the scope does not grow.',
      '输入材料': 'Inputs',
      '需求、接口文档、页面地址、账号获取方式、历史缺陷。': 'Requirements, API docs, page URLs, how to get accounts, and past defects.',
      '约束与假设': 'Constraints and assumptions',
      '技术栈、框架版本、时间预算，以及不能用的工具或数据。': 'Stack, framework versions, time budget, and tools or data that must not be used.',
      '期望产物': 'Expected deliverables',
      '用例表、脚本、JMX、报告或缺陷单，以及想要的格式和保存位置。': 'Case sheets, scripts, JMX, reports or defect tickets, plus the format and location you want.',
      '验收标准': 'Acceptance criteria',
      '什么算完成：覆盖哪些场景、脚本能否跑通、断言能否验证。': 'What counts as done: which scenarios are covered, whether scripts run, and whether assertions verify.',
      '写好任务描述的 5 个要素': 'Five elements of a good task brief',
      '照着这五点写，AI 更容易一次给对': 'Follow these five points to get the right answer sooner.',
      '示例开场': 'Example opening',
      '边界与注意': 'Limits and cautions',
      '先看这几条，少踩坑': 'Read these first to avoid common pitfalls.',
      'AI 产出的用例、脚本和结论仍需人工复核，重要结论要有真实执行证据。': 'AI output still needs human review; critical conclusions need real execution evidence.',
      '本页只负责选择技能和填入草稿，不代替会话中的执行与验证。': 'This page only selects skills and fills the draft; it does not replace execution and verification in the conversation.',
      '敏感数据先脱敏；未经授权的目标不要做安全测试。': 'Mask sensitive data first; never run security tests against unauthorized targets.',
      '内置技能随插件安装；其余为可编辑的本机卡片。': 'Bundled skills ship with the plugin; everything else is an editable local card.',
      '只有关联了技能目录的「已安装」卡片才能让 AI 加载技能；只填标题和提示词的本机卡片，只当写作模板用。': 'Only an Installed card linked to a skill directory lets the AI load that skill; a local card with just a title and prompt is only a writing template.',
      '删除内置技能或示例模板只是隐藏，可在同一页恢复；删除自建卡片或已安装技能不可撤销，请先确认。': 'Deleting a built-in skill or the sample template only hides it and it can be restored on the same page; deleting a custom card or an installed skill cannot be undone, so confirm first.',
      '开始': 'Start',
      '查看更多': 'View all',
      '清除': 'Clear',
      '回到顶部': 'Back to top',
      '选择一个技能': 'Choose a skill',
      '测试用例': 'Test cases',
      '生成测试用例': 'Generate test cases',
      '编写测试用例': 'Write test cases',
      '从需求或页面生成可执行用例': 'Turn requirements or pages into executable cases',
      '生成 E2E 自动化': 'Generate E2E automation',
      'Playwright + POM 脚本与运行说明': 'Playwright + POM scripts and run notes',
      '设计接口测试': 'Design API tests',
      '解析 OpenAPI 并产出 JMX': 'Parse OpenAPI and produce JMX',
      '评审需求与用例': 'Review requirements and cases',
      '评审测试用例': 'Review test cases',
      '找缺口、重复与不可测项': 'Find gaps, duplicates and untestable items',
      '构造测试数据': 'Build test data',
      '边界值、异常值与脱敏': 'Boundary, invalid and masked data',
      '评测 AI / RAG': 'Evaluate AI / RAG',
      '指标、红队与提示注入': 'Metrics, red team and prompt injection',
      '自动化脚本': 'Automation scripts',
      '接口测试': 'API testing',
      '质量评审': 'Quality review',
      '测试数据': 'Test data',
      'AI 质量': 'AI quality',
      '准备': 'Planning',
      '用例': 'Cases',
      '接口': 'API',
      '自动化': 'Automation',
      '数据': 'Data',
      '评审': 'Review',
      '性能': 'Performance',
      '安全': 'Security',
      '顾问': 'Advisor',
      '让 AI 先给方案，再给产物；每一步都要求可验证。': 'Ask for the plan first, then the artifact; require verification at every step.',
      '界面文案随 DSH 语言切换。': 'UI copy follows the DSH language setting.',
      '任务会追加到当前草稿，不会覆盖你已经输入的内容。': 'The task is appended to the current draft and will not overwrite what you typed.',
      '名称': 'Name',
      '操作': 'Actions',
      '默认': 'Default',
      '共 {n} 个分组': '{n} groups',
      '筛选分组名称': 'Filter group names',
      '技能卡片数据不合法': 'Invalid skill card data',
      '技能卡片数据库操作不合法': 'Unknown skill card operation',
      '技能卡片数据库操作失败：{error}': 'Skill card database failed: {error}',
      '当前 DSH 环境不支持技能卡片数据库': 'This DSH build has no skill card database',
      '技能卡片数据库不可用，本次改动无法保存': 'The skill card database is unavailable, so this change was not saved',
      '已把 {n} 张技能卡片搬进数据库': 'Moved {n} skill cards into the database',
      '上一页': 'Previous page',
      '下一页': 'Next page',
      '每页条数': 'Rows per page',
      '每页': 'Rows per page',
      '条': '',
      '跳至': 'Go to',
      '页码': 'Page number',
      '跳转': 'Go',
      '第 {page} / {total} 页 · 共 {n} 条': 'Page {page} / {total} · {n} rows',
      '新增分组': 'New group',
      '编辑分组': 'Edit group',
      '删除分组': 'Delete group',
      '分组名称': 'Group name',
      '分组名称不能为空': 'The group name is required.',
      '分组名称最长 32 个字符': 'A group name can be at most 32 characters.',
      '分组名称不合法': 'The group name is not valid.',
      '已存在同名分组': 'A group with this name already exists.',
      '同分类下已存在同名分组': 'A group with this name already exists in this kind.',
      '分组分类': 'Group kind',
      '分组': 'Group',
      '分类创建后不可修改。': 'The kind cannot be changed after creation.',
      '默认分组不能删除': 'The default group cannot be deleted.',
      '分组操作失败：{error}': 'Group operation failed: {error}',
      '当前 DSH 环境不支持分组管理': 'This DSH environment does not support group management.',
      '分组按用途分为「技能」和「提示词」两类，各自独立维护；技能卡片和提示词卡片的分组都从这里取。': 'Groups come in two kinds, Skills and Prompts, each maintained separately. Skill cards and prompt cards both take their group from here.',
      '没有匹配的分组': 'No matching groups',
      '试试换个关键词，或新增一个分组。': 'Try another keyword, or add a group.',
      '已新增分组「{name}」': 'Added group "{name}"',
      '已更新分组「{name}」': 'Group "{name}" updated',
      '已删除分组「{name}」，原有内容已归入「其他」': 'Deleted group "{name}"; its content moved to the default group',
      '删除分组「{name}」后，绑定该分组的 {skills} 张技能卡片和 {prompts} 条提示词会变为同分类的「其他」。': 'Deleting "{name}" moves {skills} skill cards and {prompts} prompts to the default group of the same kind.',
    };

    const ZH = Object.freeze(Object.fromEntries(Object.keys(EN).map((key) => [key, key])));

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    function clone(value) {
      return JSON.parse(JSON.stringify(value));
    }

    function nowStamp() {
      const date = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function toneClass(tone) {
      return 'qaw-tone-' + (tone || 'neutral');
    }

    function categoryTone(category) {
      switch (category) {
        case '准备': return 'brand';
        case '用例': return 'success';
        case '接口': return 'warn';
        case '自动化': return 'brand';
        case '数据': return 'idle';
        case '评审': return 'success';
        case '性能': return 'warn';
        case '安全': return 'error';
        case 'AI 质量': return 'brand';
        default: return 'neutral';
      }
    }

    function categoryIcon(category) {
      switch (category) {
        case '准备': return 'doc';
        case '用例': return 'layers';
        case '接口': return 'braces';
        case '自动化': return 'terminal';
        case '数据': return 'database';
        case '评审': return 'check';
        case '性能': return 'chart';
        case '安全': return 'shield';
        case 'AI 质量': return 'spark';
        case '顾问': return 'user';
        default: return groupIcon(category);
      }
    }

    function truncate(text, max) {
      const value = String(text || '').trim().replace(/\s+/g, ' ');
      return value.length > max ? value.slice(0, max - 1) + '…' : value;
    }

    /**
     * First visible character of a display name, used as the avatar letter on
     * skill cards. `Array.from` keeps surrogate pairs (emoji) intact, and the
     * fallback keeps the tile from collapsing when a name is empty.
     */
    function firstInitial(text) {
      const chars = Array.from(String(text == null ? '' : text).trim());
      return chars.length ? chars[0] : '·';
    }
    /** Localized label for one skill state. */
    function skillStateLabel(t, state) {
      if (state === 'manual') return t('仅手动');
      if (state === 'disabled') return t('禁用');
      return t('启用');
    }

    /** One skill row in the workbench switch card. */
    function SkillStateRow({ t, item, title, onSet }) {
      const state = item.state || 'enabled';
      const options = [
        { id: 'enabled', label: t('启用'), hint: t('会话里可以看到，AI 也可以调用。') },
        { id: 'manual', label: t('仅手动'), hint: t('AI 不会自动调用，你可以手动 /技能名 加载。') },
        { id: 'disabled', label: t('禁用'), hint: t('从所有会话的技能目录里移除，不删除磁盘文件。') },
      ];
      return h('div', { className: 'qaw-switchRow' + (state === 'disabled' ? ' qaw-switchRow--off' : '') },
        h('div', { className: 'qaw-switchMain' },
          h('div', { className: 'qaw-switchTitle', title: title }, title),
          h('div', {
            className: 'qaw-switchMeta',
            title: t('会话里输入 {cmd} 手动调用').replace('{cmd}', '/' + item.name),
          }, '/' + item.name)),
        h('div', { className: 'qaw-seg', role: 'group', 'aria-label': t('技能状态') },
          options.map((option) => h('button', {
            key: option.id, type: 'button',
            className: 'qaw-segBtn' + (state === option.id ? ' qaw-segBtn--on' : ''),
            title: option.hint, 'aria-pressed': state === option.id,
            onClick: () => { if (state !== option.id) onSet(item.name, option.id); },
          }, option.label))));
    }

    /** Loading, unsupported and empty states for the switch card. */
    function SkillStateEmpty({ t, state }) {
      if (!state.loaded) return h(EmptyState, { icon: 'shield', title: t('正在读取技能状态…') });
      if (!state.available) {
        return h(EmptyState, { icon: 'shield', title: t('当前 DSH 环境不支持技能状态。') });
      }
      return h(EmptyState, {
        icon: 'shield', title: t('还没有注册任何技能'),
        hint: t('导入一个技能目录后，这里会出现它的开关。'),
      });
    }

    function skillDisplayName(skill) {
      if (!skill) return '';
      const name = typeof skill.name === 'string' ? skill.name.trim() : '';
      const title = typeof skill.title === 'string' ? skill.title.trim() : '';
      if (name && title && name !== title) return name + '（' + title + '）';
      return name || title;
    }

    function portalToBody(node) {
      if (typeof document === 'undefined' || !document.body) return node;
      return ReactDOM && typeof ReactDOM.createPortal === 'function'
        ? ReactDOM.createPortal(node, document.body)
        : node;
    }

    /**
     * A modal scrim rendered through the body portal: DSH clips a plugin page
     * with `overflow: hidden`/`clip` and animates columns with transforms, so a
     * fixed overlay kept inside the page tree is re-anchored to (and cut by) the
     * page box. Portalling keeps it the size of the window.
     */
    function Scrim({ children, ...rest }) {
      return portalToBody(h('div', rest, children));
    }

    function buildTaskPrompt(skill, text) {
      const body = String(text || '').trim();
      if (!body) return '';
      const skillLine = skill
        ? `请用 skill 工具加载并遵循 QA 技能「${skillDisplayName(skill)}」完成本次任务；如果当前会话目录里没有该技能，请直接按通用 QA 方法完成，并说明这一点。`
        : '请使用你掌握的 QA 方法完成本次任务；如果任务更适合某个专项技能，请先说明。';
      return [
        '',
        '你正在和我协作完成一次软件测试任务。',
        skillLine,
        '',
        '任务描述：',
        body,
        '',
        '先检查信息是否充分：如果缺少需求、接口文档、页面地址、账号或环境信息，请先列出需要我补充的内容，再给出第一版方案。',
        '输出要求：结论先行，给出可执行的步骤 / 用例 / 脚本，标明假设与风险，并说明如何验证结果。',
      ].join('\n');
    }

    /** Small helper for the one write endpoint this page uses. */
    async function postJson(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-quality-workbench': '1',
        },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (error) {
        data = null;
      }
      if (!response.ok || !data || data.ok === false) {
        const message = data && typeof data.error === 'string' ? data.error : 'HTTP ' + response.status;
        const failure = new Error(message);
        failure.status = response.status;
        failure.data = data;
        throw failure;
      }
      return data;
    }

    /** Read one same-origin JSON document from the plugin. */
    async function getJson(path) {
      const response = await fetch(path, {
        method: 'GET',
        headers: { 'x-quality-workbench': '1' },
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (error) {
        data = null;
      }
      if (!response.ok || !data || data.ok === false) {
        const message = data && typeof data.error === 'string' ? data.error : 'HTTP ' + response.status;
        const failure = new Error(message);
        failure.status = response.status;
        failure.data = data;
        throw failure;
      }
      return data;
    }

    /** Normalize the skill-state payload; a bad shape falls back to defaults. */
    function readSkillStateData(data) {
      const states = data && data.states && typeof data.states === 'object' && !Array.isArray(data.states)
        ? data.states
        : {};
      const skills = Array.isArray(data && data.skills)
        ? data.skills
          .filter((item) => item && typeof item.name === 'string')
          .map((item) => ({
            name: item.name,
            description: typeof item.description === 'string' ? item.description : '',
            state: item.state === 'manual' || item.state === 'disabled' ? item.state : 'enabled',
          }))
        : [];
      return { loaded: true, available: data ? data.available !== false : false, skills, states };
    }

    /** Change one skill state on the Host and return the refreshed payload. */
    async function changeSkillStateOnHost(name, state) {
      const data = await postJson('/quality-workbench/api/skills/state', { name, state });
      return readSkillStateData(data);
    }

    /** Map prompt database errors to the current language. */
    function promptStoreErrorMessage(t, error) {
      const code = error && error.data && error.data.code;
      switch (code) {
        case 'invalid-prompt':
          return error.message || t('提示词数据不合法');
        case 'invalid-action':
          return t('提示词数据库操作不合法');
        case 'db-failed':
          return t('提示词数据库操作失败：{error}').replace('{error}', error.message || '');
        default:
          if (error && error.status === 404) return t('当前 DSH 环境不支持提示词数据库');
          return error && error.message ? error.message : String(error);
      }
    }

    /** Map host import errors to the current language. */
    /** One message for every skill-card write, whatever the Host refused. */
    function skillCardErrorMessage(t, error) {
      const code = error && error.data && error.data.code;
      switch (code) {
        case 'invalid-skill':
          return error.message || t('技能卡片数据不合法');
        case 'invalid-action':
          return t('技能卡片数据库操作不合法');
        case 'db-failed':
          return t('技能卡片数据库操作失败：{error}').replace('{error}', error.message || '');
        default:
          if (error && error.status === 404) return t('当前 DSH 环境不支持技能卡片数据库');
          return error && error.message ? error.message : String(error);
      }
    }

    function importErrorMessage(t, error) {
      const code = error && error.data && error.data.code;
      switch (code) {
        case 'not-found': return t('目录不存在');
        case 'not-directory': return t('请选择文件夹，而不是文件');
        case 'missing-skill-md': return t('该目录下没有 SKILL.md');
        case 'invalid-name': return t('SKILL.md 中的 name 不合法');
        case 'exists': return t('插件 skills 目录下已存在同名技能');
        case 'busy': return t('正在复制另一个技能，请稍后再试');
        case 'copy-failed':
          return t('复制技能目录失败：{error}').replace('{error}', error.message || '');
        case 'catalog-failed':
          return t('写入技能目录索引失败：{error}').replace('{error}', error.message || '');
        default:
          if (error && error.status === 404) return t('当前 DSH 环境不支持导入技能目录');
          return error && error.message ? error.message : String(error);
      }
    }

    /** Map host delete errors to the current language. */
    function deleteErrorMessage(t, error) {
      const code = error && error.data && error.data.code;
      switch (code) {
        case 'bundled-skill': return t('内置技能不能删除，请直接删除卡片');
        case 'not-found': return t('技能目录不存在');
        case 'invalid-name': return t('技能名不合法');
        case 'invalid-target': return t('技能目录不安全，已拒绝删除');
        case 'busy': return t('正在处理另一个技能，请稍后再试');
        case 'delete-failed':
          return t('删除技能文件失败：{error}').replace('{error}', error.message || '');
        case 'catalog-failed':
          return t('写入技能目录索引失败：{error}').replace('{error}', error.message || '');
        default:
          if (error && error.status === 404) return t('当前 DSH 环境不支持删除技能文件');
          return error && error.message ? error.message : String(error);
      }
    }

    /** Map group taxonomy errors to the current language. */
    function groupErrorMessage(t, error) {
      const code = error && error.data && error.data.code;
      switch (code) {
        case 'duplicate-group': return t('已存在同名分组');
        case 'invalid-group': return error.message || t('分组名称不合法');
        case 'protected-group': return t('默认分组不能删除');
        case 'db-failed':
          return t('分组操作失败：{error}').replace('{error}', error.message || '');
        default:
          if (error && error.status === 404) return t('当前 DSH 环境不支持分组管理');
          return error && error.message ? error.message : String(error);
      }
    }

    /* ------------------------------------------------------------------ */
    /* Styles                                                              */
    /* ------------------------------------------------------------------ */

    const CSS = `
.qaw-root{--qaw-on-brand:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));--qaw-combo-list-h:210px;height:100%;min-height:100%;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased}
.qaw-scrim{--qaw-on-brand:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));--qaw-combo-list-h:210px}
.qaw-root *{box-sizing:border-box}
.qaw-root button,.qaw-root input,.qaw-root select,.qaw-root textarea{font-family:inherit}
.qaw-page{max-width:1260px;margin:0 auto;padding:24px 28px 44px}
.qaw-totop{position:fixed;right:22px;bottom:24px;z-index:200;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px rgba(0,0,0,.18);cursor:pointer;backdrop-filter:blur(4px);animation:qawPop .16s ease}
.qaw-totop:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.qaw-totop:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent),0 8px 24px rgba(0,0,0,.18)}
.qaw-header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;flex-wrap:wrap}
.qaw-identity{display:flex;align-items:center;gap:12px;min-width:0}
.qaw-mark{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;flex:none;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.qaw-eyebrow{font-size:11.5px;color:var(--dsw-alias-label-secondary);letter-spacing:.02em}
.qaw-title{margin:1px 0 0;font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-.015em;display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.qaw-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qaw-btn{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,opacity .15s}
.qaw-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.qaw-btn:disabled{opacity:.6;cursor:default}
.qaw-btn--primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--qaw-on-brand)}
.qaw-btn--primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 82%,var(--dsw-alias-bg-base));border-color:transparent}
.qaw-btn--ghost{background:transparent}
.qaw-btn--sm{height:26px;padding:0 9px;font-size:11.5px;border-radius:7px}
.qaw-iconbtn{width:28px;height:28px;display:inline-grid;place-items:center;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.qaw-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qaw-badge{display:inline-flex;align-items:center;gap:5px;height:21px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:500;white-space:nowrap;line-height:1}
.qaw-badge .qaw-dot{width:5px;height:5px;border-radius:50%;background:currentColor;flex:none}
.qaw-tone-success{color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 55%,var(--dsw-alias-label-primary));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.qaw-tone-warn{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dsw-alias-label-primary));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent)}
.qaw-tone-error{color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 55%,var(--dsw-alias-label-primary));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.qaw-tone-idle{color:color-mix(in srgb,var(--dsw-alias-state-idle-primary) 65%,var(--dsw-alias-label-primary));background:color-mix(in srgb,var(--dsw-alias-state-idle-primary) 15%,transparent)}
.qaw-tone-brand{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.qaw-tone-neutral{color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-label-secondary) 11%,transparent)}
.qaw-context{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:16px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px}
.qaw-context b{color:var(--dsw-alias-label-primary);font-weight:500}
.qaw-context .qaw-spacer{flex:1}
.qaw-mini{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.qaw-tabs{display:flex;gap:2px;margin:18px 0 16px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-x:auto;scrollbar-width:none}
.qaw-tabs::-webkit-scrollbar{display:none}
.qaw-tab{position:relative;border:0;background:none;font:inherit;font-size:13px;color:var(--dsw-alias-label-secondary);padding:9px 11px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;white-space:nowrap;border-radius:8px 8px 0 0}
.qaw-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.qaw-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);font-weight:600}
.qaw-tab[aria-selected="true"]::after{content:"";position:absolute;left:9px;right:9px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-brand-primary)}
.qaw-tabCount{min-width:17px;height:17px;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 13%,transparent);color:var(--dsw-alias-label-secondary);font-size:10.5px;font-weight:500;display:inline-grid;place-items:center;line-height:1}
.qaw-tab[aria-selected="true"] .qaw-tabCount{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent);color:var(--dsw-alias-brand-primary)}
.qaw-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.qaw-kpi{position:relative;padding:13px 15px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);overflow:hidden;min-height:84px}
.qaw-kpi--link{display:block;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer;transition:border-color .15s,background .15s}
.qaw-kpi--link:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 34%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 3%,var(--dsw-alias-bg-layer-1))}
.qaw-kpi--link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.qaw-kpiHead{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.qaw-kpiIcon{width:22px;height:22px;border-radius:6px;display:grid;place-items:center;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary);flex:none}
.qaw-kpiValue{margin-top:6px;font-size:24px;line-height:1.1;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.qaw-kpiFoot{margin-top:3px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.qaw-overview{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(280px,.85fr);gap:14px;align-items:start}
.qaw-maincol,.qaw-sidecol{display:flex;flex-direction:column;gap:14px;min-width:0}
.qaw-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);min-width:0}
.qaw-cardHead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 15px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-cardTitle{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600}
.qaw-cardTitle svg{color:var(--dsw-alias-label-secondary)}
.qaw-cardSub{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-weight:400}
.qaw-cardBody{padding:14px 15px}
.qaw-cardBody--flush{padding:0}
.qaw-split{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(220px,.9fr);gap:14px}
.qaw-hero{position:relative;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,var(--dsw-alias-border-l1));border-radius:14px;padding:18px;background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-1)),var(--dsw-alias-bg-layer-1) 62%)}
.qaw-heroBadge{display:inline-flex;align-items:center;gap:6px;font-size:10.5px;font-weight:600;letter-spacing:.08em;color:var(--dsw-alias-brand-primary);text-transform:uppercase}
.qaw-heroTitle{margin:6px 0 2px;font-size:18px;line-height:1.35;font-weight:600;letter-spacing:-.01em}
.qaw-heroText{font-size:12px;color:var(--dsw-alias-label-secondary);max-width:620px}
.qaw-composer{margin-top:14px}
.qaw-textarea{width:100%;min-height:96px;max-height:240px;resize:vertical;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.6;padding:10px 12px;outline:none}
.qaw-textarea:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.qaw-textarea::placeholder{color:var(--dsw-alias-label-secondary)}
.qaw-composerBar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:9px}
.qaw-composerBar .qaw-spacer{flex:1}
/* Searchable select: button + filterable panel with a fixed list height. */
.qaw-combo{position:relative;min-width:140px;max-width:240px}
.qaw-combo--block{width:100%;max-width:none;min-width:0}
.qaw-comboBtn{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;text-align:left;cursor:pointer;transition:border-color .15s,box-shadow .15s}
.qaw-comboBtn:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l1))}
.qaw-comboBtn:focus-visible,.qaw-comboBtn--open{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);outline:none}
.qaw-comboBtn:disabled{opacity:.55;cursor:not-allowed}
.qaw-comboValue{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qaw-comboValue--empty{color:var(--dsw-alias-label-secondary)}
.qaw-comboArrow{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s}
.qaw-comboBtn--open .qaw-comboArrow{transform:rotate(180deg)}
.qaw-comboPanel{position:absolute;z-index:40;top:calc(100% + 5px);left:0;display:none;flex-direction:column;gap:6px;width:100%;min-width:100%;padding:7px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-overlay);box-shadow:0 14px 34px rgba(8,12,20,.22)}
.qaw-comboPanel--open{display:flex;animation:qawFade .12s ease}
.qaw-comboSearchWrap{position:relative;display:flex;align-items:center}
.qaw-comboSearchIcon{position:absolute;left:8px;color:var(--dsw-alias-label-secondary);pointer-events:none}
.qaw-comboSearch{width:100%;height:28px;padding:0 8px 0 26px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}
.qaw-comboSearch:focus{border-color:var(--dsw-alias-brand-primary)}
.qaw-comboList{display:flex;flex-direction:column;gap:1px;max-height:var(--qaw-combo-list-h);overflow-y:auto;overscroll-behavior:contain}
.qaw-comboOption{display:flex;align-items:center;gap:8px;min-height:30px;padding:4px 7px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.qaw-comboOption:hover,.qaw-comboOption--active{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent)}
.qaw-comboOption--selected{color:var(--dsw-alias-brand-primary);font-weight:600}
.qaw-comboOptionLabel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qaw-comboOptionHint{flex:none;color:var(--dsw-alias-label-secondary);font-weight:400}
.qaw-comboEmpty{padding:12px 8px;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary)}
.qaw-composerHint{margin-top:7px;font-size:11px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:5px}
.qaw-switchList{display:flex;flex-direction:column;gap:8px}
.qaw-switchBar{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.qaw-bulk{display:inline-flex;gap:6px;flex-wrap:wrap}
.qaw-switchRows{display:flex;flex-direction:column;gap:8px;max-height:264px;overflow:auto;padding-right:2px}
.qaw-switchRows::-webkit-scrollbar{width:8px}
.qaw-switchRows::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:4px}
.qaw-switchRow{display:flex;align-items:center;gap:10px;padding:8px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.qaw-switchRow--off{background:var(--dsw-alias-bg-layer-2);border-style:dashed}
.qaw-switchMain{flex:1;min-width:0}
.qaw-switchTitle{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qaw-switchMeta{margin-top:1px;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qaw-seg{flex:none;display:inline-flex;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.qaw-segBtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:1.7;padding:2px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}
.qaw-segBtn:hover{color:var(--dsw-alias-label-primary)}
.qaw-segBtn--on{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.qaw-segBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.qaw-skillCard.qaw-skillCard--off{border-style:dashed;background:var(--dsw-alias-bg-layer-2)}
.qaw-skillRow{display:flex;align-items:center;gap:9px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-skillRow:last-child{border-bottom:0;padding-bottom:2px}
.qaw-skillRowIcon{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 9%,transparent);color:var(--dsw-alias-label-secondary)}
.qaw-skillRowBody{flex:1;min-width:0}
.qaw-skillRowName{font-size:12px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qaw-skillRowMeta{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qaw-skillGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
.qaw-skillCard{border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-layer-1);padding:13px;display:flex;flex-direction:column;gap:8px;min-width:0}
.qaw-skillCard:hover{border-color:var(--dsw-alias-border-l2)}
.qaw-skillCardHead{display:flex;align-items:flex-start;gap:9px}
.qaw-skillIcon{width:34px;height:34px;border-radius:9px;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 9%,transparent);color:var(--dsw-alias-label-secondary)}
.qaw-skillIcon--initial{font-weight:600;line-height:1;letter-spacing:0;font-feature-settings:"tnum" 0;padding-top:1px}
.qaw-skillName{font-size:13px;font-weight:600;line-height:1.35;margin:0;overflow-wrap:anywhere}
.qaw-skillCode{font-size:10.5px;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin-top:1px;overflow-wrap:anywhere}
.qaw-skillSummary{font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.55;flex:1;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.qaw-triggers{display:flex;gap:5px;flex-wrap:wrap}
.qaw-trigger{font-size:10px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 6px;background:var(--dsw-alias-bg-base)}
button.qaw-trigger{font:inherit;font-size:10px;cursor:pointer;line-height:1.5}
button.qaw-trigger:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
button.qaw-trigger[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}
.qaw-skillFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:2px}
.qaw-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:11px 13px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-toolbar--plain{padding:0;border-bottom:none}
.qaw-toolbar .qaw-spacer{flex:1}
.qaw-search{position:relative;flex:0 1 280px;min-width:180px}
.qaw-search svg{position:absolute;left:9px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary);pointer-events:none}
.qaw-input{width:100%;height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;padding:0 9px;outline:none}
.qaw-input--search{padding-left:29px}
.qaw-input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.qaw-groupNavRow{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;margin-bottom:14px;min-width:0}
@media (max-width: 520px){.qaw-groupNavRow>.qaw-mini{display:none}}
.qaw-groupNavRow>.qaw-mini{flex:none}
.qaw-groupNavShell{display:flex;align-items:center;gap:4px;flex:1 1 auto;min-width:0}
.qaw-groupNav{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;flex:1 1 auto;min-width:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scroll-snap-type:x proximity;scroll-padding-inline:2px;padding:4px 1px 6px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.qaw-groupNav::-webkit-scrollbar{height:5px}
.qaw-groupNav::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px}
.qaw-groupNav::-webkit-scrollbar-track{background:transparent}
.qaw-groupPill{flex:none;scroll-snap-align:start}
.qaw-groupPill--fixed{flex:none;margin-right:2px;box-shadow:1px 0 0 var(--dsw-alias-border-l1)}
.qaw-groupArrow{flex:none;width:24px;height:24px;display:inline-grid;place-items:center;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.qaw-groupArrow:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.qaw-groupArrow:disabled{opacity:.32;cursor:default}
.qaw-chevron--left{transform:rotate(90deg)}
.qaw-chevron--right{transform:rotate(-90deg)}
.qaw-groupPill{--qaw-group-accent:var(--dsw-alias-brand-primary);height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:11.5px;cursor:pointer;transition:transform .15s,border-color .15s,background .15s,color .15s}
.qaw-groupPill:hover{transform:translateY(-1px);border-color:color-mix(in srgb,var(--qaw-group-accent) 42%,var(--dsw-alias-border-l1));color:var(--dsw-alias-label-primary)}
.qaw-groupPill svg{color:var(--qaw-group-accent);flex:none}
.qaw-groupPill[aria-pressed="true"]{border-color:color-mix(in srgb,var(--qaw-group-accent) 56%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--qaw-group-accent) 11%,var(--dsw-alias-bg-layer-1));color:var(--qaw-group-accent);box-shadow:0 3px 12px color-mix(in srgb,var(--qaw-group-accent) 10%,transparent)}
.qaw-groupPillCount{min-width:20px;height:19px;padding:0 5px;border-radius:999px;display:inline-grid;place-items:center;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 12%,transparent);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1}
.qaw-groupPill[aria-pressed="true"] .qaw-groupPillCount{background:color-mix(in srgb,var(--qaw-group-accent) 18%,transparent);color:var(--qaw-group-accent)}
.qaw-groupPill[data-group="plan"],.qaw-promptGroup[data-group="plan"]{--qaw-group-accent:var(--dsw-alias-brand-primary)}
.qaw-groupPill[data-group="case"],.qaw-promptGroup[data-group="case"]{--qaw-group-accent:var(--dsw-alias-state-success-primary)}
.qaw-groupPill[data-group="defect"],.qaw-promptGroup[data-group="defect"]{--qaw-group-accent:var(--dsw-alias-state-error-primary)}
.qaw-groupPill[data-group="api"],.qaw-promptGroup[data-group="api"]{--qaw-group-accent:var(--dsw-alias-state-warn-primary)}
.qaw-groupPill[data-group="report"],.qaw-promptGroup[data-group="report"]{--qaw-group-accent:var(--dsw-alias-brand-primary)}
.qaw-groupPill[data-group="other"],.qaw-promptGroup[data-group="other"]{--qaw-group-accent:var(--dsw-alias-label-secondary)}
.qaw-groupList{display:flex;flex-direction:column;gap:22px}
.qaw-promptGroup{--qaw-group-accent:var(--dsw-alias-label-secondary);min-width:0}
.qaw-groupHead{display:flex;align-items:center;gap:10px;padding-bottom:9px;margin-bottom:11px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-groupIcon{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;color:var(--qaw-group-accent);background:color-mix(in srgb,var(--qaw-group-accent) 11%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--qaw-group-accent) 20%,transparent),0 6px 16px color-mix(in srgb,var(--qaw-group-accent) 12%,transparent)}
.qaw-groupMeta{flex:1;min-width:0}
.qaw-groupTop{display:flex;align-items:center;gap:8px}
.qaw-groupTitle{font-size:13.5px;font-weight:650;letter-spacing:.01em}
.qaw-groupDesc{font-size:11px;line-height:1.45;color:var(--dsw-alias-label-secondary);margin-top:1px}
.qaw-groupCount{margin-left:auto;font-size:10px;color:var(--qaw-group-accent);border:1px solid color-mix(in srgb,var(--qaw-group-accent) 24%,var(--dsw-alias-border-l1));border-radius:999px;padding:0 7px;line-height:17px;background:color-mix(in srgb,var(--qaw-group-accent) 7%,transparent)}
.qaw-templateGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
.qaw-templateCard{--qaw-group-accent:var(--dsw-alias-label-secondary);position:relative;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:linear-gradient(180deg,color-mix(in srgb,var(--qaw-group-accent) 5%,transparent),transparent 92px),var(--dsw-alias-bg-layer-1);padding:13px;display:flex;flex-direction:column;gap:8px;transition:transform .16s,border-color .16s,box-shadow .16s}
.qaw-templateCard::before{content:'';position:absolute;inset:0 0 auto;height:2px;background:linear-gradient(90deg,var(--qaw-group-accent),color-mix(in srgb,var(--qaw-group-accent) 20%,transparent) 58%,transparent);opacity:.85}
.qaw-templateCard:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--qaw-group-accent) 40%,var(--dsw-alias-border-l1));box-shadow:0 12px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent)}
.qaw-templateTitle{font-size:13px;font-weight:600;line-height:1.35}
.qaw-templateDesc{font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.5;min-height:34px}
.qaw-promptPreview{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 9px;white-space:pre-wrap;max-height:72px;overflow:hidden;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.qaw-templateFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;row-gap:6px;margin-top:auto}
.qaw-templateFoot > div{margin-left:auto}
.qaw-guideGrid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(280px,.8fr);gap:14px;align-items:start}
.qaw-stepList{display:flex;flex-direction:column;gap:0}
.qaw-stepItem{position:relative;display:flex;gap:11px;padding-bottom:16px}
.qaw-stepItem:last-child{padding-bottom:2px}
.qaw-stepNo{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;flex:none;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary);font-size:11px;font-weight:600}
.qaw-stepBody{flex:1;min-width:0;padding-top:1px}
.qaw-stepTitle{font-size:12.5px;font-weight:600}
.qaw-stepDesc{font-size:11.5px;color:var(--dsw-alias-label-secondary);margin-top:2px;line-height:1.55}
.qaw-tips{display:flex;flex-direction:column;gap:9px}
.qaw-tip{display:flex;gap:8px;font-size:11.5px}
.qaw-tipDot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);margin-top:6px;flex:none}
.qaw-tip b{display:block;font-size:12px;font-weight:500;margin-bottom:1px}
.qaw-tip span{color:var(--dsw-alias-label-secondary)}
.qaw-example{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.55;white-space:pre-wrap;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px;color:var(--dsw-alias-label-secondary);max-height:210px;overflow:auto}
.qaw-note{display:flex;gap:8px;padding:10px 11px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 28%,var(--dsw-alias-border-l1));border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent);font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.55}
.qaw-note svg{color:var(--dsw-alias-state-warn-primary);flex:none;margin-top:1px}
.qaw-cardBody > .qaw-note{margin-top:10px}
.qaw-recentList{display:flex;flex-direction:column}
.qaw-recentRow{display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-recentRow:last-child{border-bottom:0;padding-bottom:0}
.qaw-recentBody{flex:1;min-width:0}
.qaw-recentTitle{font-size:12px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.qaw-recentMeta{font-size:10.5px;color:var(--dsw-alias-label-secondary);margin-top:2px;display:flex;gap:7px;flex-wrap:wrap}
.qaw-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:34px 20px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center}
.qaw-emptyIcon{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 10%,transparent)}
.qaw-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:22px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;color:var(--dsw-alias-label-secondary)}
.qaw-scrim{position:fixed;inset:0;z-index:900;background:rgba(8,12,20,.38);backdrop-filter:blur(1px);display:grid;place-items:center;padding:20px;padding-top:var(--dsh-frame-overlay-top,20px);overflow:auto;animation:qawFade .15s ease}
.qaw-scrim--drawer{display:flex;align-items:stretch;justify-content:flex-end;top:var(--dsh-frame-chrome-top,0px);padding:0}
.qaw-modal{width:min(540px,100%);max-height:min(88vh,calc(100dvh - 32px));overflow:auto;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.24);animation:qawPop .16s ease}
.qaw-modal--detail{width:min(640px,100%)}
.qaw-detailHeadMain{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.qaw-modalBody--detail{gap:0;padding:16px 18px 18px}
.qaw-modalBody--detail .qaw-field{margin-bottom:12px}
.qaw-modalBody--detail .qaw-drawerSection{margin-top:4px;margin-bottom:14px}
.qaw-textarea--detail{min-height:180px;max-height:min(38vh,320px);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.qaw-modalHead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:15px 18px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-modalTitle{font-size:15px;font-weight:600}
.qaw-modalBody{padding:16px 18px;display:flex;flex-direction:column;gap:12px}
.qaw-field{display:flex;flex-direction:column;gap:5px}
.qaw-fieldLabel{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.qaw-count{align-self:flex-end;margin-top:1px;font-size:12px;line-height:1.3;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qaw-count--warn{color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dsw-alias-label-primary))}
.qaw-count--error{color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 55%,var(--dsw-alias-label-primary));font-weight:600}
.qaw-fieldRow{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.qaw-textarea--sm{min-height:84px;font-size:12.5px}
.qaw-modalFoot{display:flex;justify-content:flex-end;gap:8px;padding:13px 18px;border-top:1px solid var(--dsw-alias-border-l1)}
.qaw-errorText{font-size:11.5px;color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 55%,var(--dsw-alias-label-primary))}
.qaw-drawer{width:min(460px,94vw);height:100%;max-height:100dvh;display:flex;flex-direction:column;overflow:hidden;background:var(--dsw-alias-bg-layer-1);border-left:1px solid var(--dsw-alias-border-l2);box-shadow:-18px 0 50px rgba(0,0,0,.18);animation:qawSlide .18s ease}
.qaw-drawerHead{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex:none;padding:16px 18px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qaw-drawerTitle{font-size:15px;font-weight:600;line-height:1.4}
.qaw-drawerBody{flex:1 1 auto;min-height:0;overflow:auto;padding:15px 18px 24px}
.qaw-drawerFoot{display:flex;gap:8px;flex:none;padding:12px 18px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.qaw-drawerFoot .qaw-btn{flex:1;justify-content:center}
.qaw-drawerSection{margin-top:18px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1)}
.qaw-drawerSectionTitle{font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);text-transform:uppercase;letter-spacing:.04em;margin-bottom:8px}
.qaw-drawerPrompt{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.55;white-space:pre-wrap;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px;color:var(--dsw-alias-label-secondary);max-height:260px;overflow:auto}
.qaw-toast{position:fixed;left:50%;bottom:28px;z-index:1000;display:flex;align-items:center;gap:8px;max-width:min(560px,90vw);padding:9px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 30px rgba(0,0,0,.2);font-size:12.5px;animation:qawToastIn .16s ease;transform:translateX(-50%)}
.qaw-toastIcon{display:grid;place-items:center;color:var(--dsw-alias-state-success-primary);flex:none}
.qaw-toast--warn .qaw-toastIcon{color:var(--dsw-alias-state-warn-primary)}
.qaw-toast--error .qaw-toastIcon{color:var(--dsw-alias-state-error-primary)}
.qaw-spin{width:12px;height:12px;border-radius:50%;border:2px solid color-mix(in srgb,var(--qaw-on-brand) 35%,transparent);border-top-color:var(--qaw-on-brand);animation:qawSpin .7s linear infinite;flex:none}
@keyframes qawSpin{to{transform:rotate(360deg)}}
@keyframes qawFade{from{opacity:0}to{opacity:1}}
@keyframes qawPop{from{opacity:0;transform:translateY(4px) scale(.995)}to{opacity:1;transform:none}}
@keyframes qawSlide{from{transform:translateX(16px);opacity:0}to{transform:none;opacity:1}}
@keyframes qawToastIn{from{opacity:0;transform:translate(-50%,5px)}to{opacity:1;transform:translate(-50%,0)}}
@media (max-width:1080px){.qaw-overview{grid-template-columns:1fr}.qaw-kpis{grid-template-columns:repeat(2,1fr)}.qaw-guideGrid{grid-template-columns:1fr}}
@media (max-width:860px){.qaw-split{grid-template-columns:1fr}.qaw-skillGrid{grid-template-columns:1fr}.qaw-templateGrid{grid-template-columns:1fr}}
@media (max-width:680px){.qaw-page{padding:16px 14px 34px}.qaw-title{font-size:19px}.qaw-actions{width:100%}.qaw-kpis{grid-template-columns:1fr 1fr}.qaw-fieldRow{grid-template-columns:1fr}.qaw-composerBar{flex-direction:column;align-items:stretch}.qaw-composerBar .qaw-combo{max-width:240px;flex:1 1 160px}.qaw-composerBar .qaw-btn{width:100%;justify-content:center}.qaw-totop{right:14px;bottom:18px;width:36px;height:36px}}
.qaw-tableWrap{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:auto}
.qaw-pager{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 2px 0}
.qaw-pager .qaw-spacer{flex:1}
.qaw-pager .qaw-input{width:74px;flex:0 0 auto;text-align:center}
.qaw-pager .qaw-combo{min-width:96px;max-width:96px;flex:0 0 auto}
.qaw-jump{display:inline-flex;align-items:center;gap:6px}
.qaw-pageSize{display:inline-flex;align-items:center;gap:6px}
.qaw-table{width:100%;border-collapse:collapse;font-size:12.5px}
.qaw-table th{text-align:left;font-weight:500;font-size:11.5px;color:var(--dsw-alias-label-secondary);padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);white-space:nowrap}
.qaw-table td{padding:7px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);vertical-align:middle}
.qaw-table tbody tr:last-child td{border-bottom:none}
.qaw-table tbody tr:hover td{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,transparent)}
.qaw-groupCell{display:flex;align-items:center;gap:8px;min-width:0}
.qaw-groupCellIcon{display:grid;place-items:center;width:22px;height:22px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 10%,transparent);color:var(--dsw-alias-label-secondary);flex:none}
.qaw-groupCellName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qaw-groupActions{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
`;

    /* ------------------------------------------------------------------ */
    /* Building blocks                                                     */
    /* ------------------------------------------------------------------ */

    const ICON_PATHS = {
      grid: ['M2.5 2.5h4v4h-4z', 'M9.5 2.5h4v4h-4z', 'M2.5 9.5h4v4h-4z', 'M9.5 9.5h4v4h-4z'],
      doc: ['M4 1.8h5l3 3v9.4H4z', 'M9 1.8v3.2h3', 'M6 8.2h4', 'M6 10.6h4'],
      bug: ['M5.2 4.2a2.8 2.8 0 0 1 5.6 0v1H5.2z', 'M4 5.2h8v3.2a4 4 0 0 1-8 0z', 'M4 6.5H2.4', 'M12 6.5h1.6', 'M4.4 10.4 2.9 11.9', 'M11.6 10.4l1.5 1.5', 'M6.2 14v-1.2', 'M9.8 14v-1.2'],
      kanban: ['M2.5 3h3v10h-3z', 'M6.5 3h3v6h-3z', 'M10.5 3h3v8h-3z'],
      chart: ['M2.5 13.5h11', 'M4 11V7', 'M7 11V4.5', 'M10 11V6', 'M13 11V2.8'],
      search: ['M7 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6z', 'M10.6 10.6 14 14'],
      plus: ['M8 3v10', 'M3 8h10'],
      close: ['M4 4l8 8', 'M12 4l-8 8'],
      check: ['M3 8.4l3.2 3.2L13 4.8'],
      alert: ['M8 2.2 14.4 13.6H1.6z', 'M8 6.2v3.4', 'M8 11.7v.01'],
      clock: ['M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z', 'M8 4.6V8l2.4 1.5'],
      calendar: ['M2.5 4.2h11v9.3h-11z', 'M2.5 7h11', 'M5.2 2.4v3', 'M10.8 2.4v3'],
      chevron: ['M4 6.2 8 10.2l4-4'],
      arrow: ['M3 8h9.5', 'M9.3 4.4 12.9 8l-3.6 3.6'],
      up: ['M8 13.2V3.4', 'M4.2 7.2 8 3.4l3.8 3.8'],
      more: ['M4 8h.01', 'M8 8h.01', 'M12 8h.01'],
      play: ['M5.2 3.6 12 8l-6.8 4.4z'],
      copy: ['M5.5 5.5h8v8h-8z', 'M10.5 5.5v-3h-8v8h3'],
      edit: ['M3 13h2.4L12.8 5.6a1.7 1.7 0 0 0-2.4-2.4L3 10.6z', 'M9.6 3.8l2.6 2.6'],
      trash: ['M3 4.5h10', 'M6 4.5V3h4v1.5', 'M4.5 4.5l.6 8.5h5.8l.6-8.5', 'M6.5 7v3.5', 'M9.5 7v3.5'],
      refresh: ['M13 8a5 5 0 1 1-1.5-3.6', 'M13 2.6V5h-2.4'],
      filter: ['M2.5 3h11L9.5 8.2v4.3l-3 1.6V8.2z'],
      shield: ['M8 1.8 13 3.8v4.4c0 3.2-2.4 5.4-5 6.4-2.6-1-5-3.2-5-6.4V3.8z', 'M5.6 8l1.8 1.8 3.2-3.6'],
      folder: ['M2 4.2h4.2l1.4 1.8H14v7.2H2z'],
      user: ['M8 2.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z', 'M3 13.6c0-2.4 2.2-4.2 5-4.2s5 1.8 5 4.2'],
      download: ['M8 2.5v8', 'M4.8 7.4 8 10.6l3.2-3.2', 'M3 13.2h10'],
      upload: ['M8 13V5', 'M4.8 8.2 8 5l3.2 3.2', 'M3 2.8h10'],
      spark: ['M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4z'],
      target: ['M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z', 'M8 4.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z', 'M8 7.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2z'],
      layers: ['M8 2 14 5.2 8 8.4 2 5.2z', 'M2 8.2 8 11.4l6-3.2', 'M2 11.2 8 14.4l6-3.2'],
      dot: ['M8 8h.01'],
      info: ['M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z', 'M8 7.2v4', 'M8 4.8v.01'],
      terminal: ['M2.5 3.5h11v9h-11z', 'M5 7l2 1.8-2 1.8', 'M8.5 10.6h2.5'],
      braces: ['M6 2.5c-1.7 0-2 .9-2 2.4v1.4c0 .9-.5 1.3-1.3 1.3v1.2c.8 0 1.3.4 1.3 1.3v1.5c0 1.5.3 2.4 2 2.4', 'M10 2.5c1.7 0 2 .9 2 2.4v1.4c0 .9.5 1.3 1.3 1.3v1.2c-.8 0-1.3.4-1.3 1.3v1.5c0 1.5-.3 2.4-2 2.4'],
      database: ['M8 2c3 0 5 .7 5 1.7S11 5.4 8 5.4 3 4.7 3 3.7 5 2 8 2z', 'M3 3.7v8.6c0 1 2 1.7 5 1.7s5-.7 5-1.7V3.7', 'M3 8c0 1 2 1.7 5 1.7S13 9 13 8'],
      wand: ['M2.8 13.2 10.6 5.4', 'M9.2 3.2l.9 1.8 1.8.9-1.8.9-.9 1.8-.9-1.8-1.8-.9 1.8-.9z', 'M12.4 9.6l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z'],
    };

    function Icon({ name, size = 16, strokeWidth = 1.6, className }) {
      const paths = ICON_PATHS[name] || ICON_PATHS.dot;
      const sw = name === 'more' || name === 'dot' ? 2.2 : strokeWidth;
      return h('svg', {
        className, width: size, height: size, viewBox: '0 0 16 16',
        fill: 'none', stroke: 'currentColor', strokeWidth: sw,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      }, paths.map((d, index) => h('path', { key: index, d })));
    }

    function SidebarIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.2,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      },
      h('rect', { x: 3.1, y: 2.5, width: 9.8, height: 11.9, rx: 1.7 }),
      h('path', { d: 'M5.9 2.5V2a1 1 0 0 1 1-1h2.2a1 1 0 0 1 1 1v.5' }),
      h('path', { d: 'M5.7 8.5l1.7 1.7 3.2-3.6' }));
    }

    function Chip({ tone = 'neutral', dot = false, children }) {
      return h('span', { className: 'qaw-badge ' + toneClass(tone) },
        dot ? h('span', { className: 'qaw-dot' }) : null,
        children);
    }

    function toneVar(tone) {
      switch (tone) {
        case 'success': return 'var(--dsw-alias-state-success-primary)';
        case 'warn': return 'var(--dsw-alias-state-warn-primary)';
        case 'error': return 'var(--dsw-alias-state-error-primary)';
        case 'idle': return 'var(--dsw-alias-state-idle-primary)';
        case 'brand': return 'var(--dsw-alias-brand-primary)';
        default: return 'var(--dsw-alias-label-secondary)';
      }
    }

    function Card({ title, icon, sub, action, children, flush }) {
      return h('section', { className: 'qaw-card' },
        h('div', { className: 'qaw-cardHead' },
          h('div', { className: 'qaw-cardTitle' },
            icon ? h(Icon, { name: icon, size: 14 }) : null,
            h('span', null, title),
            sub ? h('span', { className: 'qaw-cardSub' }, sub) : null),
          action || null),
        h('div', { className: 'qaw-cardBody' + (flush ? ' qaw-cardBody--flush' : '') }, children));
    }

    /**
     * `used / max` counter for a free-text field: amber from 90% and red at the
     * limit, plus a note when the browser clamped a paste.
     */
    function CharCount({ t, value, max, clamped }) {
      const used = String(value == null ? '' : value).length;
      const ratio = max > 0 ? used / max : 0;
      const tone = used >= max ? 'error' : (ratio >= 0.9 ? 'warn' : 'idle');
      return h('span', { className: 'qaw-count qaw-count--' + tone },
        used + ' / ' + max,
        clamped ? ' · ' + t('已按上限截断') : '');
    }

    /**
     * Whether this paste would overflow the field. The browser clamps the value
     * silently, so the dialog shows the truncation note instead.
     */
    function pasteOverflows(event, max) {
      const clipboard = event && event.clipboardData;
      if (!clipboard || typeof clipboard.getData !== 'function') return false;
      const pasted = String(clipboard.getData('text') || '');
      if (!pasted) return false;
      const target = event.target || {};
      const current = typeof target.value === 'string' ? target.value : '';
      const start = Number.isInteger(target.selectionStart) ? target.selectionStart : current.length;
      const end = Number.isInteger(target.selectionEnd) ? target.selectionEnd : start;
      const replaced = Math.max(0, end - start);
      return current.length - replaced + pasted.length > max;
    }
    /**
     * Searchable select used by every dropdown on this page: a button shows the
     * current value, and the panel filters as you type while keeping a fixed
     * list height (`--qaw-combo-list-h`) so long skill lists never stretch a
     * dialog. Keyboard: ↑/↓ move, Enter picks, Esc closes.
     */
    function Combo({
      t, id, value, options, onChange, placeholder, block, disabled, ariaLabel,
    }) {
      // Panel state stays local to one combobox.
      const [open, setOpen] = React.useState(false);
      const [query, setQuery] = React.useState('');
      const [active, setActive] = React.useState(0);
      const wrapRef = React.useRef(null);
      const searchRef = React.useRef(null);
      const list = (Array.isArray(options) ? options : []).filter(Boolean);
      const searchable = list.length > 3;
      const current = list.find((item) => item.value === value) || null;
      const needle = String(query || '').trim().toLowerCase();
      // Only the visible label and the grey hint are searchable: internal ids
      // (created groups carry generated ids like `group-mxfr8k7p-acr8wo`) must
      // never match, or typing a digit would surface unrelated options.
      const filtered = needle
        ? list.filter((item) => (
          String(item.label || '') + ' ' + String(item.hint || '')
        ).toLowerCase().includes(needle))
        : list;
      const shown = current ? current.label : (placeholder || '');

      function closePanel() {
        setOpen(false);
        setQuery('');
        setActive(0);
      }

      function openPanel() {
        if (disabled) return;
        setOpen(true);
        setQuery('');
        setActive(Math.max(0, list.findIndex((item) => item.value === value)));
        setTimeout(() => {
          const node = searchRef.current;
          if (node && typeof node.focus === 'function') node.focus();
        }, 0);
      }

      function pick(next) {
        onChange(next);
        closePanel();
      }

      function move(delta, total) {
        if (!total) return;
        setActive((index) => {
          const next = index + delta;
          if (next < 0) return total - 1;
          if (next >= total) return 0;
          return next;
        });
      }

      function onPanelKey(event) {
        if (event.key === 'ArrowDown') { event.preventDefault(); move(1, filtered.length); return; }
        if (event.key === 'ArrowUp') { event.preventDefault(); move(-1, filtered.length); return; }
        if (event.key === 'Enter') {
          event.preventDefault();
          const item = filtered[Math.min(active, filtered.length - 1)];
          if (item) pick(item.value);
          return;
        }
        if (event.key === 'Escape') { event.preventDefault(); closePanel(); }
      }

      React.useEffect(() => {
        if (!open) return undefined;
        const onOutside = (event) => {
          const node = wrapRef.current;
          if (node && typeof node.contains === 'function' && !node.contains(event.target)) closePanel();
        };
        if (typeof document !== 'undefined') document.addEventListener('mousedown', onOutside);
        return () => {
          if (typeof document !== 'undefined') document.removeEventListener('mousedown', onOutside);
        };
      }, [open]);

      return h('div', {
        className: 'qaw-combo' + (block ? ' qaw-combo--block' : ''),
        ref: wrapRef,
      },
      h('button', {
        type: 'button', id, disabled: !!disabled,
        className: 'qaw-comboBtn' + (open ? ' qaw-comboBtn--open' : ''),
        'aria-haspopup': 'listbox',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': ariaLabel || undefined,
        onClick: () => (open ? closePanel() : openPanel()),
        onKeyDown: (event) => {
          if (disabled) return;
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            openPanel();
          }
        },
      },
      h('span', {
        className: 'qaw-comboValue' + (current ? '' : ' qaw-comboValue--empty'),
      }, shown),
      h(Icon, { name: 'chevron', size: 12, className: 'qaw-comboArrow' })),
      h('div', {
        className: 'qaw-comboPanel' + (open ? ' qaw-comboPanel--open' : ''),
        role: 'listbox',
        'aria-hidden': open ? 'false' : 'true',
      },
      searchable
        ? h('div', { className: 'qaw-comboSearchWrap' },
          h(Icon, { name: 'search', size: 12, className: 'qaw-comboSearchIcon' }),
          h('input', {
            ref: searchRef, className: 'qaw-comboSearch', value: query,
            placeholder: t('输入关键词筛选'),
            'aria-label': t('输入关键词筛选'),
            onChange: (event) => { setQuery(event.target.value); setActive(0); },
            onKeyDown: onPanelKey,
          }))
        : null,
      h('div', { className: 'qaw-comboList' },
        filtered.length
          ? filtered.map((item, index) => h('button', {
            key: item.value,
            type: 'button',
            role: 'option',
            'aria-selected': item.value === value ? 'true' : 'false',
            className: 'qaw-comboOption'
              + (item.value === value ? ' qaw-comboOption--selected' : '')
              + (index === active ? ' qaw-comboOption--active' : ''),
            title: item.hint || item.label,
            onClick: () => pick(item.value),
            onMouseEnter: () => setActive(index),
          },
          h('span', { className: 'qaw-comboOptionLabel' }, item.label),
          item.hint ? h('span', { className: 'qaw-comboOptionHint' }, item.hint) : null,
          item.value === value ? h(Icon, { name: 'check', size: 12 }) : null))
          : h('div', { className: 'qaw-comboEmpty' }, t('没有匹配的选项')))));
    }
    function Kpi({ icon, label, value, foot, onClick }) {
      const body = [
        h('div', { className: 'qaw-kpiHead', key: 'head' },
          h('span', { className: 'qaw-kpiIcon' }, h(Icon, { name: icon, size: 13 })),
          h('span', null, label)),
        h('div', { className: 'qaw-kpiValue', key: 'value' }, value),
        h('div', { className: 'qaw-kpiFoot', key: 'foot' }, foot),
      ];
      if (!onClick) return h('div', { className: 'qaw-kpi' }, body);
      return h('button', {
        type: 'button', className: 'qaw-kpi qaw-kpi--link',
        title: label, 'aria-label': label, onClick,
      }, body);
    }

    function EmptyState({ icon = 'search', title, hint }) {
      return h('div', { className: 'qaw-empty' },
        h('span', { className: 'qaw-emptyIcon' }, h(Icon, { name: icon, size: 16 })),
        h('span', null, title),
        hint ? h('span', null, hint) : null);
    }

    function SkillIcon({ skill, size = 34 }) {
      const tone = skill.tone || categoryTone(skill.category);
      const initial = firstInitial(skill.title || skill.name);
      return h('span', {
        className: 'qaw-skillIcon qaw-skillIcon--initial',
        'aria-hidden': true,
        style: {
          width: size, height: size,
          borderRadius: Math.max(7, Math.round(size * 0.27)),
          fontSize: Math.round(size * 0.44),
          background: `color-mix(in srgb, ${toneVar(tone)} 13%, transparent)`,
          border: `1px solid color-mix(in srgb, ${toneVar(tone)} 30%, transparent)`,
          color: 'var(--dsw-alias-label-primary)',
        },
      }, initial);
    }

    function Message({ text, tone = 'success' }) {
      const color = toneVar(tone);
      return h('div', { className: 'qaw-note' },
        h(Icon, { name: 'info', size: 13, className: 'qaw-noteIcon' }),
        h('span', null, text));
    }

    /* ------------------------------------------------------------------ */
    /* Overview                                                            */
    /* ------------------------------------------------------------------ */

    function Overview({
      t, skills, templates, groups, launches, skillState, draft, setDraft, skillId, setSkillId,
      templateId, setTemplateId, onLaunch, onFillTemplate, onOpenSkill, onClearLaunches,
      onRefreshSkillStates, onChangeSkillState, onChangeAllSkillStates, focusTick, go,
    }) {
      const textareaRef = React.useRef(null);
      const [switchQuery, setSwitchQuery] = React.useState('');
      React.useEffect(() => {
        if (focusTick > 0 && textareaRef.current) textareaRef.current.focus();
      }, [focusTick]);
      // The switch card holds every registered skill, so it filters and scrolls
      // like the other long lists instead of pushing the page down.
      const switchAll = React.useMemo(
        () => (Array.isArray(skillState.skills) ? skillState.skills : []),
        [skillState],
      );
      const switchNeedle = switchQuery.trim().toLowerCase();
      const switchTotal = switchAll.length;
      const switchCounts = React.useMemo(() => switchAll.reduce((acc, item) => {
        const key = item.state === 'manual' || item.state === 'disabled' ? item.state : 'enabled';
        acc[key] += 1;
        return acc;
      }, { enabled: 0, manual: 0, disabled: 0 }), [switchAll]);
      const switchRows = React.useMemo(() => switchAll
        .map((item) => ({
          item,
          title: ((skills.find((skill) => skill.name === item.name) || {}).title) || item.name,
        }))
        .filter(({ item, title }) => !switchNeedle
          || item.name.toLowerCase().includes(switchNeedle)
          || String(title).toLowerCase().includes(switchNeedle)), [switchAll, skills, switchNeedle]);
      const selectedSkill = skills.find((item) => item.id === skillId) || null;
      // A random three prompt templates; reshuffled only when the template set
      // itself changes, so re-renders do not make the list jump around.
      const templateKey = (Array.isArray(templates) ? templates : []).map((item) => item.id).join('|');
      const suggested = React.useMemo(() => {
        const pool = (Array.isArray(templates) ? templates : [])
          .filter((item) => item && typeof item.prompt === 'string' && item.prompt.trim());
        for (let index = pool.length - 1; index > 0; index -= 1) {
          const swap = Math.floor(Math.random() * (index + 1));
          const picked = pool[index];
          pool[index] = pool[swap];
          pool[swap] = picked;
        }
        return pool.slice(0, 3);
      }, [templateKey]);
      // A template carries a group id, not a group object, so the row meta line
      // resolves the label here and falls back to 其他 when the group is gone.
      const templateGroupName = (template) => {
        const group = (Array.isArray(groups) ? groups : []).find((item) => item && item.id === template.group);
        return group ? t(group.name) : t('其他');
      };
      // A disabled skill is absent from every session catalog, so it must not be
      // counted as available either.
      const availableSkills = (Array.isArray(skills) ? skills : [])
        .filter((item) => item && item.state !== 'disabled').length;
      const groupStats = React.useMemo(() => {
        const list = Array.isArray(groups) ? groups : [];
        return {
          total: list.length,
          skill: groupsOfKind(list, 'skill').length,
          prompt: groupsOfKind(list, 'prompt').length,
        };
      }, [groups]);
      const chooseTemplate = (id) => {
        setTemplateId(id);
        const template = templates.find((item) => item.id === id);
        if (!template) return;
        setDraft(template.prompt);
        setSkillId(template.skillId === 'auto' || skills.some((item) => item.id === template.skillId)
          ? template.skillId
          : 'auto');
      };
      return h('div', { className: 'qaw-overview' },
        h('div', { className: 'qaw-maincol' },
          h('section', { className: 'qaw-hero' },
            h('span', { className: 'qaw-heroBadge' }, h(Icon, { name: 'spark', size: 12 }), 'AI QA COPILOT'),
            h('div', { className: 'qaw-heroTitle' }, t('把测试任务交给 AI，从一个对话开始')),
            h('div', { className: 'qaw-heroText' }, t('补全上下文、挑一个模板，任务会填入当前工作区的新会话草稿。')),
            h('div', { className: 'qaw-composer' },
              h('textarea', {
                ref: textareaRef,
                className: 'qaw-textarea',
                value: draft,
                placeholder: t('描述功能、粘贴需求 / 接口文档，或写下要验证的风险…'),
                onChange: (event) => setDraft(event.target.value),
                'aria-label': t('描述你的测试任务'),
              }),
              h('div', { className: 'qaw-composerBar' },
                h(Combo, {
                  t, id: 'qaw-composer-template', value: templateId,
                  ariaLabel: t('提示词模板'),
                  options: [{ value: '', label: t('提示词模板') }]
                    .concat(templates.map((item) => ({ value: item.id, label: item.title }))),
                  onChange: chooseTemplate,
                }),
                h('span', { className: 'qaw-spacer' }),
                h('button', {
                  type: 'button', className: 'qaw-btn qaw-btn--primary',
                  disabled: !draft.trim(),
                  onClick: () => onLaunch(draft, selectedSkill),
                },
                h(Icon, { name: 'spark', size: 13 }), t('在对话中开始'))),
              h('div', { className: 'qaw-composerHint' },
                h(Icon, { name: 'info', size: 12 }),
                t('任务会填入当前工作区的新会话草稿，确认后再发送。')))),
          h('div', { className: 'qaw-kpis' },
            h(Kpi, { icon: 'layers', label: t('可用技能'), value: availableSkills, foot: t('技能库') }),
            h(Kpi, { icon: 'doc', label: t('提示词模板'), value: templates.length, foot: t('提示词') }),
            h(Kpi, {
              icon: 'folder', label: t('分组数据'), value: groupStats.total,
              foot: t('技能 {skill} · 提示词 {prompt}')
                .replace('{skill}', groupStats.skill)
                .replace('{prompt}', groupStats.prompt),
              onClick: () => go('groups'),
            }),
            h(Kpi, { icon: 'clock', label: t('最近发起'), value: launches.length, foot: t('最近发起') })),
          h(Card, {
            title: t('技能开关'), icon: 'shield',
            sub: skillState.loaded && switchTotal
              ? t('启用 {on} · 仅手动 {manual} · 禁用 {off}')
                .replace('{on}', switchCounts.enabled)
                .replace('{manual}', switchCounts.manual)
                .replace('{off}', switchCounts.disabled)
              : null,
            action: h('button', {
              type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
              title: t('刷新'),
              onClick: onRefreshSkillStates,
            }, h(Icon, { name: 'refresh', size: 12 }), t('刷新')),
          },
          skillState.loaded && skillState.available && switchTotal
            ? h('div', { className: 'qaw-switchList' },
              h('div', { className: 'qaw-switchBar' },
                h('div', { className: 'qaw-search', style: { flex: '1 1 200px' } },
                  h(Icon, { name: 'search', size: 13 }),
                  h('input', {
                    type: 'search', className: 'qaw-input qaw-input--search',
                    value: switchQuery, autoComplete: 'off',
                    placeholder: t('输入关键词筛选'),
                    'aria-label': t('筛选技能'),
                    onChange: (event) => setSwitchQuery(event.target.value),
                  })),
                h('span', { className: 'qaw-spacer' }),
                h('span', { className: 'qaw-cardSub' },
                  t('匹配 {n} / {m}')
                    .replace('{n}', switchRows.length)
                    .replace('{m}', switchTotal)),
                h('div', { className: 'qaw-bulk', role: 'group', 'aria-label': t('批量设置') },
                  h('button', {
                    type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                    title: t('把所有技能设为启用'),
                    onClick: () => onChangeAllSkillStates('enabled'),
                  }, t('全部启用')),
                  h('button', {
                    type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                    title: t('把所有技能设为仅手动'),
                    onClick: () => onChangeAllSkillStates('manual'),
                  }, t('全部仅手动')),
                  h('button', {
                    type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                    title: t('把所有技能设为禁用'),
                    onClick: () => onChangeAllSkillStates('disabled'),
                  }, t('全部禁用')))),
              h('div', { className: 'qaw-switchRows' },
                switchRows.length
                  ? switchRows.map((row) => h(SkillStateRow, {
                    key: row.item.name, t, item: row.item, title: row.title,
                    onSet: onChangeSkillState,
                  }))
                  : h(EmptyState, { icon: 'search', title: t('没有匹配的技能') })))
            : h('div', { className: 'qaw-switchList' }, h(SkillStateEmpty, { t, state: skillState })),
          h(Message, { text: t('「仅手动」只禁止 AI 自动挑选，「禁用」会从所有会话的技能目录移除；两者都不动磁盘文件。') }),
          h(Message, { text: t('这些开关只管技能目录，模型若直接读取 skills/ 下的文件仍可能用上它。') }),
          h(Message, { text: t('手动调用：在会话里输入 /技能名（英文名，见每行），中文标题不能触发。') }))),
        h('aside', { className: 'qaw-sidecol' },
          h(Card, {
            title: t('推荐提示词'), icon: 'doc',
            action: h('button', {
              type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
              onClick: () => go('prompts'),
            }, t('提示词')),
          },
          suggested.length
            ? suggested.map((template) => h('div', { key: template.id, className: 'qaw-skillRow' },
              h('span', { className: 'qaw-skillRowIcon' }, h(Icon, { name: 'doc', size: 14 })),
              h('div', { className: 'qaw-skillRowBody' },
                h('div', { className: 'qaw-skillRowName' }, template.custom ? template.title : t(template.title)),
                h('div', { className: 'qaw-skillRowMeta' }, templateGroupName(template))),
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--sm',
                onClick: () => onFillTemplate(template),
              }, t('使用'))))
            : h(EmptyState, {
              icon: 'doc', title: t('还没有可用提示词'),
              hint: t('到提示词页添加或导入一个模板。'),
            }),
          h(Message, { text: t('「使用」会把该提示词填入任务编辑框，替换其中已有内容。') })),
          h(Card, {
            title: t('最近发起'), icon: 'clock',
            action: launches.length
              ? h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                onClick: onClearLaunches,
              }, t('清空记录'))
              : null,
          },
          launches.length
            ? h('div', { className: 'qaw-recentList' },
              launches.slice(0, RECENT_LIMIT).map((entry) => h('div', { key: entry.id, className: 'qaw-recentRow' },
                h('div', { className: 'qaw-recentBody' },
                  h('div', { className: 'qaw-recentTitle' }, entry.title),
                  h('div', { className: 'qaw-recentMeta' },
                    h('span', null, entry.skillTitle),
                    h('span', null, entry.time))),
                h('button', {
                  type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                  title: t('再次发起'), 'aria-label': t('再次发起'),
                  onClick: () => onLaunch(entry.task, skills.find((item) => item.id === entry.skillId) || null),
                }, h(Icon, { name: 'refresh', size: 12 })))))
            : h(EmptyState, { icon: 'clock', title: t('最近发起为空'), hint: t('从任务编辑框或技能库开始第一个任务。') }))));
    }

    /* ------------------------------------------------------------------ */
    /* Skills                                                              */
    /* ------------------------------------------------------------------ */

    function SkillCard({ t, skill, groups, onUse, onOpen, onEdit, onDelete, onDeleteBuiltin }) {
      const [confirming, setConfirming] = React.useState(false);
      const off = skill.state === 'disabled';
      return h('article', { className: 'qaw-skillCard' + (off ? ' qaw-skillCard--off' : '') },
        h('div', { className: 'qaw-skillCardHead' },
          h(SkillIcon, { skill }),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('h3', { className: 'qaw-skillName' }, skill.title),
            h('div', { className: 'qaw-skillCode' }, skill.name)),
          skill.state === 'disabled'
            ? h(Chip, { tone: 'error' }, t('已禁用'))
            : skill.state === 'manual'
              ? h(Chip, { tone: 'warn' }, t('仅手动'))
              : (skill.installed
                ? h(Chip, { tone: 'success' }, t('已安装'))
                : (skill.custom ? h(Chip, { tone: 'neutral' }, t('自定义')) : null))),
        h('p', { className: 'qaw-skillSummary' }, skill.summary),
        h('div', { className: 'qaw-triggers' },
          h(Chip, { tone: categoryTone(skill.category) }, t(groupLabel(skill.category, groups, 'skill')))),
        h('div', { className: 'qaw-skillFoot' },
          h('button', { type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm', onClick: () => onOpen(skill.id) }, t('查看')),
          skill.custom
            ? h('button', { type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm', onClick: () => onEdit(skill) }, t('编辑'))
            : null,
          skill.custom
            ? h('button', {
              type: 'button',
              className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
              title: skill.installed ? t('删除卡片和 skills 目录中的技能文件。') : t('删除卡片'),
              style: confirming ? { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
              onClick: () => {
                if (confirming) onDelete(skill.id, Boolean(skill.installed));
                else setConfirming(true);
              },
            }, h(Icon, { name: 'trash', size: 12 }), confirming ? t('确认删除') : t('删除'))
            : h('button', {
              type: 'button',
              className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
              title: t('删除内置技能卡片（不会删除 skills 目录，可在技能库恢复）'),
              style: confirming ? { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
              onClick: () => {
                if (confirming) onDeleteBuiltin(skill);
                else setConfirming(true);
              },
            }, h(Icon, { name: 'trash', size: 12 }), confirming ? t('确认删除') : t('删除')),
          h('button', { type: 'button', className: 'qaw-btn qaw-btn--sm qaw-btn--primary', onClick: () => onUse(skill) }, t('使用'))));
    }

    /**
     * One-line group filter. The pills scroll horizontally instead of wrapping,
     * so a long taxonomy (dozens of groups) keeps the header at a fixed height;
     * the two arrows are only enabled when there is more to scroll.
     */
    function GroupFilterBar({ t, label, groups, active, counts, total, onSelect }) {
      const navRef = React.useRef(null);
      const [edge, setEdge] = React.useState({ left: false, right: false });
      const measure = React.useCallback(() => {
        const node = navRef.current;
        if (!node || typeof node.scrollWidth !== 'number') return;
        const max = node.scrollWidth - node.clientWidth;
        const next = { left: node.scrollLeft > 2, right: max > 2 && node.scrollLeft < max - 2 };
        setEdge((previous) => (previous.left === next.left && previous.right === next.right ? previous : next));
      }, []);
      React.useEffect(() => {
        measure();
        if (typeof window === 'undefined' || !window.addEventListener) return undefined;
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
      }, [measure, groups.length, active]);
      const scrollBy = (direction) => {
        const node = navRef.current;
        if (!node) return;
        const step = Math.max(160, Math.round((node.clientWidth || 240) * 0.7));
        try {
          node.scrollBy({ left: direction * step, behavior: 'smooth' });
        } catch (error) {
          node.scrollLeft += direction * step;
        }
      };
      // 「全部分组」 stays outside the scrolling row so it is always one click
      // away, no matter how far the group pills have been scrolled.
      const allPill = h('button', {
        key: 'all', type: 'button', className: 'qaw-groupPill qaw-groupPill--fixed',
        'aria-pressed': active === 'all',
        onClick: () => onSelect('all'),
      }, h(Icon, { name: 'grid', size: 12 }), t('全部分组'), h('span', { className: 'qaw-groupPillCount' }, total));
      const pills = groups.map((group) => h('button', {
        key: group.id, type: 'button', className: 'qaw-groupPill',
        'data-group': group.id, 'aria-pressed': active === group.id,
        onClick: () => onSelect(group.id),
      }, h(Icon, { name: groupIcon(group.id), size: 12 }), t(group.name),
      h('span', { className: 'qaw-groupPillCount' }, counts(group.id))));
      const leftArrow = h('button', {
        type: 'button', className: 'qaw-groupArrow', 'aria-label': t('向前'),
        title: t('向前'), disabled: !edge.left,
        onClick: () => scrollBy(-1),
      }, h(Icon, { name: 'chevron', size: 12, className: 'qaw-chevron--left' }));
      const rightArrow = h('button', {
        type: 'button', className: 'qaw-groupArrow', 'aria-label': t('向后'),
        title: t('向后'), disabled: !edge.right,
        onClick: () => scrollBy(1),
      }, h(Icon, { name: 'chevron', size: 12, className: 'qaw-chevron--right' }));
      const nav = h('div', {
        ref: navRef, className: 'qaw-groupNav', role: 'group',
        'aria-label': t('按分组筛选'), onScroll: measure,
      }, pills);
      const shell = h('div', { className: 'qaw-groupNavShell' }, leftArrow, nav, rightArrow);
      return h('div', { className: 'qaw-groupNavRow' },
        h('span', { className: 'qaw-mini' }, h(Icon, { name: 'layers', size: 12 }), t(label)),
        allPill,
        shell);
    }

    function SkillsView({ t, skills, groups, query, setQuery, category, setCategory, onUse, onOpen, onEdit, onDelete, onAdd, onDeleteBuiltin, hiddenSkills, onRestoreBuiltin }) {
      const needle = query.trim().toLowerCase();
      const filtered = skills.filter((skill) => {
        if (category !== 'all' && skill.category !== category) return false;
        if (!needle) return true;
        return [skill.title, skill.name, skill.summary, skill.category]
          .some((value) => String(value).toLowerCase().includes(needle));
      });
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(Card, {
          title: t('技能库'),
          icon: 'wand',
          sub: t('共 {n} 个技能').replace('{n}', skills.length),
          action: h('button', { type: 'button', className: 'qaw-btn qaw-btn--sm', onClick: onAdd },
            h(Icon, { name: 'plus', size: 12 }), t('新建卡片')),
          flush: true,
        },
        h('div', { className: 'qaw-toolbar' },
          h('label', { className: 'qaw-search' },
            h(Icon, { name: 'search', size: 14 }),
            h('input', {
              className: 'qaw-input qaw-input--search', type: 'search', value: query,
              placeholder: t('搜索技能或说明'),
              'aria-label': t('搜索技能或说明'),
              onChange: (event) => setQuery(event.target.value),
            })),
          h('span', { className: 'qaw-spacer' }),
          h('span', { className: 'qaw-cardSub' },
            t('内置技能随插件安装；其余为可编辑的本机卡片。'))),
        h('div', { style: { padding: '0 13px' } },
          h(GroupFilterBar, {
            t,
            label: '分组',
            groups: groupsOfKind(groups, 'skill')
              .filter((group) => skills.some((skill) => skill.category === group.id) || group.id === category),
            counts: (id) => skills.filter((skill) => skill.category === id).length,
            total: skills.length,
            active: category,
            onSelect: setCategory,
          })),
        h('div', { className: 'qaw-cardSub', style: { padding: '0 13px 12px' } },
          t('自定义卡片保存在插件的 SQLite 数据库，不会安装到 DSH 技能目录。')),
        hiddenSkills.length
          ? h('div', { className: 'qaw-cardSub', style: { padding: '0 13px 12px', display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', null, t('已删除的内置技能：{n}').replace('{n}', hiddenSkills.length)),
            h('button', {
              type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
              onClick: onRestoreBuiltin,
            }, h(Icon, { name: 'refresh', size: 12 }), t('恢复')))
          : null,
        h('div', { style: { padding: '0 13px 15px' } },
          filtered.length
            ? h('div', { className: 'qaw-skillGrid' },
              filtered.map((skill) => h(SkillCard, { key: skill.id, t, skill, groups, onUse, onOpen, onEdit, onDelete, onDeleteBuiltin })))
            : h(EmptyState, { title: t('没有匹配的技能'), hint: t('试试换个关键词，或添加一个自定义技能。') }))));
    }

    /* ------------------------------------------------------------------ */
    /* Templates                                                           */
    /* ------------------------------------------------------------------ */

    /**
     * Build the JSON backup written by **导出**. `custom` and `overrides` are
     * what an import restores; `templates` is a readable snapshot of the
     * effective template set (built-ins after overrides) so the file is never
     * empty for someone who never created a card or edited a template, and
     * `groups` records the taxonomy the file was written against.
     */
    function buildPromptExport({ templates, custom, overrides, groups }) {
      const templatesList = (Array.isArray(templates) ? templates : [])
        .filter((item) => item && item.custom !== true && typeof item.id === 'string')
        .map((item) => ({
          id: item.id,
          title: typeof item.title === 'string' ? item.title : item.id,
          desc: typeof item.desc === 'string' ? item.desc : '',
          skillId: typeof item.skillId === 'string' ? item.skillId : 'auto',
          group: typeof item.group === 'string' ? item.group : 'other',
          prompt: typeof item.prompt === 'string' ? item.prompt : '',
          edited: Boolean(overrides && typeof overrides === 'object'
            && Object.prototype.hasOwnProperty.call(overrides, item.id)),
        }));
      const customList = (Array.isArray(custom) ? custom : [])
        .filter((card) => card && typeof card.id === 'string'
          && typeof card.title === 'string' && typeof card.prompt === 'string')
        .map((card) => ({
          id: card.id,
          title: card.title,
          desc: typeof card.desc === 'string' ? card.desc : '',
          prompt: card.prompt,
          skillId: typeof card.skillId === 'string' ? card.skillId : '',
          group: typeof card.group === 'string' ? card.group : 'other',
        }));
      const overrideMap = overrides && typeof overrides === 'object' && !Array.isArray(overrides)
        ? overrides
        : {};
      const groupList = (Array.isArray(groups) ? groups : [])
        .filter((group) => group && typeof group.id === 'string')
        .map((group) => ({
          id: group.id,
          kind: group.kind,
          name: group.name,
          descr: typeof group.descr === 'string' ? group.descr : '',
        }));
      return {
        format: 'dsh-quality-workbench.prompts',
        version: 2,
        exportedAt: new Date().toISOString(),
        counts: {
          templates: templatesList.length,
          custom: customList.length,
          overrides: Object.keys(overrideMap).length,
          groups: groupList.length,
        },
        groups: groupList,
        templates: templatesList,
        custom: customList,
        overrides: overrideMap,
      };
    }

    function TemplatesView({ t, templates, skills, groups, onFill, onCopy, onAdd, onDelete, onSave, onExport, onExportFiltered, onImportFile, onDeleteBuiltin, hiddenTemplates, onRestoreBuiltin }) {
      const [confirmingId, setConfirmingId] = React.useState(null);
      const [activeGroup, setActiveGroup] = React.useState('all');
      const [keyword, setKeyword] = React.useState('');
      const [detail, setDetail] = React.useState(null);
      const [importing, setImporting] = React.useState(false);
      const fileInputRef = React.useRef(null);
      const handleImportFile = async (event) => {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file || !onImportFile) return;
        setImporting(true);
        try {
          await onImportFile(file);
        } finally {
          setImporting(false);
        }
      };
      const templateTitle = (template) => (template.custom ? template.title : t(template.title));
      const templateDesc = (template) => (template.custom ? template.desc : t(template.desc));
      const chooseGroup = (value) => {
        setActiveGroup(value);
        setConfirmingId(null);
        setDetail(null);
      };
      const term = keyword.trim().toLowerCase();
      const terms = term.split(/\s+/).filter(Boolean);
      const normalize = (value) => String(value || '').toLowerCase()
        .replace(/[\s\-_/，,。.;；:：()（）\[\]【】]+/g, '');
      const fuzzyMatch = (value, needle) => {
        const source = normalize(value);
        const target = normalize(needle);
        if (!target) return true;
        if (source.includes(target)) return true;
        let cursor = 0;
        for (const char of target) {
          const found = source.indexOf(char, cursor);
          if (found < 0) return false;
          cursor = found + 1;
        }
        return true;
      };
      const visible = templates.filter((template) => {
        const group = resolveGroupId(template.group, groups);
        if (activeGroup !== 'all' && group !== activeGroup) return false;
        if (!terms.length) return true;
        const fields = [templateTitle(template), templateDesc(template)];
        return terms.every((item) => fields.some((field) => fuzzyMatch(field, item)));
      });
      const grouped = groupsOfKind(groups, 'prompt')
        .map((group) => ({
          id: group.id,
          name: group.name,
          icon: groupIcon(group.id),
          desc: group.descr || '',
          items: visible.filter((template) => resolveGroupId(template.group, groups) === group.id),
        }))
        .filter((group) => group.items.length);
      const groupCount = (id) => templates.filter((template) => resolveGroupId(template.group, groups) === id).length;
      const renderCard = (template) => {
        const skill = skills.find((item) => item.id === template.skillId);
        const custom = template.custom === true;
        return h('article', { key: template.id, className: 'qaw-templateCard' },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('div', { className: 'qaw-templateTitle' }, custom ? template.title : t(template.title)),
            custom
              ? h(Chip, { tone: 'neutral' }, t('自定义'))
              : (skill
                ? h(Chip, { tone: categoryTone(skill.category) }, skill.title)
                : h(Chip, { tone: 'neutral' }, t('通用')))),
          h('div', { className: 'qaw-templateDesc' }, custom ? template.desc : t(template.desc)),
          h('div', { className: 'qaw-promptPreview' }, template.prompt),
          h('div', { className: 'qaw-templateFoot' },
            h('span', { className: 'qaw-cardSub' }, t('适用技能') + ' · ' + (skill
              ? skillDisplayName(skill)
              : (template.skillId === 'auto' ? t('自动识别') : t('无需技能')))),
            h('div', { style: { display: 'flex', gap: 6 } },
              custom ? h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                title: t('删除提示词卡片'), 'aria-label': t('删除提示词卡片'),
                onClick: () => {
                  if (confirmingId === template.id) {
                    onDelete(template.id);
                    setConfirmingId(null);
                  } else {
                    setConfirmingId(template.id);
                  }
                },
              }, confirmingId === template.id ? t('确认删除') : h(Icon, { name: 'close', size: 12 })) : h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                title: t('删除内置模板'), 'aria-label': t('删除内置模板'),
                onClick: () => {
                  if (confirmingId === template.id) {
                    onDeleteBuiltin(template);
                    setConfirmingId(null);
                  } else {
                    setConfirmingId(template.id);
                  }
                },
              }, confirmingId === template.id ? t('确认删除') : h(Icon, { name: 'close', size: 12 })),
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                onClick: () => onCopy(template.prompt),
              }, h(Icon, { name: 'copy', size: 12 }), t('复制')),
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                onClick: () => setDetail(template),
              }, t('查看')),
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--sm qaw-btn--primary',
                onClick: () => onFill(template),
              }, t('填入工作台')))));
      };

      return h(Card, {
        title: t('提示词'),
        icon: 'doc',
        sub: t('共 {n} 个模板').replace('{n}', templates.length),
        action: h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          h('button', {
            type: 'button', className: 'qaw-btn qaw-btn--sm',
            title: t('导出提示词'), onClick: onExport,
          }, h(Icon, { name: 'download', size: 12 }), t('导出')),
          h('button', {
            type: 'button', className: 'qaw-btn qaw-btn--sm',
            title: t('导入提示词'), disabled: importing,
            onClick: () => { if (fileInputRef.current) fileInputRef.current.click(); },
          }, h(Icon, { name: 'upload', size: 12 }), importing ? t('正在导入…') : t('导入')),
          h('button', { type: 'button', className: 'qaw-btn qaw-btn--sm', onClick: onAdd },
            h(Icon, { name: 'plus', size: 12 }), t('添加提示词卡片'))),
      },
      h('input', {
        ref: fileInputRef, type: 'file', accept: '.json,application/json',
        style: { display: 'none' }, onChange: handleImportFile,
      }),
      h('div', { className: 'qaw-cardSub', style: { marginBottom: 11 } },
        t('把常见测试动作存成可直接使用的提示词。') + ' ' + t('提示词卡片保存在本机 SQLite 数据库。')),
      hiddenTemplates.length
        ? h('div', { className: 'qaw-cardSub', style: { marginBottom: 11, display: 'flex', alignItems: 'center', gap: 8 } },
          h('span', null, t('已删除的内置模板：{n}').replace('{n}', hiddenTemplates.length)),
          h('button', {
            type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
            onClick: onRestoreBuiltin,
          }, h(Icon, { name: 'refresh', size: 12 }), t('恢复')))
        : null,
      h('div', { className: 'qaw-toolbar qaw-toolbar--plain', style: { marginBottom: 8 } },
        h('div', { className: 'qaw-search', style: { flex: '1 1 240px' } },
          h(Icon, { name: 'search', size: 13 }),
          h('input', {
            type: 'search', className: 'qaw-input qaw-input--search',
            value: keyword, autoComplete: 'off',
            placeholder: t('搜索标题或说明'),
            'aria-label': t('搜索标题或说明'),
            onChange: (event) => setKeyword(event.target.value),
          })),
        h('span', { className: 'qaw-spacer' }),
        activeGroup === 'all' && !term
          ? null
          : h('span', { className: 'qaw-cardSub' },
            t('筛选出 {n} / {m} 个模板').replace('{n}', visible.length).replace('{m}', templates.length)),
        h('button', {
          type: 'button', className: 'qaw-btn qaw-btn--sm',
          title: t('导出当前筛选出的模板'),
          disabled: visible.length === 0,
          onClick: () => onExportFiltered(visible),
        }, h(Icon, { name: 'download', size: 12 }), t('导出筛选结果'))),
      h(GroupFilterBar, {
        t,
        label: '分组',
        groups: groupsOfKind(groups, 'prompt')
          .filter((group) => groupCount(group.id) > 0 || activeGroup === group.id),
        counts: groupCount,
        total: templates.length,
        active: activeGroup,
        onSelect: chooseGroup,
      }),
      grouped.length
        ? h('div', { className: 'qaw-groupList' },
          grouped.map((group) => h('section', {
            key: group.id, className: 'qaw-promptGroup', 'data-group': group.id,
          },
          h('div', { className: 'qaw-groupHead' },
            h('span', { className: 'qaw-groupIcon' }, h(Icon, { name: group.icon, size: 15 })),
            h('div', { className: 'qaw-groupMeta' },
              h('div', { className: 'qaw-groupTop' },
                h('span', { className: 'qaw-groupTitle' }, t(group.name)),
                h('span', { className: 'qaw-groupCount' }, group.items.length)),
              group.desc ? h('div', { className: 'qaw-groupDesc' }, t(group.desc)) : null)),
          h('div', { className: 'qaw-templateGrid' }, group.items.map(renderCard)))))
        : h(EmptyState, { title: t('没有匹配的模板'), hint: t('换个关键词或分组试试。') }),
      detail
        ? h(PromptDetailDialog, {
          t,
          template: detail,
          skills,
          groups,
          existingTitles: templates
            .filter((item) => item.id !== detail.id)
            .map((item) => (item.custom ? item.title : t(item.title))),
          onClose: () => setDetail(null),
          onSave: (patch) => {
            onSave(detail.id, patch);
            setDetail(null);
          },
        })
        : null);
    }

    function PromptDetailDialog({ t, template, skills, groups, existingTitles, onClose, onSave }) {
      useEscape(onClose);
      const custom = template.custom === true;
      const initialTitle = custom ? template.title : t(template.title);
      const initialDesc = custom ? template.desc : t(template.desc);
      const knownSkillId = typeof template.skillId === 'string'
        && (template.skillId === '' || template.skillId === 'auto'
          || (Array.isArray(skills) && skills.some((item) => item.id === template.skillId)))
        ? template.skillId
        : 'auto';
      const [title, setTitle] = React.useState(initialTitle);
      const [desc, setDesc] = React.useState(initialDesc);
      const [group, setGroup] = React.useState(resolveGroupId(template.group, groups));
      const [skillId, setSkillId] = React.useState(knownSkillId);
      const activeSkill = (Array.isArray(skills) ? skills : []).find((item) => item.id === skillId) || null;
      const [prompt, setPrompt] = React.useState(template.prompt);
      const [error, setError] = React.useState('');
      const [clampedField, setClampedField] = React.useState('');
      const noteClamp = (event, field, max) => {
        if (pasteOverflows(event, max)) setClampedField(field);
      };
      const submit = (event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) {
          setError(t('名称不能为空'));
          return;
        }
        if ((existingTitles || []).some((item) => String(item).trim().toLowerCase() === trimmed.toLowerCase())) {
          setError(t('已存在同名提示词卡片'));
          return;
        }
        if (!prompt.trim()) {
          setError(t('提示词不能为空'));
          return;
        }
        onSave({
          title: !custom && title.trim() === initialTitle.trim() ? template.title : title.trim(),
          desc: !custom && desc.trim() === initialDesc.trim() ? template.desc : desc.trim(),
          group: resolveGroupId(group, groups),
          skillId: skillId === '' || skillId === 'auto' || (Array.isArray(skills) && skills.some((item) => item.id === skillId))
            ? skillId
            : 'auto',
          prompt: prompt.trim(),
        });
      };
      return h(Scrim, {
        className: 'qaw-scrim',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
      h('form', {
        className: 'qaw-modal qaw-modal--detail',
        role: 'dialog', 'aria-modal': 'true', 'aria-label': t('编辑提示词卡片'),
        onSubmit: submit,
      },
      h('div', { className: 'qaw-modalHead' },
        h('div', { className: 'qaw-detailHeadMain' },
          h('span', { className: 'qaw-modalTitle' }, t('编辑提示词卡片')),
          custom
            ? h(Chip, { tone: 'neutral' }, t('自定义'))
            : (activeSkill
              ? h(Chip, { tone: categoryTone(activeSkill.category) }, skillDisplayName(activeSkill))
              : h(Chip, { tone: 'neutral' }, t('通用')))),
        h('button', { type: 'button', className: 'qaw-iconbtn', onClick: onClose, 'aria-label': t('关闭') },
          h(Icon, { name: 'close', size: 15 }))),
      h('div', { className: 'qaw-modalBody qaw-modalBody--detail' },
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-detail-title' }, t('提示词标题')),
          h('input', {
            id: 'qaw-detail-title', className: 'qaw-input', autoFocus: true, maxLength: LIMITS.title,
            value: title, onChange: (event) => { setTitle(event.target.value); setError(''); },
            onPaste: (event) => noteClamp(event, 'title', LIMITS.title),
          }),
          h(CharCount, { t, value: title, max: LIMITS.title, clamped: clampedField === 'title' })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-detail-group' }, t('分组')),
          h(Combo, {
            t, id: 'qaw-detail-group', block: true, value: group,
            options: groupsOfKind(groups, 'prompt').map((item) => ({ value: item.id, label: t(item.name) })),
            onChange: setGroup,
          })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-detail-skill' }, t('适用技能（可选）')),
          h(Combo, {
            t, id: 'qaw-detail-skill', block: true, value: skillId,
            options: [{ value: '', label: t('不指定') }, { value: 'auto', label: t('自动识别') }]
              .concat((Array.isArray(skills) ? skills : []).map((item) => ({
                value: item.id, label: skillDisplayName(item), hint: item.name,
              }))),
            onChange: setSkillId,
          }),
          h('span', { className: 'qaw-cardSub' }, t('不指定时按自动识别处理。'))),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-detail-desc' }, t('一句话说明')),
          h('input', {
            id: 'qaw-detail-desc', className: 'qaw-input', maxLength: LIMITS.desc,
            value: desc, onChange: (event) => setDesc(event.target.value),
            onPaste: (event) => noteClamp(event, 'desc', LIMITS.desc),
          }),
          h(CharCount, { t, value: desc, max: LIMITS.desc, clamped: clampedField === 'desc' })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-detail-prompt' }, t('提示词内容')),
          h('textarea', {
            id: 'qaw-detail-prompt', className: 'qaw-textarea qaw-textarea--detail',
            maxLength: LIMITS.prompt, value: prompt,
            onChange: (event) => { setPrompt(event.target.value); setError(''); },
            onPaste: (event) => noteClamp(event, 'prompt', LIMITS.prompt),
          }),
          h(CharCount, { t, value: prompt, max: LIMITS.prompt, clamped: clampedField === 'prompt' })),
        error ? h('span', { className: 'qaw-errorText' }, error) : null),
      h('div', { className: 'qaw-modalFoot' },
        h('button', { type: 'button', className: 'qaw-btn', onClick: onClose }, t('取消')),
        h('button', { type: 'submit', className: 'qaw-btn qaw-btn--primary' }, t('确认')))));
    }

    /* ------------------------------------------------------------------ */
    /* Groups                                                              */
    /* ------------------------------------------------------------------ */

    function ConfirmDialog({ t, title, message, confirmLabel, danger, busy, error, onClose, onConfirm }) {
      useEscape(onClose);
      return h(Scrim, {
        className: 'qaw-scrim',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
      h('div', {
        className: 'qaw-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
      },
      h('div', { className: 'qaw-modalHead' },
        h('span', { className: 'qaw-modalTitle' }, title),
        h('button', {
          type: 'button', className: 'qaw-iconbtn', onClick: onClose,
          disabled: busy, 'aria-label': t('关闭'),
        }, h(Icon, { name: 'close', size: 15 }))),
      h('div', { className: 'qaw-modalBody' },
        h('p', { style: { margin: 0, fontSize: 12.5, lineHeight: 1.7 } }, message),
        error ? h('span', { className: 'qaw-errorText' }, error) : null),
      h('div', { className: 'qaw-modalFoot' },
        h('button', { type: 'button', className: 'qaw-btn', onClick: onClose, disabled: busy }, t('取消')),
        h('button', {
          type: 'button',
          className: 'qaw-btn',
          disabled: busy,
          style: danger ? { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
          onClick: onConfirm,
        }, confirmLabel || t('确认')))));
    }

    function GroupNameDialog({ t, initial, existingNames, busy, onClose, onConfirm }) {
      useEscape(onClose);
      const editing = Boolean(initial && initial.id);
      const [name, setName] = React.useState(initial && initial.name ? initial.name : '');
      const [kind, setKind] = React.useState(initial && initial.kind ? initial.kind : 'skill');
      const [descr, setDescr] = React.useState(
        initial && typeof initial.descr === 'string' ? initial.descr : '',
      );
      const [error, setError] = React.useState('');
      const [clampedField, setClampedField] = React.useState('');
      const noteClamp = (event, field, max) => {
        if (pasteOverflows(event, max)) setClampedField(field);
      };
      const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const trimmed = name.trim();
        if (!trimmed) {
          setError(t('分组名称不能为空'));
          return;
        }
        if (trimmed.length > 32) {
          setError(t('分组名称最长 32 个字符'));
          return;
        }
        const clash = (existingNames || [])
          .some((item) => String(item).trim().toLowerCase() === trimmed.toLowerCase());
        if (clash) {
          setError(t('同分类下已存在同名分组'));
          return;
        }
        try {
          await onConfirm(trimmed, kind, descr.trim());
        } catch (failure) {
          setError(groupErrorMessage(t, failure));
        }
      };
      return h(Scrim, {
        className: 'qaw-scrim',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose(); },
      },
      h('form', {
        className: 'qaw-modal', onSubmit: submit,
        role: 'dialog', 'aria-modal': 'true', 'aria-label': editing ? t('编辑分组') : t('新增分组'),
      },
      h('div', { className: 'qaw-modalHead' },
        h('span', { className: 'qaw-modalTitle' }, editing ? t('编辑分组') : t('新增分组')),
        h('button', {
          type: 'button', className: 'qaw-iconbtn', onClick: onClose,
          disabled: busy, 'aria-label': t('关闭'),
        }, h(Icon, { name: 'close', size: 15 }))),
      h('div', { className: 'qaw-modalBody' },
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-group-name' }, t('分组名称')),
          h('input', {
            id: 'qaw-group-name', className: 'qaw-input', autoFocus: true, maxLength: LIMITS.groupName,
            value: name, disabled: busy,
            onPaste: (event) => noteClamp(event, 'name', LIMITS.groupName),
            placeholder: t('分组名称'),
            onChange: (event) => { setName(event.target.value); setError(''); },
          }),
          h(CharCount, { t, value: name, max: LIMITS.groupName, clamped: clampedField === 'name' })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-group-kind' }, t('分类')),
          editing
            ? h('div', { className: 'qaw-groupCell' },
              h(Chip, { tone: kind === 'skill' ? 'brand' : 'neutral' }, t(kind === 'skill' ? '技能' : '提示词')),
              h('span', { className: 'qaw-cardSub' }, t('分类创建后不可修改。')))
            : h(Combo, {
              t, id: 'qaw-group-kind', block: true, value: kind, disabled: busy,
              options: [{ value: 'skill', label: t('技能') }, { value: 'prompt', label: t('提示词') }],
              onChange: (next) => { setKind(next); setError(''); },
            })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-group-descr' }, t('一句话说明（可选）')),
          h('input', {
            id: 'qaw-group-descr', className: 'qaw-input', maxLength: LIMITS.groupDescr,
            value: descr, disabled: busy,
            onPaste: (event) => noteClamp(event, 'descr', LIMITS.groupDescr),
            placeholder: t('一句话说明（可选）'),
            onChange: (event) => { setDescr(event.target.value); setError(''); },
          }),
          h(CharCount, { t, value: descr, max: LIMITS.groupDescr, clamped: clampedField === 'descr' }),
          h('span', { className: 'qaw-cardSub' }, t('会显示在提示词页的分组标题下面。'))),
        error ? h('span', { className: 'qaw-errorText' }, error) : null),
      h('div', { className: 'qaw-modalFoot' },
        h('button', { type: 'button', className: 'qaw-btn', onClick: onClose, disabled: busy }, t('取消')),
        h('button', { type: 'submit', className: 'qaw-btn qaw-btn--primary', disabled: busy }, t('确认')))));
    }

    function GroupsView({ t, groups, groupUsage, onAdd, onRename, onDelete }) {
      const [keyword, setKeyword] = React.useState('');
      const [editing, setEditing] = React.useState(null);
      const [removing, setRemoving] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [removeError, setRemoveError] = React.useState('');
      const [page, setPage] = React.useState(1);
      const [pageSize, setPageSize] = React.useState(GROUP_PAGE_SIZE);
      const [jump, setJump] = React.useState('');
      const term = keyword.trim().toLowerCase();
      const ordered = sortGroups(groups);
      const visible = ordered.filter((group) => !term || group.name.toLowerCase().includes(term));
      const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
      const safePage = Math.min(Math.max(1, page), pageCount);
      const pageRows = visible.slice((safePage - 1) * pageSize, safePage * pageSize);
      const jumpToPage = () => {
        const wanted = Number.parseInt(jump, 10);
        if (!Number.isFinite(wanted)) return;
        setPage(Math.min(Math.max(1, wanted), pageCount));
        setJump('');
      };
      const usage = removing ? groupUsage(removing) : { skills: 0, prompts: 0 };
      const kindLabel = (kind) => t(kind === 'skill' ? '技能' : '提示词');
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(Card, {
          title: t('分组'),
          icon: 'folder',
          sub: t('共 {n} 个分组').replace('{n}', groups.length),
          flush: true,
        },
        h('div', { className: 'qaw-toolbar' },
          h('label', { className: 'qaw-search' },
            h(Icon, { name: 'search', size: 14 }),
            h('input', {
              className: 'qaw-input qaw-input--search', type: 'search', value: keyword,
              placeholder: t('筛选分组名称'), 'aria-label': t('筛选分组名称'),
              onChange: (event) => { setKeyword(event.target.value); setPage(1); },
            })),
          h('span', { className: 'qaw-spacer' }),
          h('button', {
            type: 'button', className: 'qaw-btn qaw-btn--primary qaw-btn--sm',
            onClick: () => setEditing({ id: '', name: '', kind: 'skill', descr: '' }),
          }, h(Icon, { name: 'plus', size: 12 }), t('新增分组'))),
        h('div', { className: 'qaw-cardSub', style: { padding: '0 13px 10px' } },
          t('分组按用途分为「技能」和「提示词」两类，各自独立维护；技能卡片和提示词卡片的分组都从这里取。')),
        h('div', { style: { padding: '0 13px 15px' } },
          visible.length
            ? h('div', null,
              h('div', { className: 'qaw-tableWrap' },
                h('table', { className: 'qaw-table' },
                  h('thead', null, h('tr', null,
                    h('th', null, t('名称')),
                    h('th', { style: { width: 110 } }, t('分类')),
                    h('th', { style: { textAlign: 'right', width: 150 } }, t('操作')))),
                  h('tbody', null, pageRows.map((group) => {
                    const isFallback = group.id === FALLBACK_GROUPS[group.kind];
                    return h('tr', { key: group.id, 'data-group': group.id, 'data-kind': group.kind },
                      h('td', null,
                        h('div', { className: 'qaw-groupCell' },
                          h('span', { className: 'qaw-groupCellIcon' },
                            h(Icon, { name: groupIcon(group.id), size: 13 })),
                          h('span', { className: 'qaw-groupCellName' }, t(group.name)),
                          isFallback ? h(Chip, { tone: 'neutral' }, t('默认')) : null)),
                      h('td', null,
                        h(Chip, { tone: group.kind === 'skill' ? 'brand' : 'neutral' }, kindLabel(group.kind))),
                      h('td', null,
                        h('div', { className: 'qaw-groupActions' },
                          h('button', {
                            type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                            onClick: () => setEditing({
                              id: group.id, name: group.name, kind: group.kind, descr: group.descr || '',
                            }),
                          }, t('编辑')),
                          h('button', {
                            type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                            disabled: isFallback,
                            title: isFallback ? t('默认分组不能删除') : t('删除分组'),
                            style: isFallback ? { opacity: 0.45, cursor: 'not-allowed' } : undefined,
                            onClick: () => { if (!isFallback) { setRemoveError(''); setRemoving(group); } },
                          }, t('删除')))));
                  })))),
              h('div', { className: 'qaw-pager' },
                h('span', { className: 'qaw-cardSub' },
                  t('第 {page} / {total} 页 · 共 {n} 条')
                    .replace('{page}', safePage)
                    .replace('{total}', pageCount)
                    .replace('{n}', visible.length)),
                h('span', { className: 'qaw-spacer' }),
                h('span', { className: 'qaw-pageSize' },
                  h('span', { className: 'qaw-cardSub' }, t('每页')),
                  h(Combo, {
                    t,
                    id: 'qaw-group-page-size',
                    value: pageSize,
                    ariaLabel: t('每页条数'),
                    options: GROUP_PAGE_SIZES.map((size) => ({ value: size, label: String(size) })),
                    onChange: (next) => setPageSize(next),
                  }),
                  h('span', { className: 'qaw-cardSub' }, t('条'))),
                h('span', { className: 'qaw-jump' },
                  h('span', { className: 'qaw-cardSub' }, t('跳至')),
                  h('input', {
                    className: 'qaw-input', type: 'number', min: 1, max: pageCount,
                    value: jump, placeholder: t('页码'), 'aria-label': t('页码'),
                    onChange: (event) => setJump(event.target.value.replace(/[^0-9]/g, '')),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') { event.preventDefault(); jumpToPage(); }
                    },
                  }),
                  h('button', {
                    type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                    onClick: jumpToPage,
                  }, t('跳转'))),
                h('button', {
                  type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                  disabled: safePage <= 1,
                  onClick: () => setPage(Math.max(1, safePage - 1)),
                }, t('上一页')),
                h('button', {
                  type: 'button', className: 'qaw-btn qaw-btn--ghost qaw-btn--sm',
                  disabled: safePage >= pageCount,
                  onClick: () => setPage(Math.min(pageCount, safePage + 1)),
                }, t('下一页'))))
            : h(EmptyState, { title: t('没有匹配的分组'), hint: t('试试换个关键词，或新增一个分组。') }))),
        editing
          ? h(GroupNameDialog, {
            t,
            initial: editing,
            busy,
            existingNames: groups
              .filter((group) => group.id !== (editing && editing.id) && group.kind === editing.kind)
              .map((group) => group.name),
            onClose: () => { if (!busy) setEditing(null); },
            onConfirm: async (name, kind, descr) => {
              const target = editing;
              setBusy(true);
              try {
                if (target.id) await onRename(target.id, name, descr);
                else await onAdd(name, kind, descr);
                setEditing(null);
              } finally {
                setBusy(false);
              }
            },
          })
          : null,
        removing
          ? h(ConfirmDialog, {
            t,
            title: t('删除分组'),
            message: t('删除分组「{name}」后，绑定该分组的 {skills} 张技能卡片和 {prompts} 条提示词会变为同分类的「其他」。')
              .replace('{name}', removing.name)
              .replace('{skills}', usage.skills)
              .replace('{prompts}', usage.prompts),
            confirmLabel: t('确认删除'),
            danger: true,
            busy,
            error: removeError,
            onClose: () => { if (!busy) setRemoving(null); },
            onConfirm: async () => {
              setBusy(true);
              setRemoveError('');
              try {
                await onDelete(removing);
                setRemoving(null);
              } catch (failure) {
                setRemoveError(groupErrorMessage(t, failure));
              } finally {
                setBusy(false);
              }
            },
          })
          : null);
    }

    /* ------------------------------------------------------------------ */
    /* Guide                                                               */
    /* ------------------------------------------------------------------ */

    function GuideView({ t, go }) {
      const example = [
        '请使用 web-test-case-generator 技能，为「优惠券叠加」设计 Web 测试用例。',
        '',
        '需求：',
        '- 两张券可叠加：满 100 减 10 与 8 折券',
        '- 叠加后金额四舍五入到分',
        '- 优惠后金额不得为负',
        '',
        '要求：',
        '- 覆盖主流程、边界、异常与权限场景',
        '- 输出 .xlsx，标注优先级与前置条件',
      ].join('\n');
      return h('div', { className: 'qaw-guideGrid' },
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h(Card, {
            title: t('AI 测试工作流'),
            icon: 'spark',
            sub: t('四步把一次测试任务交给 AI'),
          },
          h('div', { className: 'qaw-stepList' },
            GUIDE_STEPS.map((step, index) => h('div', { key: step.title, className: 'qaw-stepItem' },
              h('span', { className: 'qaw-stepNo' }, index + 1),
              h('div', { className: 'qaw-stepBody' },
                h('div', { className: 'qaw-stepTitle' }, t(step.title)),
                h('div', { className: 'qaw-stepDesc' }, t(step.desc)))))),
          h(Card, { title: t('示例开场'), icon: 'terminal' },
            h('pre', { className: 'qaw-example' }, example))),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h(Card, { title: t('写好任务描述的 5 个要素'), icon: 'check', sub: t('照着这五点写，AI 更容易一次给对') },
            h('div', { className: 'qaw-tips' },
              GUIDE_TIPS.map((tip) => h('div', { key: tip.title, className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('b', null, t(tip.title)), h('span', null, t(tip.desc))))))),
          h(Card, { title: t('边界与注意'), icon: 'alert', sub: t('先看这几条，少踩坑') },
            h('div', { className: 'qaw-tips' },
              h('div', { className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('span', null, t('AI 产出的用例、脚本和结论仍需人工复核，重要结论要有真实执行证据。')))),
              h('div', { className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('span', null, t('本页只负责选择技能和填入草稿，不代替会话中的执行与验证。')))),
              h('div', { className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('span', null, t('敏感数据先脱敏；未经授权的目标不要做安全测试。')))),
              h('div', { className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('span', null, t('只有关联了技能目录的「已安装」卡片才能让 AI 加载技能；只填标题和提示词的本机卡片，只当写作模板用。')))),
              h('div', { className: 'qaw-tip' },
                h('span', { className: 'qaw-tipDot' }),
                h('div', null, h('span', null, t('删除内置技能或示例模板只是隐藏，可在同一页恢复；删除自建卡片或已安装技能不可撤销，请先确认。'))))),
            h('div', { style: { marginTop: 12 } },
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--sm',
                onClick: () => go('prompts'),
              }, t('从提示词模板开始'), h(Icon, { name: 'arrow', size: 12 })))))));
    }

    /* ------------------------------------------------------------------ */
    /* Dialogs and drawer                                                  */
    /* ------------------------------------------------------------------ */

    function useEscape(onClose) {
      React.useEffect(() => {
        const handler = (event) => {
          if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
      }, [onClose]);
    }

    function AddSkillDialog({ t, groups, onClose, onCreate, onSave, onImport, onPickDirectory, existingNames, initial }) {
      const editing = Boolean(initial && initial.id);
      const [name, setName] = React.useState(editing ? String(initial.title || '') : '');
      const [category, setCategory] = React.useState(
        editing && findGroup(initial.category, groups, 'skill')
          ? initial.category
          : FALLBACK_GROUPS.skill,
      );
      const [summary, setSummary] = React.useState(editing ? String(initial.summary || '') : '');
      const [prompt, setPrompt] = React.useState(editing ? String(initial.prompt || '') : '');
      const [skillDir, setSkillDir] = React.useState(editing ? String(initial.skillDir || '') : '');
      const [error, setError] = React.useState('');
      const [dirError, setDirError] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [clampedField, setClampedField] = React.useState('');
      const noteClamp = (event, field, max) => {
        if (pasteOverflows(event, max)) setClampedField(field);
      };
      useEscape(onClose);

      const browse = async () => {
        if (busy) return;
        const selected = onPickDirectory ? await onPickDirectory() : null;
        if (typeof selected === 'string' && selected.trim() !== '') {
          setSkillDir(selected.trim());
          setDirError('');
        } else if (!onPickDirectory) {
          setDirError(t('当前环境不支持目录选择，请手动输入路径'));
        }
      };

      const submit = async (event) => {
        event.preventDefault();
        if (busy) return;
        const trimmed = name.trim();
        if (!trimmed) {
          setError(t('名称不能为空'));
          return;
        }
        if ((existingNames || []).some((item) => String(item).trim().toLowerCase() === trimmed.toLowerCase())) {
          setError(t('已存在同名技能'));
          return;
        }
        if (editing) {
          onSave(initial.id, { name: trimmed, category, summary, prompt });
          return;
        }
        const directory = skillDir.trim();
        if (directory === '') {
          onCreate({ name: trimmed, category, summary, prompt });
          return;
        }
        setBusy(true);
        setDirError('');
        try {
          const imported = await onImport({ sourceDir: directory });
          onCreate({
            name: trimmed,
            skillName: imported.name,
            installed: true,
            skillDir: imported.path,
            category,
            summary: summary.trim() || imported.description || imported.name,
            prompt,
          });
        } catch (failure) {
          setDirError(importErrorMessage(t, failure));
        } finally {
          setBusy(false);
        }
      };

      return h(Scrim, {
        className: 'qaw-scrim',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
      h('form', {
        className: 'qaw-modal', onSubmit: submit,
        role: 'dialog', 'aria-modal': 'true', 'aria-label': editing ? t('编辑技能卡片') : t('新建技能卡片'),
      },
      h('div', { className: 'qaw-modalHead' },
        h('span', { className: 'qaw-modalTitle' }, editing ? t('编辑技能卡片') : t('新建技能卡片')),
        h('button', {
          type: 'button', className: 'qaw-iconbtn', onClick: onClose,
          disabled: busy, 'aria-label': t('关闭'),
        }, h(Icon, { name: 'close', size: 15 }))),
      h('div', { className: 'qaw-modalBody' },
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-skill-name' }, t('卡片名称')),
          h('input', {
            id: 'qaw-skill-name', className: 'qaw-input', autoFocus: true, maxLength: LIMITS.cardName,
            value: name, disabled: busy,
            onPaste: (event) => noteClamp(event, 'name', LIMITS.cardName),
            onChange: (event) => { setName(event.target.value); setError(''); },
            placeholder: t('卡片名称'),
          }),
          h(CharCount, { t, value: name, max: LIMITS.cardName, clamped: clampedField === 'name' }),
          error ? h('span', { className: 'qaw-errorText' }, error) : null),
        editing
          ? h('div', { className: 'qaw-field' },
            h('div', { className: 'qaw-fieldLabel' }, t('Skill 目录')),
            h('div', { className: 'qaw-cardSub' },
              initial.installed && initial.skillDir
                ? initial.skillDir
                : t('本机卡片没有关联技能目录。')),
            initial.installed
              ? h('span', { className: 'qaw-cardSub' }, t('已安装卡片只修改卡片信息，技能目录和技能名保持不变。'))
              : null)
          : h('div', { className: 'qaw-field' },
            h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-skill-dir' }, t('Skill 目录')),
            h('div', { style: { display: 'flex', gap: 8 } },
              h('input', {
                id: 'qaw-skill-dir', className: 'qaw-input', value: skillDir, disabled: busy,
                placeholder: t('包含 SKILL.md 的目录，可留空'),
                onChange: (event) => { setSkillDir(event.target.value); setDirError(''); },
              }),
              h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--sm', onClick: browse, disabled: busy,
              }, h(Icon, { name: 'folder', size: 12 }), t('浏览…'))),
            h('span', { className: 'qaw-cardSub' },
              t('选择目录后，保存时会把整个目录复制到插件 skills 目录；留空则只创建本机卡片。')),
            dirError ? h('span', { className: 'qaw-errorText' }, dirError) : null),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-skill-category' }, t('分组')),
          h(Combo, {
            t, id: 'qaw-skill-category', block: true, value: category, disabled: busy,
            options: groupsOfKind(groups, 'skill').map((item) => ({ value: item.id, label: t(item.name) })),
            onChange: setCategory,
          })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-skill-summary' }, t('一句话说明')),
          h('input', {
            id: 'qaw-skill-summary', className: 'qaw-input', value: summary, maxLength: LIMITS.desc,
            disabled: busy,
            onPaste: (event) => noteClamp(event, 'summary', LIMITS.desc),
            onChange: (event) => setSummary(event.target.value),
          }),
          h(CharCount, { t, value: summary, max: LIMITS.desc, clamped: clampedField === 'summary' })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-skill-prompt' }, t('示例提示词（可留空）')),
          h('textarea', {
            id: 'qaw-skill-prompt', className: 'qaw-textarea qaw-textarea--sm', value: prompt, maxLength: LIMITS.prompt,
            disabled: busy,
            onPaste: (event) => noteClamp(event, 'prompt', LIMITS.prompt),
            onChange: (event) => setPrompt(event.target.value),
            placeholder: t('示例提示词（可留空）'),
          }),
          h(CharCount, { t, value: prompt, max: LIMITS.prompt, clamped: clampedField === 'prompt' }))),
      h('div', { className: 'qaw-modalFoot' },
        h('button', { type: 'button', className: 'qaw-btn', onClick: onClose, disabled: busy }, t('关闭')),
        h('button', {
          type: 'submit', className: 'qaw-btn qaw-btn--primary', disabled: busy,
        }, busy ? t('正在复制…') : (editing ? t('保存修改') : (skillDir.trim() ? t('复制并创建') : t('创建卡片')))))));
    }

    function AddPromptDialog({ t, skills, groups, onClose, onCreate, existingTitles }) {
      const [title, setTitle] = React.useState('');
      const [desc, setDesc] = React.useState('');
      const [group, setGroup] = React.useState('other');
      const [skillId, setSkillId] = React.useState('');
      const [prompt, setPrompt] = React.useState('');
      const [error, setError] = React.useState('');
      const [clampedField, setClampedField] = React.useState('');
      const noteClamp = (event, field, max) => {
        if (pasteOverflows(event, max)) setClampedField(field);
      };
      useEscape(onClose);
      const submit = (event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) {
          setError(t('名称不能为空'));
          return;
        }
        if ((existingTitles || []).some((item) => String(item).trim().toLowerCase() === trimmed.toLowerCase())) {
          setError(t('已存在同名提示词卡片'));
          return;
        }
        if (!prompt.trim()) {
          setError(t('提示词不能为空'));
          return;
        }
        onCreate({ title: trimmed, desc, prompt, group: resolveGroupId(group, groups), skillId });
      };
      return h(Scrim, {
        className: 'qaw-scrim',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
      h('form', {
        className: 'qaw-modal', onSubmit: submit,
        role: 'dialog', 'aria-modal': 'true', 'aria-label': t('添加提示词卡片'),
      },
      h('div', { className: 'qaw-modalHead' },
        h('span', { className: 'qaw-modalTitle' }, t('添加提示词卡片')),
        h('button', { type: 'button', className: 'qaw-iconbtn', onClick: onClose, 'aria-label': t('关闭') },
          h(Icon, { name: 'close', size: 15 }))),
      h('div', { className: 'qaw-modalBody' },
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-prompt-title' }, t('提示词标题')),
          h('input', {
            id: 'qaw-prompt-title', className: 'qaw-input', autoFocus: true, maxLength: LIMITS.title,
            value: title, onChange: (event) => { setTitle(event.target.value); setError(''); },
            onPaste: (event) => noteClamp(event, 'title', LIMITS.title),
            placeholder: t('提示词标题'),
          }),
          h(CharCount, { t, value: title, max: LIMITS.title, clamped: clampedField === 'title' }),
          error ? h('span', { className: 'qaw-errorText' }, error) : null),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-prompt-group' }, t('分组')),
          h(Combo, {
            t, id: 'qaw-prompt-group', block: true, value: group,
            options: groupsOfKind(groups, 'prompt').map((item) => ({ value: item.id, label: t(item.name) })),
            onChange: setGroup,
          })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-prompt-skill' }, t('适用技能（可选）')),
          h(Combo, {
            t, id: 'qaw-prompt-skill', block: true, value: skillId,
            options: [{ value: '', label: t('不指定') }, { value: 'auto', label: t('自动识别') }]
              .concat((Array.isArray(skills) ? skills : []).map((item) => ({
                value: item.id, label: skillDisplayName(item), hint: item.name,
              }))),
            onChange: setSkillId,
          }),
          h('span', { className: 'qaw-cardSub' }, t('不指定时按自动识别处理。'))),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-prompt-desc' }, t('一句话说明')),
          h('input', {
            id: 'qaw-prompt-desc', className: 'qaw-input', value: desc, maxLength: LIMITS.desc,
            onChange: (event) => setDesc(event.target.value),
            onPaste: (event) => noteClamp(event, 'desc', LIMITS.desc),
          }),
          h(CharCount, { t, value: desc, max: LIMITS.desc, clamped: clampedField === 'desc' })),
        h('div', { className: 'qaw-field' },
          h('label', { className: 'qaw-fieldLabel', htmlFor: 'qaw-prompt-content' }, t('提示词内容')),
          h('textarea', {
            id: 'qaw-prompt-content', className: 'qaw-textarea qaw-textarea--sm', value: prompt, maxLength: LIMITS.prompt,
            onChange: (event) => { setPrompt(event.target.value); setError(''); },
            onPaste: (event) => noteClamp(event, 'prompt', LIMITS.prompt),
            placeholder: t('提示词内容'),
          }),
          h(CharCount, { t, value: prompt, max: LIMITS.prompt, clamped: clampedField === 'prompt' }))),
      h('div', { className: 'qaw-modalFoot' },
        h('button', { type: 'button', className: 'qaw-btn', onClick: onClose }, t('关闭')),
        h('button', { type: 'submit', className: 'qaw-btn qaw-btn--primary' }, t('创建提示词卡片')))));
    }

    function SkillDrawer({ t, skill, groups, onClose, onUse, onCopy, onDelete, onEdit }) {
      const [confirming, setConfirming] = React.useState(false);
      useEscape(onClose);
      const tone = skill.tone || categoryTone(skill.category);
      return h(Scrim, {
        className: 'qaw-scrim qaw-scrim--drawer',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); },
      },
      h('aside', {
        className: 'qaw-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': skill.title,
      },
      h('div', { className: 'qaw-drawerHead' },
        h('div', { style: { display: 'flex', gap: 10, minWidth: 0 } },
          h(SkillIcon, { skill, size: 38 }),
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'qaw-drawerTitle' }, skill.title),
            h('div', { className: 'qaw-skillCode' }, skill.name),
            h('div', { style: { marginTop: 5, display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h(Chip, { tone: categoryTone(skill.category) }, t(groupLabel(skill.category, groups, 'skill'))),
              skill.installed
                ? h(Chip, { tone: 'success' }, t('已安装'))
                : (skill.custom ? h(Chip, { tone: 'neutral' }, t('自定义')) : null)))),
        h('div', { style: { display: 'flex', gap: 4, flexShrink: 0 } },
          skill.custom
            ? h('button', {
              type: 'button', className: 'qaw-iconbtn', title: t('编辑'), 'aria-label': t('编辑技能卡片'),
              onClick: () => onEdit(skill),
            }, h(Icon, { name: 'edit', size: 14 }))
            : null,
          h('button', { type: 'button', className: 'qaw-iconbtn', onClick: onClose, 'aria-label': t('关闭') },
            h(Icon, { name: 'close', size: 15 })))),
      h('div', { className: 'qaw-drawerBody' },
        h('p', { style: { margin: 0, fontSize: 12.5, lineHeight: 1.65 } }, skill.summary),
        skill.installed
          ? h('div', { className: 'qaw-cardSub', style: { marginTop: 8 } },
            t('删除卡片时会同时删除 skills 目录中的技能文件，操作不可撤销。'))
          : null,
        (Array.isArray(skill.triggers) && skill.triggers.length)
          ? h('div', { className: 'qaw-drawerSection' },
            h('div', { className: 'qaw-drawerSectionTitle' }, t('适用场景')),
            h('div', { className: 'qaw-triggers' },
              skill.triggers.map((trigger) => h('span', { key: trigger, className: 'qaw-trigger' }, trigger))))
          : null,
        skill.installed && skill.skillDir
          ? h('div', { className: 'qaw-drawerSection' },
            h('div', { className: 'qaw-drawerSectionTitle' }, t('安装位置')),
            h('pre', { className: 'qaw-drawerPrompt' }, skill.skillDir))
          : null,
        h('div', { className: 'qaw-drawerSection' },
          h('div', { className: 'qaw-drawerSectionTitle' }, t('示例提示词')),
          h('pre', { className: 'qaw-drawerPrompt' }, skill.prompt))),
      h('div', { className: 'qaw-drawerFoot' },
        skill.custom
          ? h('button', {
            type: 'button',
            className: 'qaw-btn' + (confirming ? ' qaw-btn--primary' : ''),
            style: confirming ? {
              background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent)',
              borderColor: 'var(--dsw-alias-state-error-primary)',
              color: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, var(--dsw-alias-label-primary))',
            } : undefined,
            onClick: () => {
              if (confirming) onDelete(skill.id, Boolean(skill.installed));
              else setConfirming(true);
            },
          }, confirming ? t('确认删除') : (skill.installed ? t('删除卡片和技能文件') : t('删除卡片')))
          : h('button', {
            type: 'button', className: 'qaw-btn',
            onClick: () => onCopy(skill.prompt, '提示词已复制'),
          }, h(Icon, { name: 'copy', size: 12 }), t('复制提示词')),
        h('button', {
          type: 'button', className: 'qaw-btn qaw-btn--primary',
          onClick: () => onUse(skill),
        }, t('使用')))));
    }

    function Toast({ toast }) {
      if (!toast) return null;
      const tone = toast.tone || 'success';
      const icon = tone === 'error' || tone === 'warn' ? 'alert' : 'check';
      return h('div', {
        className: 'qaw-toast qaw-toast--' + tone,
        role: 'status', 'aria-live': 'polite',
      },
      h('span', { className: 'qaw-toastIcon' }, h(Icon, { name: icon, size: 14 })),
      h('span', null, toast.message));
    }

    /* ------------------------------------------------------------------ */
    /* Workbench                                                           */
    /* ------------------------------------------------------------------ */

    function readStoredJson(key, initial) {
      try {
        const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            if (Array.isArray(initial) && !Array.isArray(parsed)) return clone(initial);
            return parsed;
          }
        }
      } catch (error) {
        /* storage unavailable: keep in-memory state */
      }
      return clone(initial);
    }

    function useStored(key, initial) {
      const [value, setValue] = React.useState(() => readStoredJson(key, initial));
      React.useEffect(() => {
        try {
          window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
        } catch (error) {
          /* ignore quota or privacy-mode failures */
        }
      }, [key, value]);
      return [value, setValue];
    }

    function Workbench({ t, onOpenConversation, onPickDirectory }) {
      const [tab, setTab] = React.useState('overview');
      const [draft, setDraft] = React.useState('');
      const [skillId, setSkillId] = React.useState('auto');
      const [templateId, setTemplateId] = React.useState('');
      const [query, setQuery] = React.useState('');
      const [category, setCategory] = React.useState('all');
      const [dialogOpen, setDialogOpen] = React.useState(false);
      const [promptDialogOpen, setPromptDialogOpen] = React.useState(false);
      const [detailId, setDetailId] = React.useState(null);
      const [editingSkillId, setEditingSkillId] = React.useState(null);
      const [toast, setToast] = React.useState(null);
      const [showToTop, setShowToTop] = React.useState(false);
      const [focusTick, setFocusTick] = React.useState(0);
      const [customSkills, setCustomSkills] = React.useState([]);
      const [customPrompts, setCustomPrompts] = React.useState(() => readStoredJson('custom-prompts', []));
      const [templateOverrides, setTemplateOverrides] = React.useState(() => readStoredJson('template-overrides', {}));
      const [launches, setLaunches] = useStored('launches', []);
      const [groups, setGroups] = React.useState(DEFAULT_GROUPS);
      const [skillState, setSkillState] = React.useState({ loaded: false, available: true, skills: [], states: {} });
      // Built-in sample content the user removed; the Host keeps the tombstones.
      const [hiddenBuiltins, setHiddenBuiltins] = React.useState({ skills: [], templates: [] });
      const rootRef = React.useRef(null);

      const hiddenSkillSet = React.useMemo(
        () => new Set(Array.isArray(hiddenBuiltins.skills) ? hiddenBuiltins.skills : []),
        [hiddenBuiltins.skills],
      );
      const hiddenTemplateSet = React.useMemo(
        () => new Set(Array.isArray(hiddenBuiltins.templates) ? hiddenBuiltins.templates : []),
        [hiddenBuiltins.templates],
      );
      const applyHidden = React.useCallback((data) => {
        if (!data || typeof data !== 'object') return;
        const nextSkills = Array.isArray(data.hiddenSkills) ? data.hiddenSkills : null;
        const nextTemplates = Array.isArray(data.hiddenTemplates) ? data.hiddenTemplates : null;
        if (nextSkills === null && nextTemplates === null) return;
        setHiddenBuiltins((previous) => ({
          skills: nextSkills === null ? previous.skills : nextSkills,
          templates: nextTemplates === null ? previous.templates : nextTemplates,
        }));
      }, []);

      const skills = React.useMemo(() => {
        const builtIn = QA_SKILLS
          .filter((item) => !hiddenSkillSet.has(item.name))
          .map((item) => ({ ...item, category: resolveGroupId(item.category, groups, 'skill') }));
        const custom = (Array.isArray(customSkills) ? customSkills : [])
          .filter((item) => item && typeof item === 'object' && typeof item.name === 'string' && typeof item.id === 'string')
          .map((item) => ({
            ...item,
            title: typeof item.title === 'string' && item.title ? item.title : item.name,
            category: resolveGroupId(item.category, groups, 'skill'),
            summary: typeof item.summary === 'string' ? item.summary : item.name,
            triggers: [],
            prompt: typeof item.prompt === 'string' ? item.prompt : '',
            icon: item.icon || (item.installed ? 'download' : 'wand'),
            tone: item.tone || categoryTone(item.category),
            custom: true,
          }));
        const states = skillState.states && typeof skillState.states === 'object' ? skillState.states : {};
        const stateOf = (name) => (states[name] === 'manual' || states[name] === 'disabled' ? states[name] : 'enabled');
        return builtIn.concat(custom).map((skill) => ({ ...skill, state: stateOf(skill.name) }));
      }, [customSkills, groups, hiddenSkillSet, skillState]);
      const promptCards = React.useMemo(() => {
        const overrides = templateOverrides && typeof templateOverrides === 'object' && !Array.isArray(templateOverrides)
          ? templateOverrides
          : {};
        const builtIn = TEMPLATES.filter((template) => !hiddenTemplateSet.has(template.id)).map((template) => {
          const override = overrides[template.id];
          if (!override || typeof override !== 'object' || Array.isArray(override)) {
            return { ...template, group: resolveGroupId(template.group, groups) };
          }
          return {
            ...template,
            title: typeof override.title === 'string' && override.title.trim() ? override.title : template.title,
            desc: typeof override.desc === 'string' ? override.desc : template.desc,
            prompt: typeof override.prompt === 'string' && override.prompt.trim() ? override.prompt : template.prompt,
            skillId: typeof override.skillId === 'string' ? override.skillId : template.skillId,
            group: resolveGroupId(override.group, groups),
          };
        });
        const custom = (Array.isArray(customPrompts) ? customPrompts : [])
          .filter((item) => item && typeof item === 'object'
            && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.prompt === 'string')
          .map((item) => ({
            id: item.id,
            title: item.title,
            desc: typeof item.desc === 'string' ? item.desc : '',
            prompt: item.prompt,
            skillId: typeof item.skillId === 'string' ? item.skillId : 'auto',
            group: resolveGroupId(item.group, groups),
            custom: true,
          }));
        return builtIn.concat(custom);
      }, [customPrompts, hiddenTemplateSet, templateOverrides, groups]);
      // A removed built-in skill must not come back through the switch card.
      const visibleSkillState = React.useMemo(() => ({
        ...skillState,
        skills: (Array.isArray(skillState.skills) ? skillState.skills : [])
          .filter((item) => !(item && hiddenSkillSet.has(item.name))),
      }), [hiddenSkillSet, skillState]);
      const launchList = Array.isArray(launches)
        ? launches.filter((item) => item && typeof item === 'object'
          && typeof item.task === 'string' && typeof item.id === 'string' && typeof item.title === 'string').slice(0, RECENT_LIMIT)
        : [];
      const selectedSkill = skills.find((item) => item.id === skillId) || null;
      const detailSkill = detailId ? skills.find((item) => item.id === detailId) : null;
      const editingSkill = editingSkillId ? skills.find((item) => item.id === editingSkillId) : null;

      const notify = React.useCallback((message, tone = 'success') => {
        setToast({ message, tone, id: Date.now() });
      }, []);

      const changeSkillState = React.useCallback(async (name, state) => {
        try {
          setSkillState(await changeSkillStateOnHost(name, state));
          notify(t('已更新技能状态'));
        } catch (error) {
          notify(t('更新技能状态失败：{error}').replace('{error}',
            error && error.message ? error.message : String(error)), 'error');
        }
      }, [notify, t]);

      // One click for every registered skill, so a long catalog does not need a
      // click per row.
      const changeAllSkillStates = React.useCallback(async (state) => {
        try {
          const data = await postJson('/quality-workbench/api/skills/state', { all: true, state });
          setSkillState(readSkillStateData(data));
          notify(t('已把全部技能设为：{state}').replace('{state}', skillStateLabel(t, state)));
        } catch (error) {
          notify(t('更新技能状态失败：{error}').replace('{error}',
            error && error.message ? error.message : String(error)), 'error');
        }
      }, [notify, t]);

      React.useEffect(() => {
        if (!toast) return undefined;
        const timer = setTimeout(() => setToast(null), 3200);
        return () => clearTimeout(timer);
      }, [toast]);

      // The Host owns the shared taxonomy; the built-in list above is only the
      // offline fallback, so a failure here must not break the page.
      React.useEffect(() => {
        let cancelled = false;
        (async () => {
          try {
            const data = await getJson('/quality-workbench/api/groups');
            const list = readGroups(data);
            if (!cancelled && list.length) setGroups(list);
          } catch (error) {
            /* keep the built-in fallback taxonomy */
          }
        })();
        return () => { cancelled = true; };
      }, []);

      // The Host owns the per-skill invocation state (启用 / 仅手动 / 禁用), because
      // only the Host can take a skill out of the session catalogs.
      const readSkillStates = React.useCallback(async () => {
        try {
          const data = await getJson('/quality-workbench/api/skills/state');
          applyHidden(data);
          return readSkillStateData(data);
        } catch (error) {
          return { loaded: true, available: false, skills: [], states: {} };
        }
      }, [applyHidden]);

      const loadSkillStates = React.useCallback(async () => {
        setSkillState(await readSkillStates());
      }, [readSkillStates]);

      React.useEffect(() => {
        let cancelled = false;
        (async () => {
          const next = await readSkillStates();
          if (!cancelled) setSkillState(next);
        })();
        return () => { cancelled = true; };
      }, [readSkillStates]);

      /**
       * Skill cards are rows in the package database. A browser that still holds
       * the old localStorage list hands it over once, then keeps nothing.
       */
      const readSkillCards = React.useCallback(async () => {
        const data = await getJson('/quality-workbench/api/skill-cards');
        applyHidden(data);
        return Array.isArray(data.cards) ? data.cards : [];
      }, [applyHidden]);

      React.useEffect(() => {
        let cancelled = false;
        (async () => {
          let cards = [];
          try {
            cards = await readSkillCards();
          } catch (error) {
            if (cancelled) return;
            // Read-only fallback: an unavailable database should not hide cards.
            setCustomSkills(readStoredJson('custom-skills', []));
            notify(t('技能卡片数据库不可用，本次改动无法保存'), 'warn');
            return;
          }
          if (cancelled) return;
          // The database answered, so whatever this browser still kept locally is
          // either migrated or already stale: drop it unless an import failed.
          let dropLocalCopy = true;
          if (cards.length === 0) {
            const legacy = readStoredJson('custom-skills', []);
            if (Array.isArray(legacy) && legacy.length > 0) {
              try {
                const data = await postJson('/quality-workbench/api/skill-cards', {
                  action: 'import',
                  cards: legacy,
                });
                cards = Array.isArray(data.cards) ? data.cards : cards;
                notify(t('已把 {n} 张技能卡片搬进数据库').replace('{n}', legacy.length));
              } catch (error) {
                cards = legacy;
                dropLocalCopy = false;
              }
            }
          }
          if (dropLocalCopy) {
            try {
              window.localStorage.removeItem(STORAGE_PREFIX + 'custom-skills');
            } catch (error) {
              /* storage unavailable */
            }
          }
          if (cancelled) return;
          setCustomSkills(cards);
        })();
        return () => { cancelled = true; };
      }, [notify, readSkillCards, t]);

      React.useEffect(() => {
        let cancelled = false;
        const localCustom = readStoredJson('custom-prompts', []);
        const localOverrides = readStoredJson('template-overrides', {});
        (async () => {
          try {
            const data = await getJson('/quality-workbench/api/prompts');
            applyHidden(data);
            const custom = Array.isArray(data.custom) ? data.custom : [];
            const overrides = data.overrides && typeof data.overrides === 'object' && !Array.isArray(data.overrides)
              ? data.overrides
              : {};
            try {
              // Prompts live in the database; drop the copies older builds left here.
              window.localStorage.removeItem(STORAGE_PREFIX + 'custom-prompts');
              window.localStorage.removeItem(STORAGE_PREFIX + 'template-overrides');
            } catch (error) {
              /* storage unavailable */
            }
            if (!cancelled) {
              setCustomPrompts(custom);
              setTemplateOverrides(overrides);
            }
          } catch (error) {
            if (!cancelled) {
              setCustomPrompts(localCustom);
              setTemplateOverrides(localOverrides);
              notify(t('提示词数据库不可用，已回退到浏览器本地存储'), 'warn');
            }
          }
        })();
        return () => { cancelled = true; };
      }, [notify, t]);

      React.useEffect(() => {
        if (Array.isArray(launches) && launches.length > RECENT_LIMIT) {
          setLaunches(launches.slice(0, RECENT_LIMIT));
        }
      }, [launches, setLaunches]);

      const go = React.useCallback((next) => {
        setTab(next);
        if (rootRef.current) rootRef.current.scrollTop = 0;
        setShowToTop(false);
      }, []);

      const scrollCandidates = () => {
        if (typeof document === 'undefined') return [];
        const list = [];
        let node = rootRef.current;
        while (node && node !== document.body && node !== document.documentElement) {
          list.push(node);
          node = node.parentElement;
        }
        if (document.scrollingElement) list.push(document.scrollingElement);
        return list.filter(Boolean);
      };

      const getActiveScroller = () => {
        const candidates = scrollCandidates();
        const root = rootRef.current;
        if (root && root.scrollHeight > root.clientHeight + 1) return root;
        return candidates.find((el) => el.scrollTop > 0 && el.scrollHeight > el.clientHeight + 1)
          || candidates.find((el) => el.scrollHeight > el.clientHeight + 1)
          || root;
      };

      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const update = () => {
          const el = getActiveScroller();
          if (!el) return;
          const viewport = Math.min(
            el.clientHeight || window.innerHeight || 0,
            window.innerHeight || el.clientHeight || 0,
          );
          setShowToTop(el.scrollTop > viewport);
        };
        update();
        document.addEventListener('scroll', update, { capture: true, passive: true });
        window.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update);
        return () => {
          document.removeEventListener('scroll', update, { capture: true });
          window.removeEventListener('scroll', update);
          window.removeEventListener('resize', update);
        };
      }, []);

      const scrollToTop = () => {
        const el = getActiveScroller();
        if (el) {
          if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior: 'smooth' });
          else el.scrollTop = 0;
        }
        setShowToTop(false);
      };

      const fillComposer = React.useCallback((skill, prompt) => {
        const text = typeof prompt === 'string' ? prompt : (skill ? skill.prompt || '' : '');
        setDraft(text);
        setSkillId(skill ? skill.id : 'auto');
        setTemplateId('');
        go('overview');
        setFocusTick((value) => value + 1);
        notify(t('已填入工作台，可继续编辑'));
      }, [go, notify, t]);

      const launch = React.useCallback((text, skill) => {
        const body = buildTaskPrompt(skill, text);
        if (!body) {
          notify(t('请先描述测试任务'), 'warn');
          return;
        }
        const entry = {
          id: String(Date.now()),
          title: truncate(text, 48),
          skillId: skill ? skill.id : 'auto',
          skillTitle: skill ? skill.title : t('自动识别'),
          task: String(text),
          time: nowStamp(),
        };
        const previous = (Array.isArray(launches) ? launches : []).filter((item) => item
          && typeof item === 'object' && typeof item.task === 'string'
          && typeof item.id === 'string' && typeof item.title === 'string');
        const next = [entry]
          .concat(previous.filter((item) => item && item.task !== entry.task))
          .slice(0, RECENT_LIMIT);
        try {
          window.localStorage.setItem(STORAGE_PREFIX + 'launches', JSON.stringify(next));
        } catch (error) {
          /* storage unavailable; keep the in-memory list */
        }
        setLaunches(next);
        notify(t('任务已填入新会话草稿'));
        // Let React commit and persist before navigating away to the conversation.
        setTimeout(() => {
          const result = onOpenConversation(body);
          if (!result || !result.ok) {
            notify(t('无法打开会话：{error}').replace('{error}', (result && result.error) || 'unknown'), 'error');
          }
        }, 0);
      }, [launches, notify, onOpenConversation, setLaunches, t]);

      const copy = React.useCallback((text, successKey) => {
        const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
        if (clipboard && typeof clipboard.writeText === 'function') {
          clipboard.writeText(String(text))
            .then(() => notify(t(successKey || '提示词已复制')))
            .catch(() => notify(t('复制失败，请手动选择'), 'error'));
        } else {
          notify(t('复制失败，请手动选择'), 'error');
        }
      }, [notify, t]);

      const importSkill = React.useCallback(async (input) => {
        const data = await postJson('/quality-workbench/api/skills/import', {
          sourceDir: input.sourceDir,
        });
        return data.skill;
      }, []);

      const removeInstalledSkill = React.useCallback(async (name) => {
        return postJson('/quality-workbench/api/skills/delete', { name });
      }, []);

      const addCustomSkill = async (input) => {
        const title = input.name.trim().slice(0, LIMITS.cardName);
        const skillName = (typeof input.skillName === 'string' && input.skillName.trim() !== ''
          ? input.skillName.trim()
          : title).slice(0, 64);
        const card = {
          id: (input.installed ? 'installed-' : 'custom-')
            + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
          name: skillName,
          title,
          category: input.category,
          summary: String(input.summary || '').trim().slice(0, LIMITS.desc) || title,
          prompt: String(input.prompt || '').trim().slice(0, LIMITS.prompt)
            || `请使用「${skillName}」方法完成下面的任务。\n\n任务：\n【描述任务与上下文】`,
          installed: input.installed === true,
          skillDir: input.installed && typeof input.skillDir === 'string' ? input.skillDir : '',
        };
        try {
          applySkillSnapshot(await postJson(
            '/quality-workbench/api/skill-cards',
            { action: 'save', id: card.id, card },
          ));
        } catch (failure) {
          notify(skillCardErrorMessage(t, failure), 'error');
          return;
        }
        setDialogOpen(false);
        setTab('skills');
        notify(input.installed
          ? t('已复制并安装技能「{name}」').replace('{name}', title)
          : t('已添加卡片「{name}」').replace('{name}', title));
      };

      const deleteSkill = async (id, removeFiles = false) => {
        const skill = skills.find((item) => item.id === id);
        if (!skill) return;
        if (removeFiles && skill.installed && typeof skill.name === 'string' && skill.name !== '') {
          try {
            await removeInstalledSkill(skill.name);
          } catch (failure) {
            const code = failure && failure.data && failure.data.code;
            if (code === 'not-found') {
              await dropSkillCards([id], skill.title);
              setDetailId(null);
              notify(t('技能文件已不存在，已删除卡片「{name}」').replace('{name}', skill.title));
              return;
            }
            if (code === 'invalid-name' || code === 'invalid-target' || code === 'bundled-skill') {
              await dropSkillCards([id], skill.title);
              setDetailId(null);
              notify(t('无法删除技能文件，已仅删除卡片「{name}」').replace('{name}', skill.title), 'warn');
              return;
            }
            notify(deleteErrorMessage(t, failure), 'error');
            return;
          }
          // Removing the skill also retires every card that pointed at it.
          const ids = skills
            .filter((item) => item.id === id || (item.installed && item.name === skill.name))
            .map((item) => item.id);
          await dropSkillCards(ids, skill.title);
          setDetailId(null);
          notify(t('已删除卡片和技能文件「{name}」').replace('{name}', skill.name));
          return;
        }
        await dropSkillCards([id], skill.title);
        setDetailId(null);
        notify(t('已删除卡片「{name}」').replace('{name}', skill.title));
      };

      /** Remove a built-in skill card; the skill leaves the session catalogs too. */
      const deleteBuiltinSkill = async (skill) => {
        if (!skill || typeof skill.name !== 'string' || skill.name === '') return;
        try {
          const data = await postJson('/quality-workbench/api/skill-cards', {
            action: 'hide', name: skill.name,
          });
          applySkillSnapshot(data);
          if (data && Array.isArray(data.skills)) setSkillState(readSkillStateData(data));
          setDetailId(null);
          notify(t('已删除内置技能卡片「{name}」，可在技能库恢复').replace('{name}', skill.title));
        } catch (failure) {
          notify(skillCardErrorMessage(t, failure), 'error');
        }
      };

      const restoreBuiltinSkills = async () => {
        try {
          const data = await postJson('/quality-workbench/api/skill-cards', { action: 'restore', all: true });
          applySkillSnapshot(data);
          if (data && Array.isArray(data.skills)) setSkillState(readSkillStateData(data));
          notify(t('已恢复内置技能卡片'));
        } catch (failure) {
          notify(skillCardErrorMessage(t, failure), 'error');
        }
      };

      /** Remove the built-in example template; it stays in the package. */
      const deleteBuiltinTemplate = async (template) => {
        if (!template || typeof template.id !== 'string') return;
        try {
          const data = await postJson('/quality-workbench/api/prompts', {
            action: 'hide', kind: 'template', id: template.id,
          });
          applyHidden(data);
          if (data && Array.isArray(data.custom)) setCustomPrompts(data.custom);
          if (data && data.overrides && typeof data.overrides === 'object' && !Array.isArray(data.overrides)) {
            setTemplateOverrides(data.overrides);
          }
          notify(t('已删除内置模板「{name}」，可在提示词页恢复')
            .replace('{name}', template.custom ? template.title : t(template.title)));
        } catch (failure) {
          notify(promptStoreErrorMessage(t, failure), 'error');
        }
      };

      const restoreBuiltinTemplates = async () => {
        try {
          const data = await postJson('/quality-workbench/api/prompts', { action: 'restore', kind: 'template', all: true });
          applyHidden(data);
          notify(t('已恢复内置模板'));
        } catch (failure) {
          notify(promptStoreErrorMessage(t, failure), 'error');
        }
      };

      const beginEditSkill = (skill) => {
        if (!skill || !skill.custom) return;
        setDetailId(null);
        setEditingSkillId(skill.id);
      };

      /** Delete cards through the database and apply the returned list. */
      const dropSkillCards = async (ids, title) => {
        try {
          applySkillSnapshot(await postJson(
            '/quality-workbench/api/skill-cards',
            { action: 'delete', ids },
          ));
          return true;
        } catch (failure) {
          notify(skillCardErrorMessage(t, failure), 'error');
          if (title !== undefined) setDetailId(null);
          return false;
        }
      };

      const saveCustomSkill = async (id, input) => {
        const existing = (Array.isArray(customSkills) ? customSkills : [])
          .find((item) => item && item.id === id);
        if (!existing) return;
        const title = String(input.name || '').trim().slice(0, LIMITS.cardName);
        if (!title) return;
        const skillName = typeof existing.name === 'string' && existing.name ? existing.name : title;
        const summary = String(input.summary || '').trim().slice(0, LIMITS.desc) || title;
        const prompt = String(input.prompt || '').trim().slice(0, LIMITS.prompt)
          || `请使用「${skillName}」方法完成下面的任务。\n\n任务：\n【描述任务与上下文】`;
        const card = {
          id: existing.id,
          name: skillName,
          title,
          category: input.category,
          summary,
          prompt,
          installed: existing.installed === true,
          skillDir: typeof existing.skillDir === 'string' ? existing.skillDir : '',
        };
        try {
          applySkillSnapshot(await postJson(
            '/quality-workbench/api/skill-cards',
            { action: 'save', id: existing.id, card },
          ));
        } catch (failure) {
          notify(skillCardErrorMessage(t, failure), 'error');
          return;
        }
        setEditingSkillId(null);
        setDetailId(id);
        notify(t('已更新卡片「{name}」').replace('{name}', title));
      };

      const addPromptCard = (input) => {
        const title = input.title.trim().slice(0, LIMITS.title);
        const card = {
          id: 'prompt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
          title,
          desc: input.desc.trim().slice(0, LIMITS.desc),
          prompt: input.prompt.trim().slice(0, LIMITS.prompt),
          skillId: input.skillId === '' || input.skillId === 'auto' || skills.some((item) => item.id === input.skillId)
            ? input.skillId
            : 'auto',
          group: resolveGroupId(input.group, groups),
          custom: true,
        };
        setCustomPrompts((previous) => [card].concat(Array.isArray(previous) ? previous : []));
        setPromptDialogOpen(false);
        setTab('prompts');
        postJson('/quality-workbench/api/prompts', {
          action: 'save',
          kind: 'custom',
          id: card.id,
          card,
        }).then(() => {
          notify(t('已添加提示词卡片「{name}」').replace('{name}', title));
        }).catch((failure) => {
          setCustomPrompts((previous) => (Array.isArray(previous) ? previous : [])
            .filter((item) => item.id !== card.id));
          notify(promptStoreErrorMessage(t, failure), 'error');
        });
      };

      const deletePromptCard = (id) => {
        const card = promptCards.find((item) => item.id === id);
        const previous = (Array.isArray(customPrompts) ? customPrompts : [])
          .find((item) => item && item.id === id);
        const index = (Array.isArray(customPrompts) ? customPrompts : [])
          .findIndex((item) => item && item.id === id);
        setCustomPrompts((previousList) => (Array.isArray(previousList) ? previousList : [])
          .filter((item) => item.id !== id));
        postJson('/quality-workbench/api/prompts', {
          action: 'delete',
          kind: 'custom',
          id,
        }).then(() => {
          notify(t('已删除提示词卡片「{name}」').replace('{name}', card ? card.title : id));
        }).catch((failure) => {
          if (previous) {
            setCustomPrompts((previousList) => {
              const next = Array.isArray(previousList) ? previousList.slice() : [];
              next.splice(Math.max(0, Math.min(index, next.length)), 0, previous);
              return next;
            });
          }
          notify(t('删除提示词卡片失败：{error}').replace('{error}', failure && failure.message ? failure.message : String(failure)), 'error');
        });
      };

      const savePromptCard = (id, input) => {
        const card = promptCards.find((item) => item.id === id);
        if (!card) return;
        const next = {
          title: String(input.title || '').trim().slice(0, LIMITS.title),
          desc: String(input.desc || '').trim().slice(0, LIMITS.desc),
          prompt: String(input.prompt || '').trim().slice(0, LIMITS.prompt),
          skillId: input.skillId === '' || input.skillId === 'auto' || skills.some((item) => item.id === input.skillId)
            ? input.skillId
            : 'auto',
          group: resolveGroupId(input.group, groups),
        };
        if (card.custom) {
          const previous = (Array.isArray(customPrompts) ? customPrompts : [])
            .find((item) => item && item.id === id);
          setCustomPrompts((previousList) => (Array.isArray(previousList) ? previousList : [])
            .map((item) => (item.id === id ? { ...item, ...next } : item)));
          postJson('/quality-workbench/api/prompts', {
            action: 'save',
            kind: 'custom',
            id,
            card: { ...(previous || {}), ...next, id },
          }).then(() => {
            notify(t('已更新提示词卡片「{name}」').replace('{name}', next.title));
          }).catch((failure) => {
            if (previous) {
              setCustomPrompts((previousList) => (Array.isArray(previousList) ? previousList : [])
                .map((item) => (item.id === id ? previous : item)));
            }
            notify(promptStoreErrorMessage(t, failure), 'error');
          });
          return;
        }
        const previousOverride = templateOverrides && typeof templateOverrides === 'object'
          ? templateOverrides[id]
          : undefined;
        setTemplateOverrides((previous) => ({
          ...(previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}),
          [id]: next,
        }));
        postJson('/quality-workbench/api/prompts', {
          action: 'save',
          kind: 'override',
          templateId: id,
          card: next,
        }).then(() => {
          notify(t('已更新提示词卡片「{name}」').replace('{name}', next.title));
        }).catch((failure) => {
          setTemplateOverrides((previous) => {
            const copy = {
              ...(previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}),
            };
            if (previousOverride === undefined) delete copy[id];
            else copy[id] = previousOverride;
            return copy;
          });
          notify(promptStoreErrorMessage(t, failure), 'error');
        });
      };

      const applySkillSnapshot = (data) => {
        if (data && Array.isArray(data.cards)) setCustomSkills(data.cards);
        applyHidden(data);
      };

      const applyGroupSnapshot = (data) => {
        const list = readGroups(data);
        if (list.length) setGroups(list);
        applySkillSnapshot(data);
        if (data && Array.isArray(data.custom)) setCustomPrompts(data.custom);
        if (data && data.overrides && typeof data.overrides === 'object' && !Array.isArray(data.overrides)) {
          setTemplateOverrides(data.overrides);
        }
      };

      const addGroup = async (name, kind, descr) => {
        const data = await postJson('/quality-workbench/api/groups', {
          action: 'add', name, kind, descr,
        });
        applyGroupSnapshot(data);
        notify(t('已新增分组「{name}」').replace('{name}', name));
      };

      const renameGroup = async (id, name, descr) => {
        const data = await postJson('/quality-workbench/api/groups', {
          action: 'rename', id, name, descr,
        });
        applyGroupSnapshot(data);
        notify(t('已更新分组「{name}」').replace('{name}', name));
      };

      // The Host moves prompts and skill cards to the fallback group inside the
      // same transaction and returns both lists.
      const removeGroup = async (group) => {
        const data = await postJson('/quality-workbench/api/groups', { action: 'delete', id: group.id });
        applyGroupSnapshot(data);
        notify(t('已删除分组「{name}」，原有内容已归入「其他」').replace('{name}', group.name));
      };

      const groupUsage = (group) => {
        const target = group && typeof group === 'object' ? group : { id: group, kind: 'prompt' };
        const skillsUsed = target.kind === 'skill'
          ? skills.filter((item) => item.category === target.id).length
          : 0;
        const promptsUsed = target.kind === 'prompt'
          ? promptCards.filter((item) => item.group === target.id).length
          : 0;
        return { skills: skillsUsed, prompts: promptsUsed };
      };

      const exportPrompts = (subset) => {
        const filtered = Array.isArray(subset);
        const picked = filtered ? subset : promptCards;
        let keptOverrides = templateOverrides;
        if (filtered) {
          keptOverrides = {};
          for (const item of picked) {
            if (!item || item.custom === true || typeof item.id !== 'string') continue;
            if (templateOverrides && typeof templateOverrides === 'object' && !Array.isArray(templateOverrides)
              && Object.prototype.hasOwnProperty.call(templateOverrides, item.id)) {
              keptOverrides[item.id] = templateOverrides[item.id];
            }
          }
        }
        const referencedGroups = new Set(picked.map((item) => resolveGroupId(item && item.group, groups)));
        const payload = buildPromptExport({
          templates: picked,
          custom: filtered ? picked.filter((item) => item && item.custom === true) : customPrompts,
          overrides: keptOverrides,
          groups: filtered
            ? (Array.isArray(groups) ? groups : []).filter((group) => group && referencedGroups.has(group.id))
            : groups,
        });
        try {
          if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
            throw new Error('download unavailable');
          }
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'dsh-quality-workbench-prompts' + (filtered ? '-filtered' : '')
            + '-' + new Date().toISOString().slice(0, 10) + '.json';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          notify(t(filtered
            ? '已导出筛选结果：{t} 条模板、{c} 条自建卡片、{o} 条模板修改'
            : '已导出提示词：{t} 条模板、{c} 条自建卡片、{o} 条模板修改')
            .replace('{t}', payload.counts.templates)
            .replace('{c}', payload.counts.custom)
            .replace('{o}', payload.counts.overrides));
        } catch (failure) {
          notify(t('导出提示词失败：{error}').replace('{error}', failure && failure.message ? failure.message : String(failure)), 'error');
        }
      };

      const importPromptsFile = async (file) => {
        if (!file) return false;
        if (file.size > 8 * 1024 * 1024) {
          notify(t('导入文件过大（最大 8 MB）'), 'error');
          return false;
        }
        let text;
        try {
          if (typeof file.text === 'function') {
            text = await file.text();
          } else {
            text = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(reader.error || new Error('read failed'));
              reader.readAsText(file);
            });
          }
        } catch (failure) {
          notify(t('读取文件失败：{error}').replace('{error}', failure && failure.message ? failure.message : String(failure)), 'error');
          return false;
        }
        let payload;
        try {
          payload = JSON.parse(text);
        } catch (failure) {
          notify(t('导入文件不是有效的 JSON'), 'error');
          return false;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          notify(t('导入文件不是有效的提示词备份'), 'error');
          return false;
        }
        const custom = Array.isArray(payload.custom) ? payload.custom : [];
        const overrides = payload.overrides && typeof payload.overrides === 'object' && !Array.isArray(payload.overrides)
          ? payload.overrides
          : {};
        const fileGroups = Array.isArray(payload.groups) ? payload.groups : [];
        if (custom.length === 0 && Object.keys(overrides).length === 0) {
          const snapshot = Array.isArray(payload.templates) ? payload.templates.length : 0;
          notify(snapshot
            ? t('该文件只有 {n} 条模板快照，没有可导入的自建卡片或模板修改')
              .replace('{n}', snapshot)
            : t('导入文件没有提示词数据'), 'error');
          return false;
        }
        const message = t('导入提示词会合并到当前数据库，同 ID 的卡片和模板覆盖会被替换。继续导入 {n} 个卡片、{m} 个模板覆盖？')
          .replace('{n}', custom.length)
          .replace('{m}', Object.keys(overrides).length);
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(message)) {
          return false;
        }
        try {
          const data = await postJson('/quality-workbench/api/prompts', {
            action: 'import',
            custom,
            overrides,
            groups: fileGroups,
          });
          applyGroupSnapshot(data);
          const counts = data.imported && typeof data.imported === 'object'
            ? data.imported
            : { cards: custom.length, overrides: Object.keys(overrides).length, groups: 0 };
          const createdGroups = typeof counts.groups === 'number' ? counts.groups : 0;
          notify(t(createdGroups > 0
            ? '已导入提示词：{custom} 个卡片，{overrides} 个模板覆盖，新建 {groups} 个分组'
            : '已导入提示词：{custom} 个卡片，{overrides} 个模板覆盖')
            .replace('{custom}', counts.cards)
            .replace('{overrides}', counts.overrides)
            .replace('{groups}', createdGroups));
          return true;
        } catch (failure) {
          notify(t('导入提示词失败：{error}').replace('{error}', failure && failure.message ? failure.message : String(failure)), 'error');
          return false;
        }
      };

      const clearLaunches = () => {
        setLaunches([]);
        notify(t('已清空最近发起'));
      };

      const tabs = [
        { id: 'overview', label: '工作台', icon: 'spark' },
        { id: 'skills', label: '技能库', icon: 'grid', count: skills.length },
        { id: 'prompts', label: '提示词', icon: 'doc', count: promptCards.length },
        { id: 'groups', label: '分组', icon: 'folder', count: groups.length },
        { id: 'guide', label: '指南', icon: 'info' },
      ];

      let content;
      if (tab === 'skills') {
        content = h(SkillsView, {
          t, skills, groups, query, setQuery, category, setCategory,
          onUse: fillComposer,
          onOpen: (id) => setDetailId(id),
          onEdit: beginEditSkill,
          onDelete: deleteSkill,
          onDeleteBuiltin: deleteBuiltinSkill,
          hiddenSkills: hiddenBuiltins.skills,
          onRestoreBuiltin: restoreBuiltinSkills,
          onAdd: () => setDialogOpen(true),
        });
      } else if (tab === 'prompts') {
        content = h(TemplatesView, {
          t, templates: promptCards, skills, groups,
          onFill: (template) => fillComposer(skills.find((item) => item.id === template.skillId) || null, template.prompt),
          onCopy: (text) => copy(text, '模板已复制'),
          onAdd: () => setPromptDialogOpen(true),
          onDelete: deletePromptCard,
          onSave: savePromptCard,
          onExport: exportPrompts,
          onExportFiltered: (visible) => exportPrompts(visible),
          onImportFile: importPromptsFile,
          onDeleteBuiltin: deleteBuiltinTemplate,
          hiddenTemplates: hiddenBuiltins.templates,
          onRestoreBuiltin: restoreBuiltinTemplates,
        });
      } else if (tab === 'groups') {
        content = h(GroupsView, {
          t, groups, groupUsage,
          onAdd: addGroup,
          onRename: renameGroup,
          onDelete: removeGroup,
        });
      } else if (tab === 'guide') {
        content = h(GuideView, { t, go });
      } else {
        content = h(Overview, {
          t, skills, templates: promptCards, groups, launches: launchList,
          skillState: visibleSkillState,
          draft, setDraft, skillId, setSkillId, templateId, setTemplateId,
          onLaunch: launch,
          onFillTemplate: (template) => fillComposer(skills.find((item) => item.id === template.skillId) || null, template.prompt),
          onRefreshSkillStates: loadSkillStates,
          onChangeSkillState: changeSkillState,
          onChangeAllSkillStates: changeAllSkillStates,
          onOpenSkill: (id) => setDetailId(id),
          onClearLaunches: clearLaunches,
          focusTick, go,
        });
      }

      const toTopButton = h('button', {
        type: 'button', className: 'qaw-totop',
        title: t('回到顶部'), 'aria-label': t('回到顶部'),
        onClick: scrollToTop,
      }, h(Icon, { name: 'up', size: 16 }));

      return h('div', { className: 'qaw-root', ref: rootRef },
        h('style', null, CSS),
        h('div', { className: 'qaw-page' },
          h('header', { className: 'qaw-header' },
            h('div', { className: 'qaw-identity' },
              h('div', { className: 'qaw-mark' }, h(Icon, { name: 'spark', size: 22 })),
              h('div', null,
                h('div', { className: 'qaw-eyebrow' }, t('AI 测试 · 质量工程')),
                h('h1', { className: 'qaw-title' }, t('AI 测试台')))),
            h('div', { className: 'qaw-actions' },
              tab !== 'overview' ? h('button', {
                type: 'button', className: 'qaw-btn qaw-btn--primary',
                title: t('回到工作台填写任务'),
                onClick: () => {
                  go('overview');
                  setFocusTick((value) => value + 1);
                },
              }, h(Icon, { name: 'arrow', size: 13 }), t('回到任务输入')) : null)),
          h('div', { className: 'qaw-context' },
            h('span', { className: 'qaw-mini' }, h(Icon, { name: 'folder', size: 12 }), t('当前工作区')),
            h('span', null, '/'),
            h('span', { className: 'qaw-mini' }, h(Icon, { name: 'user', size: 12 }), t('模型跟随当前会话')),
            h('span', { className: 'qaw-spacer' }),
            h('span', { className: 'qaw-mini' }, h(Icon, { name: 'info', size: 12 }), t('对话由 DSH 原生会话承载'))),
          h('nav', { className: 'qaw-tabs', role: 'tablist', 'aria-label': t('AI 测试台') },
            tabs.map((item) => h('button', {
              key: item.id, type: 'button', role: 'tab', className: 'qaw-tab',
              'aria-selected': tab === item.id,
              'aria-controls': 'qaw-tabpanel-' + item.id,
              id: 'qaw-tab-' + item.id,
              onClick: () => go(item.id),
            },
            h(Icon, { name: item.icon, size: 13 }),
            h('span', null, t(item.label)),
            item.count !== undefined ? h('span', { className: 'qaw-tabCount' }, item.count) : null))),
          h('div', {
            role: 'tabpanel', id: 'qaw-tabpanel-' + tab,
            'aria-labelledby': 'qaw-tab-' + tab,
          }, content),
          h('footer', { className: 'qaw-foot' },
            h('span', null, t('内置技能 + 本机卡片') + ' · ' + t('界面文案随 DSH 语言切换。')))),
        showToTop ? portalToBody(toTopButton) : null,
        dialogOpen ? h(AddSkillDialog, {
          t, groups, onClose: () => setDialogOpen(false), onCreate: addCustomSkill,
          onImport: importSkill,
          onPickDirectory,
          existingNames: skills.map((item) => item.title),
        }) : null,
        editingSkill ? h(AddSkillDialog, {
          key: 'edit-' + editingSkill.id,
          t,
          groups,
          initial: editingSkill,
          onClose: () => setEditingSkillId(null),
          onSave: saveCustomSkill,
          existingNames: skills
            .filter((item) => item.id !== editingSkill.id)
            .map((item) => item.title),
        }) : null,
        promptDialogOpen ? h(AddPromptDialog, {
          t, skills, groups,
          onClose: () => setPromptDialogOpen(false), onCreate: addPromptCard,
          existingTitles: promptCards.map((item) => (item.custom ? item.title : t(item.title))),
        }) : null,
        detailSkill ? h(SkillDrawer, {
          key: detailSkill.id,
          t, skill: detailSkill, groups,
          onClose: () => setDetailId(null),
          onUse: (skill) => { setDetailId(null); fillComposer(skill); },
          onCopy: copy,
          onDelete: deleteSkill,
          onEdit: beginEditSkill,
        }) : null,
        h(Toast, { toast }));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { zh: ZH, en: EN }),
          'quality-workbench: locale dictionaries',
        );
        const t = ctx.locale.bind(NS);

        function openConversation(prompt) {
          try {
            const uiWorkspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined;
            if (!uiWorkspace || typeof uiWorkspace.startSession !== 'function') {
              return { ok: false, error: 'uiWorkspace unavailable' };
            }
            // startSession opens (or reuses) the workspace blank and places the
            // task in its draft; it also switches the shell to the conversation.
            uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' });
            return { ok: true };
          } catch (error) {
            return { ok: false, error: error && error.message ? error.message : String(error) };
          }
        }

        const subscribeLocale = (listener) => ctx.on('locale/change', listener);
        const localeSnapshot = () => {
          try {
            const locale = ctx.locale.getLocale();
            return locale && locale.active ? locale.active : '';
          } catch (error) {
            return '';
          }
        };

        function Panel() {
          React.useSyncExternalStore(subscribeLocale, localeSnapshot, localeSnapshot);
          return h(Workbench, {
            t,
            onOpenConversation: openConversation,
            onPickDirectory: pickDirectoryFromHost,
          });
        }

        ctx.inject(['uiWorkspace'], (workspaceCtx) => {
          directoryPicker = () => workspaceCtx.uiWorkspace.pickDirectory();
          return () => { directoryPicker = null; };
        });

        ctx.inject(['layout'], (pageCtx) => pageCtx.slots.inject('main', () => {
          const unregisterPage = pageCtx.slots.register({
            name: 'main', key: PANEL_ID, locale: NS,
          }, Panel);
          const stopSidebar = pageCtx.slots.inject('sidebar.panellist', () => pageCtx.slots.register({
            name: 'sidebar.panellist', id: PANEL_ID, order: 16, locale: NS,
            label: () => t('AI 测试台'),
          }, SidebarIcon));
          return () => {
            stopSidebar();
            unregisterPage();
          };
        }));
      },
    };
  },
});
