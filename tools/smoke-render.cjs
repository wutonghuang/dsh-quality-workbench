/**
 * Headless smoke test for the AI test workbench client module.
 *
 * It stubs only the React surface the plugin uses, then renders every tab,
 * the add-skill dialog and the skill drawer once to catch render-time errors.
 * This is not a substitute for the real DSH page, but it exercises all
 * component code paths without a browser.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const sourcePath = path.join(ROOT, 'client.js');
const original = fs.readFileSync(sourcePath, 'utf8');

function createElement(type, props, ...children) {
  const flat = [];
  const push = (value) => {
    if (value === null || value === undefined || value === false || value === true) return;
    if (Array.isArray(value)) { value.forEach(push); return; }
    flat.push(value);
  };
  children.forEach(push);
  const merged = Object.assign({}, props || {});
  if (flat.length) merged.children = flat.length === 1 ? flat[0] : flat;
  return { type, props: merged };
}

const ReactMock = {
  createElement,
  useState(initial) {
    const value = typeof initial === 'function' ? initial() : initial;
    return [value, () => {}];
  },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
  useRef(value) { return { current: value }; },
  useEffect() {},
  useLayoutEffect() {},
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
  Fragment: 'fragment',
};

function renderNode(node, depth = 0) {
  if (depth > 400) throw new Error('render recursion too deep');
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((child) => renderNode(child, depth + 1)).join('');
  if (typeof node.type === 'function') {
    return renderNode(node.type(node.props || {}), depth + 1);
  }
  return renderNode(node.props ? node.props.children : null, depth + 1);
}

function loadAndRender(patchName, source, seed = {}, locale = 'zh') {
  // The page loads its taxonomy from the Host; the smoke test renders without a
  // Host, so seed the migrated fixture instead of the two-row default.
  source = source.replace('React.useState(DEFAULT_GROUPS)', 'React.useState(' + JSON.stringify(seededGroups) + ')');
  // The renderer never runs effects, so a database read cannot happen here:
  // seed the card list straight into the initial state instead.
  if (Array.isArray(seed.cards)) {
    source = source.replace(
      'const [customSkills, setCustomSkills] = React.useState([]);',
      'const [customSkills, setCustomSkills] = React.useState(' + JSON.stringify(seed.cards) + ');',
    );
  }
  const tempPath = path.join(os.tmpdir(), `qaw-smoke-${patchName}-${process.pid}.cjs`);
  fs.writeFileSync(tempPath, source, 'utf8');
  const loaded = { definition: null };
  global.window = {
    __ModuleLoader__: { load(definition) { loaded.definition = definition; } },
    localStorage: {
      _store: new Map(Object.entries(seed).filter((pair) => pair[0] !== 'cards')),
      getItem(key) { return this._store.has(key) ? this._store.get(key) : null; },
      setItem(key, value) { this._store.set(key, String(value)); },
    },
    addEventListener() {},
    removeEventListener() {},
  };
  delete require.cache[require.resolve(tempPath)];
  require(tempPath);
  fs.unlinkSync(tempPath);

  if (!loaded.definition) throw new Error('client module did not register with the loader');
  // The loader id must equal the package name, so read it instead of pinning a
  // literal: renaming the package stays green.
  const expectedId = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).name;
  if (loaded.definition.id !== expectedId) {
    throw new Error('unexpected module id: ' + loaded.definition.id + ', expected ' + expectedId);
  }

  const registered = {};
  const localeDicts = {};
  const fakeCtx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {}; },
    on() { return () => {}; },
    get() { return undefined; },
    locale: {
      register(namespace, dictionaries) { localeDicts[namespace] = dictionaries; return () => {}; },
      bind(namespace) {
        return (key) => {
          const dict = localeDicts[namespace] && localeDicts[namespace][locale];
          return dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
        };
      },
      getLocale() { return { active: locale }; },
    },
    inject(_deps, callback) { return callback(fakeCtx); },
    slots: {
      register(options, component) { registered[options.name] = { options, component }; return () => {}; },
      inject(_name, callback) { const stop = callback(); return typeof stop === 'function' ? stop : () => {}; },
    },
  };

  const plugin = loaded.definition.factory((name) => {
    if (name === 'react') return ReactMock;
    if (name === 'react-dom') return { createPortal: (node) => node };
    throw new Error('unexpected require: ' + name);
  });
  plugin.apply(fakeCtx);

  if (!registered.main) throw new Error('main slot was not registered');
  if (!registered['sidebar.panellist']) throw new Error('sidebar entry was not registered');
  if (!localeDicts['dsh-quality-workbench']) throw new Error('locale dictionaries were not registered');

  const html = renderNode(createElement(registered.main.component, {}));
  const en = localeDicts['dsh-quality-workbench'] && localeDicts['dsh-quality-workbench'].en;
  if (!en) throw new Error('English dictionary was not registered');
  for (const match of source.matchAll(/(?<![A-Za-z0-9_$.])t\(\s*'((?:[^'\\]|\\.)*)'/g)) {
    if (!(match[1] in en)) throw new Error('missing English locale key: ' + match[1]);
  }
  return { html };
}

/**
 * Taxonomy a migrated profile has after the two-kind upgrade: the ten skill
 * categories, the six prompt groups, and one 其他 per kind.
 */
const seededGroups = [
  { id: '准备', kind: 'skill', name: '准备', createdAt: '2024-01-01T00:00:01.000Z' },
  { id: '用例', kind: 'skill', name: '用例', createdAt: '2024-01-01T00:00:02.000Z' },
  { id: '接口', kind: 'skill', name: '接口', createdAt: '2024-01-01T00:00:03.000Z' },
  { id: '自动化', kind: 'skill', name: '自动化', createdAt: '2024-01-01T00:00:04.000Z' },
  { id: '数据', kind: 'skill', name: '数据', createdAt: '2024-01-01T00:00:05.000Z' },
  { id: '评审', kind: 'skill', name: '评审', createdAt: '2024-01-01T00:00:06.000Z' },
  { id: '性能', kind: 'skill', name: '性能', createdAt: '2024-01-01T00:00:07.000Z' },
  { id: '安全', kind: 'skill', name: '安全', createdAt: '2024-01-01T00:00:08.000Z' },
  { id: 'AI 质量', kind: 'skill', name: 'AI 质量', createdAt: '2024-01-01T00:00:09.000Z' },
  { id: 'group-mxfra1u2-pasx3f', kind: 'skill', name: '顾问', createdAt: '2024-01-01T00:00:10.000Z' },
  { id: 'skill-other', kind: 'skill', name: '其他', createdAt: '2024-01-01T00:00:00.000Z' },
  { id: 'plan', kind: 'prompt', name: '需求与计划', createdAt: '2024-01-01T00:00:11.000Z' },
  { id: 'case', kind: 'prompt', name: '用例与自动化', createdAt: '2024-01-01T00:00:12.000Z' },
  { id: 'defect', kind: 'prompt', name: '缺陷与复盘', createdAt: '2024-01-01T00:00:13.000Z' },
  { id: 'api', kind: 'prompt', name: '接口与数据', createdAt: '2024-01-01T00:00:14.000Z' },
  { id: 'report', kind: 'prompt', name: '报告与发布', descr: '冒烟分组说明。', createdAt: '2024-01-01T00:00:15.000Z' },
  { id: 'other', kind: 'prompt', name: '其他', createdAt: '2024-01-01T00:00:00.000Z' },
];

const seededLaunches = Array.from({ length: 7 }, (_, index) => ({
  id: 'launch-' + index,
  title: '任务 ' + (index + 1),
  skillId: 'auto',
  skillTitle: '自动识别',
  task: 'task ' + (index + 1),
  time: '12-07 10:00',
}));

/** The package ships one built-in template; seed extra cards for list tests. */
const seededPrompts = [
  { id: 'seeded-defect-repro', title: '缺陷复现与最小化', desc: '把模糊的线上问题变成可复现步骤', prompt: '请分析下面的缺陷，给出复现步骤。', group: 'defect', skillId: 'web-test-case-generator', custom: true },
  { id: 'seeded-defect-ticket', title: '缺陷单整理', desc: '整理成可直接提交的缺陷单', prompt: '请把零散信息整理成缺陷单。', group: 'defect', skillId: '', custom: true },
  { id: 'seeded-api-integration', title: '接口联调排查', desc: '从 OpenAPI 到请求重放', prompt: '请处理接口联调问题，需要时产出 JMX 脚本。', group: 'api', skillId: 'api-test-helper', custom: true },
  { id: 'seeded-case-gap', title: '补充边界与异常用例', desc: '补齐边界、异常与权限场景', prompt: '请补充边界与异常场景清单。', group: 'case', skillId: '', custom: true },
];
const promptsSeed = { 'dsh-quality-workbench:v2:custom-prompts': JSON.stringify(seededPrompts) };

/** Built-in sample content the user removed; the shape is the Host tombstone list. */
const hiddenStateSource = 'React.useState({ skills: [], templates: [] })';
const hiddenTemplateSource = "React.useState({ skills: [], templates: ['test-summary-report'] })";
const hiddenSkillSource = "React.useState({ skills: ['web-test-case-generator'], templates: [] })";

/** Registered skills with one state of each kind, as the Host would report them. */
const seededSkillState = {
  loaded: true,
  available: true,
  skills: [
    { name: 'web-test-case-generator', description: 'smoke', state: 'disabled' },
    { name: 'test-preparation', description: 'smoke', state: 'manual' },
    { name: 'test-engineer-simulator', description: 'smoke', state: 'enabled' },
  ],
  states: { 'web-test-case-generator': 'disabled', 'test-preparation': 'manual' },
};
const seededSkillStatePatch = "React.useState({ loaded: false, available: true, skills: [], states: {} })";

/** The smoke renderer concatenates text only, so order is read from the names. */
const countOf = (text, needle) => text.split(needle).length - 1;
function checkOrder(html, names, label) {
  let cursor = -1;
  for (const name of names) {
    const at = html.indexOf(name);
    if (at < 0) throw new Error(label + ' is missing group ' + name);
    if (at < cursor) throw new Error(label + ' is not ordered by creation time: ' + name);
    cursor = at;
  }
}

const scenarios = [
  {
    name: 'workbench',
    patch: (src) => src,
    expect: ['AI 测试台', '技能开关', '在对话中开始', '推荐提示词', '测试总结报告', '最近发起', '分组数据'],
    check(html) {
      if (html.includes('使用技能')) throw new Error('composer skill selector should be removed');
      if (html.includes('打开技能库')) throw new Error('footer skill-library button should be removed');
      if (html.includes('技能驱动')) throw new Error('title subtitle should be removed');
      if (html.includes('自定义卡片')) throw new Error('the custom-card KPI is replaced by group statistics');
      if (html.includes('快捷任务')) throw new Error('quick tasks were replaced by the automation card');
      if (!html.includes('技能 11 · 提示词 6')) {
        throw new Error('the group KPI should split skill and prompt groups');
      }
      if (html.includes('推荐技能')) throw new Error('the suggested card should recommend prompts, not skills');
      if (html.includes('还没有可用技能')) throw new Error('the suggested card should carry the prompt empty state');
      const uses = (html.match(/使用/g) || []).length;
      if (uses < 1) throw new Error('the suggested prompts card should render rows, got ' + uses);
      if (!html.includes('正在读取技能状态…')) {
        throw new Error('the switch card should show its loading state before the Host answers');
      }
    },
  },
  {
    name: 'workbench-skill-states',
    patch: (src) => src.replace(seededSkillStatePatch, 'React.useState(' + JSON.stringify(seededSkillState) + ')'),
    expect: ['技能开关', '启用 1 · 仅手动 1 · 禁用 1', '匹配 3 / 3', 'web-test-case-generator', '/test-preparation', '/test-engineer-simulator', '启用', '仅手动', '禁用', '刷新', '全部启用', '全部仅手动', '全部禁用', '手动调用', '两者都不动磁盘文件', '模型若直接读取 skills/'],
    check(html) {
      if (html.includes('自动化任务')) throw new Error('automation tasks were replaced by the skill switch card');
      if (!html.includes('qaw-switchRow--off')) throw new Error('a disabled row should be dimmed');
      if (!html.includes('qaw-segBtn--on')) throw new Error('the active state should be highlighted');
    },
  },
  {
    name: 'workbench-skill-states-filter',
    patch: (src) => src
      .replace(seededSkillStatePatch, 'React.useState(' + JSON.stringify(seededSkillState) + ')')
      .replace("const [switchQuery, setSwitchQuery] = React.useState('');", "const [switchQuery, setSwitchQuery] = React.useState('prep');"),
    expect: ['匹配 1 / 3', 'test-preparation'],
    check(html) {
      if (html.includes('web-test-case-generator') && !html.includes('没有匹配的技能')) {
        throw new Error('the filter should hide rows that do not match');
      }
    },
  },
  {
    name: 'skills',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')"),
    expect: ['共 1 个技能', 'web-test-case-generator', '用例编写（Web）', '新建卡片', '全部分组'],
    check(html) {
      if (html.includes('触发词')) throw new Error('skill cards should not show trigger words');
      if (!html.includes('编辑')) throw new Error('the ten pre-installed skills should be editable cards');
      if (html.includes('已安装')) throw new Error('the ten preset skills must stay local cards until their directory is imported');
    },
  },
  {
    name: 'prompts',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')"),
    seed: promptsSeed,
    expect: ['共 5 个模板', '测试总结报告', '缺陷复现与最小化', '填入工作台', '添加提示词卡片', '全部分组', '分组', '用例与自动化', '缺陷与复盘', '接口与数据', '报告与发布', '冒烟分组说明。', '适用技能 · web-test-case-generator（用例编写（Web））', '适用技能 · 无需技能', '通用', '导出', '导入'],
    check(html) {
      if (html.includes('回归发布、进展汇报与测试总结。')) {
        throw new Error('group descriptions must come from the database, not a constant');
      }
    },
  },
  {
    name: 'prompts-builtin-hidden',
    patch: (src) => src
      .replace("React.useState('overview')", "React.useState('prompts')")
      .replace(hiddenStateSource, hiddenTemplateSource),
    seed: promptsSeed,
    expect: ['已删除的内置模板：1', '恢复', '共 4 个模板'],
    check(html) {
      if (html.includes('测试总结报告')) throw new Error('a removed built-in template must not be listed');
    },
  },
  {
    name: 'skills-builtin-hidden',
    patch: (src) => src
      .replace("React.useState('overview')", "React.useState('skills')")
      .replace(hiddenStateSource, hiddenSkillSource),
    expect: ['共 0 个技能', '已删除的内置技能：1', '恢复', '新建卡片'],
    check(html) {
      if (html.includes('web-test-case-generator')) throw new Error('a removed built-in skill must not be listed');
    },
  },
  {
    name: 'workbench-hidden-skill',
    patch: (src) => src
      .replace(seededSkillStatePatch, 'React.useState(' + JSON.stringify(seededSkillState) + ')')
      .replace(hiddenStateSource, hiddenSkillSource),
    expect: ['匹配 2 / 2', '启用 1 · 仅手动 1 · 禁用 0', '/test-preparation', '/test-engineer-simulator'],
    check(html) {
      if (html.includes('/web-test-case-generator')) {
        throw new Error('a removed built-in skill must not reach the switch card');
      }
    },
  },
  {
    name: 'guide',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('guide')"),
    expect: ['AI 测试工作流', '示例开场', '边界与注意'],
  },
  {
    name: 'workbench-en',
    patch: (src) => src,
    locale: 'en',
    expect: ['Workbench', 'Skill switches', 'Start in conversation', 'Suggested prompts', 'Recent launches', 'Refresh'],
  },
  {
    name: 'prompts-en',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')"),
    seed: promptsSeed,
    locale: 'en',
    expect: ['5 templates', 'Test summary report', 'Back to task input', 'Add prompt card', 'All groups', 'Group', 'No skill required', 'Export', 'Import'],
  },
  {
    name: 'guide-en',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('guide')"),
    locale: 'en',
    expect: ['Choose a skill', 'Make results executable', 'Goal and scope', 'Acceptance criteria'],
  },
  {
    name: 'recent-limit',
    patch: (src) => src,
    seed: { 'dsh-quality-workbench:v2:launches': JSON.stringify(seededLaunches) },
    expect: ['任务 1', '任务 5'],
    check(html) {
      const rows = html.match(/任务 [0-9]+/g) || [];
      if (rows.length !== 5) throw new Error('expected 5 recent rows, got ' + rows.length);
      if (html.includes('任务 6')) throw new Error('older launch should be hidden');
    },
  },
  {
    name: 'custom-prompt',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')"),
    seed: {
      'dsh-quality-workbench:v2:custom-prompts': JSON.stringify([{
        id: 'prompt-1',
        title: '我的回归提示词',
        desc: '本机提示词',
        prompt: '请按风险列出回归范围。',
        group: 'defect',
        skillId: 'web-test-case-generator',
        custom: true,
      }]),
    },
    expect: ['共 2 个模板', '我的回归提示词', '自定义', '缺陷与复盘', '适用技能 · web-test-case-generator（用例编写（Web））'],
  },
  {
    name: 'prompts-filter',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace("const [activeGroup, setActiveGroup] = React.useState('all');", "const [activeGroup, setActiveGroup] = React.useState('defect');"),
    seed: promptsSeed,
    expect: ['筛选出 2 / 5 个模板', '缺陷复现与最小化', '缺陷单整理', '导出筛选结果'],
    check(html) {
      if (html.includes('补充边界与异常用例')) throw new Error('filtered-out template should be hidden');
    },
  },
  {
    name: 'prompts-search',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace("const [keyword, setKeyword] = React.useState('');", "const [keyword, setKeyword] = React.useState('缺陷单');"),
    seed: promptsSeed,
    expect: ['筛选出 1 / 5 个模板', '缺陷单整理'],
    check(html) {
      if (html.includes('补充边界与异常用例')) throw new Error('non-matching template should be hidden');
    },
  },
  {
    name: 'prompts-fuzzy',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace("const [keyword, setKeyword] = React.useState('');", "const [keyword, setKeyword] = React.useState('测试报告');"),
    seed: promptsSeed,
    expect: ['筛选出 1 / 5 个模板', '测试总结报告'],
    check(html) {
      if (html.includes('补充边界与异常用例')) throw new Error('non-matching template should be hidden');
    },
  },
  {
    name: 'prompts-title-only',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace("const [keyword, setKeyword] = React.useState('');", "const [keyword, setKeyword] = React.useState('JMX');"),
    seed: promptsSeed,
    expect: ['筛选出 0 / 5 个模板', '没有匹配的模板'],
    check(html) {
      if (html.includes('接口联调排查')) throw new Error('prompt body should not be searched');
    },
  },
  {
    name: 'combo-filter-empty',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace(
        'const [promptDialogOpen, setPromptDialogOpen] = React.useState(false);',
        'const [promptDialogOpen, setPromptDialogOpen] = React.useState(true);',
      )
      .replace(
        "      const [open, setOpen] = React.useState(false);\n      const [query, setQuery] = React.useState('');",
        "      const [open, setOpen] = React.useState(true);\n      const [query, setQuery] = React.useState('zzzz');",
      ),
    seed: promptsSeed,
    expect: ['没有匹配的选项'],
    check(html) {
      if (html.includes('ui-auto-helper')) {
        throw new Error('a filter with no match should hide every option');
      }
    },
  },
  {
    name: 'prompt-detail',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace('const [detail, setDetail] = React.useState(null);', 'const [detail, setDetail] = React.useState(templates[0]);'),
    expect: ['编辑提示词卡片', '提示词标题', '一句话说明', '分组', '报告与发布', '适用技能（可选）', '不指定', '自动识别', '提示词内容', '取消', '确认', '请根据下面的测试数据'],
  },
  {
    name: 'prompt-override',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')"),
    seed: {
      'dsh-quality-workbench:v2:template-overrides': JSON.stringify({
        'test-summary-report': {
          title: '改过的总结',
          desc: '改过的说明',
          group: 'case',
          skillId: '',
          prompt: '改过的提示词内容',
        },
      }),
    },
    expect: ['共 1 个模板', '改过的总结', '改过的说明', '改过的提示词内容', '适用技能 · 无需技能', '用例与自动化'],
  },
  {
    name: 'add-prompt-dialog',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('prompts')")
      .replace('const [promptDialogOpen, setPromptDialogOpen] = React.useState(false);', 'const [promptDialogOpen, setPromptDialogOpen] = React.useState(true);'),
    expect: ['提示词标题', '分组', '需求与计划', '用例与自动化', '其他', '适用技能（可选）', '不指定', 'web-test-case-generator', '提示词内容', '创建提示词卡片', '0 / 300', '0 / 1000', '0 / 50000'],
    check(html) {
      if (html.includes('没有匹配的选项')) {
        throw new Error('an unfiltered combobox should list every option');
      }
      if (html.includes('已按上限截断')) {
        throw new Error('the truncation note should only appear after an overflowing paste');
      }
      const skillAt = html.indexOf('适用技能（可选）');
      const descAt = html.indexOf('一句话说明');
      const bodyAt = html.indexOf('提示词内容');
      if (!(skillAt >= 0 && skillAt < descAt && descAt < bodyAt)) {
        throw new Error('the description should sit directly above the prompt body');
      }
    },
    check(html) {
      if (html.includes('没有匹配的选项')) {
        throw new Error('an unfiltered combobox should list every option');
      }
    },
  },
  {
    name: 'add-skill-dialog',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [dialogOpen, setDialogOpen] = React.useState(false);', 'const [dialogOpen, setDialogOpen] = React.useState(true);'),
    expect: ['新建技能卡片', '卡片名称', 'Skill 目录', '浏览…', '选择目录后，保存时会把整个目录复制到插件 skills 目录；留空则只创建本机卡片。', '分组', '创建卡片'],
    check(html) {
      if (html.includes('触发词')) throw new Error('custom skill dialog should not ask for triggers');
    },
  },
  {
    name: 'combo-filter-digit',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [dialogOpen, setDialogOpen] = React.useState(false);', 'const [dialogOpen, setDialogOpen] = React.useState(true);')
      .replace(
        "      const [open, setOpen] = React.useState(false);\n      const [query, setQuery] = React.useState('');",
        "      const [open, setOpen] = React.useState(true);\n      const [query, setQuery] = React.useState('1');",
      ),
    expect: ['没有匹配的选项'],
  },
  {
    name: 'edit-skill-dialog',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [editingSkillId, setEditingSkillId] = React.useState(null);', "const [editingSkillId, setEditingSkillId] = React.useState('custom-edit');"),
    seed: {
      cards: [{
        id: 'custom-edit',
        name: 'local-check',
        title: '原卡片',
        category: '用例',
        summary: '原说明',
        prompt: '原提示词',
        custom: true,
      }],
    },
    expect: ['编辑技能卡片', '保存修改', '本机卡片没有关联技能目录。', '原卡片'],
  },
  {
    name: 'edit-installed-skill',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [editingSkillId, setEditingSkillId] = React.useState(null);', "const [editingSkillId, setEditingSkillId] = React.useState('custom-installed-edit');"),
    seed: {
      cards: [{
        id: 'custom-installed-edit',
        name: 'installed-check',
        title: '已安装卡片',
        category: '接口',
        summary: '从目录导入。',
        prompt: '原提示词',
        installed: true,
        skillDir: 'D:/skills/installed-check',
      }],
    },
    expect: ['编辑技能卡片', '保存修改', '已安装卡片只修改卡片信息，技能目录和技能名保持不变。', 'D:/skills/installed-check'],
  },
  {
    name: 'installed-skill-drawer',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [detailId, setDetailId] = React.useState(null);', "const [detailId, setDetailId] = React.useState('custom-installed-edit');"),
    seed: {
      cards: [{
        id: 'custom-installed-edit',
        name: 'installed-check',
        title: '已安装卡片',
        category: '接口',
        summary: '从目录导入。',
        prompt: '原提示词',
        installed: true,
        skillDir: 'D:/skills/installed-check',
      }],
    },
    expect: ['删除卡片时会同时删除 skills 目录中的技能文件，操作不可撤销。', '删除卡片和技能文件', '安装位置', 'D:/skills/installed-check'],
  },
  {
    name: 'installed-skill-card',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')"),
    seed: {
      cards: [{
        id: 'installed-demo',
        name: 'my-market-skill',
        title: '我的市集技能',
        category: '准备',
        summary: '从本地目录导入的技能。',
        prompt: '示例提示词',
        installed: true,
        skillDir: 'D:/skills/my-market-skill',
      }],
    },
    expect: ['共 2 个技能', '我的市集技能', '已安装', '编辑', '删除'],
  },
  {
    name: 'skill-drawer',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('skills')")
      .replace('const [detailId, setDetailId] = React.useState(null);', "const [detailId, setDetailId] = React.useState('web-test-case-generator');"),
    expect: ['适用场景', '示例提示词', '复制提示词', 'web-test-case-generator'],
  },
  {
    name: 'groups',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')"),
    expect: [
      '共 17 个分组', '新增分组', '名称', '分类', '操作',
      '第 1 / 2 页 · 共 17 条', '上一页', '下一页', '每页', '条', '跳至', '跳转',
      '分组按用途分为「技能」和「提示词」两类，各自独立维护；技能卡片和提示词卡片的分组都从这里取。',
    ],
    check(html) {
      // Newest first, both kinds interleaved: the ten newest rows fill page 1.
      checkOrder(html, [
        '报告与发布', '接口与数据', '缺陷与复盘', '用例与自动化', '需求与计划',
        '顾问', 'AI 质量', '安全', '性能', '评审',
      ], 'page 1');
      const rows = countOf(html, '删除');
      if (rows !== 10) throw new Error('page 1 should hold ten rows, found ' + rows);
      if (html.includes('准备')) throw new Error('rows past the first page must stay hidden');
      if (!html.includes('技能') || !html.includes('提示词')) throw new Error('group rows should show their kind');
      if (html.includes('删除卡片')) throw new Error('group page should not render skill actions');
    },
  },
  {
    name: 'groups-page-2',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace('const [page, setPage] = React.useState(1);', 'const [page, setPage] = React.useState(2);'),
    expect: ['第 2 / 2 页 · 共 17 条', '其他', '默认', '准备', '数据'],
    check(html) {
      checkOrder(html, ['数据', '自动化', '接口', '用例', '准备', '其他'], 'page 2');
      const rows = countOf(html, '删除');
      if (rows !== 7) throw new Error('page 2 should hold seven rows, found ' + rows);
      if (!html.includes('默认')) throw new Error('default groups should still be tagged');
      if (html.includes('报告与发布')) throw new Error('page 2 must not repeat page-1 rows');
    },
  },
  {
    name: 'groups-page-size',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace(
        'const [pageSize, setPageSize] = React.useState(GROUP_PAGE_SIZE);',
        'const [pageSize, setPageSize] = React.useState(20);',
      ),
    expect: ['第 1 / 1 页 · 共 17 条', '报告与发布', '准备'],
    check(html) {
      const rows = countOf(html, '删除');
      if (rows !== 17) throw new Error('20 rows per page should show every group, found ' + rows);
      if (!html.includes('20')) throw new Error('the dropdown should show the chosen page size');
    },
  },
  {
    name: 'groups-en',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')"),
    locale: 'en',
    expect: [
      '17 groups', 'New group', 'Actions', 'Kind', 'Requirements & planning',
      'Page 1 / 2 · 17 rows', 'Previous page', 'Next page', 'Rows per page', 'Go to',
    ],
  },
  {
    name: 'groups-filter',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace(
        "const [keyword, setKeyword] = React.useState('');\n      const [editing, setEditing] = React.useState(null);",
        "const [keyword, setKeyword] = React.useState('需求');\n      const [editing, setEditing] = React.useState(null);",
      ),
    expect: ['需求与计划'],
    check(html) {
      if (html.includes('缺陷与复盘')) throw new Error('filtered-out group should be hidden');
    },
  },
  {
    name: 'group-dialog',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace('const [editing, setEditing] = React.useState(null);', "const [editing, setEditing] = React.useState({ id: '', name: '' });"),
    expect: ['新增分组', '分组名称', '分类', '技能', '提示词', '一句话说明（可选）', '会显示在提示词页的分组标题下面。', '0 / 32', '0 / 200', '取消', '确认'],
  },
  {
    name: 'group-edit-dialog',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace('const [editing, setEditing] = React.useState(null);', "const [editing, setEditing] = React.useState({ id: 'case', name: '用例与自动化', kind: 'prompt' });"),
    expect: ['编辑分组', '分组名称', '用例与自动化', '提示词', '分类创建后不可修改。', '一句话说明（可选）', '取消', '确认'],
  },
  {
    name: 'group-delete',
    patch: (src) => src.replace("React.useState('overview')", "React.useState('groups')")
      .replace('const [removing, setRemoving] = React.useState(null);', "const [removing, setRemoving] = React.useState({ id: 'case', name: '用例与自动化', kind: 'prompt' });"),
    seed: promptsSeed,
    expect: ['删除分组', '「用例与自动化」', '张技能卡片和 1 条提示词', '同分类的「其他」', '确认删除', '取消'],
    check(html) {
      if (!html.includes('0 张技能卡片和 1 条提示词')) {
        throw new Error('a prompt group should only count prompts');
      }
    },
  },
];

/** Guards that are easier to read from the source than from rendered text. */
function checkSource(source) {
  if (!source.includes('return pool.slice(0, 3);')) {
    throw new Error('suggested prompts should be capped at three');
  }
  if (!source.includes('hiddenSkills') || !source.includes("action: 'hide'")) {
    throw new Error('the built-in sample content should be removable and restorable');
  }
  if (source.includes("title: t('推荐技能')")) {
    throw new Error('the sidebar card should recommend prompts instead of skills');
  }
  if (source.includes('填入上面的编辑框') || source.includes('从上面的编辑器')) {
    throw new Error('the sidebar hint must not claim there is an editor above the card');
  }
  if (source.includes('QUICK_ACTIONS')) throw new Error('quick tasks were replaced by the automation card');
  if (!source.includes('/quality-workbench/api/skills/state')) {
    throw new Error('the workbench should read and write skill states through the Host route');
  }
  if (source.includes('/quality-workbench/api/automations') || source.includes('qaw-auto')) {
    throw new Error('automation task content should be removed');
  }
  if (/h\('select'/.test(source)) {
    throw new Error('native selects were replaced by searchable comboboxes');
  }
  if (!source.includes('--qaw-combo-list-h:210px')) {
    throw new Error('the dropdown list should have one fixed height');
  }
  if (!source.includes('max-height:var(--qaw-combo-list-h)')) {
    throw new Error('the dropdown list should cap its height');
  }
  if (!source.includes("t('输入关键词筛选')")) {
    throw new Error('every long dropdown should offer a filter box');
  }
  if (source.includes("String(item.value || '')")) {
    throw new Error('the filter must not match internal ids');
  }
  if (!source.includes('function firstInitial(') || !source.includes('qaw-skillIcon--initial')) {
    throw new Error('skill cards should show the first character of the name');
  }
  if (source.includes('GROUP_DESCS')) {
    throw new Error('group descriptions must live in the database, not in the client');
  }
  if (source.includes('maxLength: 12000') || source.includes('maxLength: 120,')) {
    throw new Error('field lengths must come from LIMITS, not inline numbers');
  }
  if (!source.includes('onExportFiltered(visible)') || !source.includes('disabled: visible.length === 0')) {
    throw new Error('the prompts page should export the templates matching the current filters');
  }
  if (/slice\(0, ?(40|60|120|12000)\)/.test(source)) {
    throw new Error('save-time caps must come from LIMITS, not inline numbers');
  }
  if ((source.match(/h\(Scrim, \{/g) || []).length < 6) {
    throw new Error('every modal scrim must render through the body portal');
  }
  if (!source.includes('max-height:min(88vh,calc(100dvh - 32px))')) {
    throw new Error('a modal must never grow taller than the window');
  }
  if (!source.includes('.qaw-scrim--drawer{display:flex')) {
    throw new Error('the drawer must stretch to the window height');
  }
  if (!source.includes('.qaw-drawerBody{flex:1 1 auto;min-height:0')) {
    throw new Error('the drawer body must shrink and scroll inside the drawer');
  }
  if (!source.includes('top:var(--dsh-frame-chrome-top,0px)')) {
    throw new Error('the drawer must start below the window caption strip');
  }
  if (!source.includes('function CharCount(') || !source.includes('LIMITS.prompt')) {
    throw new Error('every limited field should show a counter');
  }
  if (!source.includes('const GROUP_PAGE_SIZE = 10;')) {
    throw new Error('the groups table should show ten rows per page');
  }
  if (source.includes('const rank = { skill: 0, prompt: 1 };')) {
    throw new Error('groups must not be clustered by kind any more');
  }
  if (!source.includes("id: 'qaw-group-page-size'")) {
    throw new Error('the rows-per-page control should be a dropdown');
  }
  if (source.includes('--qaw-on-brand:#fff')) {
    throw new Error('colored buttons must take their text colour from the theme, not hard-coded white');
  }
  if (!source.includes('var(--dsw-alias-label-primary-foreground')) {
    throw new Error('primary buttons should use the theme on-brand foreground token');
  }
  for (const legacyKey of ['custom-prompts', 'template-overrides', 'custom-skills']) {
    if (!source.includes("removeItem(STORAGE_PREFIX + '" + legacyKey + "'")) {
      throw new Error('the legacy ' + legacyKey + ' copy should be cleared once the database answers');
    }
  }
  if (!source.includes('/quality-workbench/api/skill-cards')) {
    throw new Error('skill cards should be read from and written to the Host database');
  }
  if (source.includes("useStored('custom-skills'")) {
    throw new Error('skill cards must not live in browser storage any more');
  }
}

let failed = 0;
try {
  checkSource(original);
  console.log('PASS source (recommended capped at 3, quick tasks gone, skill state route wired)');
} catch (error) {
  failed += 1;
  console.error('FAIL source: ' + (error && error.message ? error.message : error));
}
for (const scenario of scenarios) {
  const source = scenario.patch(original);
  try {
    const { html } = loadAndRender(scenario.name, source, scenario.seed, scenario.locale);
    if (!html || html.length < 50) throw new Error('rendered output is suspiciously small');
    const missing = scenario.expect.filter((text) => !html.includes(text));
    if (missing.length) throw new Error('missing visible text: ' + missing.join(', '));
    if (scenario.check) scenario.check(html);
    console.log(`PASS ${scenario.name} (${html.length} chars)`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${scenario.name}: ${error && error.stack ? error.stack : error}`);
  }
}

if (failed) {
  console.error(`\n${failed} smoke scenario(s) failed`);
  process.exit(1);
}
console.log('\nAll workbench smoke scenarios passed');
