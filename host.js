/**
 * Host half of the quality workbench bundle.
 *
 * It does three things:
 *  1. registers the QA skill catalog that ships in this package's `skills/`
 *     directory with the Host skill registry, so the skills appear in normal
 *     session skill catalogs and can be loaded with the `skill` tool;
 *  2. serves one same-origin endpoint that copies a user-selected skill
 *     directory into this package's `skills/` root, updates `catalog.json` and
 *     invalidates the provider so the new skill is usable without a restart;
 *  3. leaves the workbench page itself to `client.js`, which registers the
 *     left-sidebar entry and renders into the `main` slot.
 *
 * The catalog metadata is precomputed in `skills/catalog.json` (generated from
 * each `SKILL.md` frontmatter), so this module has no third-party runtime
 * dependency. Bodies are read on demand and the skill directory is exposed as
 * the resource base, so references/scripts/examples resolve normally.
 */
import { cp, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Plugin name reported by the loader for this bundle row. */
export const name = 'dsh-quality-workbench'

/** The Host skill registry is required before this row can activate. */
export const inject = ['skills']

/** Absolute directory of this package, without a trailing separator. */
const packageDir = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]+$/, '')

/** Absolute skill root shipped with this package. */
const skillsDir = join(packageDir, 'skills')

/** Precomputed frontmatter metadata for every bundled skill. */
const catalogPath = join(skillsDir, 'catalog.json')

/**
 * The catalog is re-read from disk so that a changed `skills/` directory (an
 * imported skill, a restored backup) is visible to the next `list()` call even
 * when this Host row stays loaded.
 */
function readCatalog() {
  return JSON.parse(readFileSync(catalogPath, 'utf8'))
}

/** In-memory copy used by the mutating routes; refreshed on every listing. */
let catalog = readCatalog()

/**
 * Data directory. The SQLite stores live in this package's own `data/` folder,
 * so a copied plugin directory carries its prompts and groups with it. A
 * read-only install location (a plain `node_modules` tree, a packaged archive)
 * falls back to the DSH storage directory, because storing the data elsewhere is
 * better than refusing to activate.
 */
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const fallbackDataDir = join(dshHome, 'storages', 'quality-workbench')
const packageDataDir = join(packageDir, 'data')

/** True when `directory` can be created and accepts one written file. */
function isWritableDir(directory) {
  try {
    mkdirSync(directory, { recursive: true })
    const probe = join(directory, '.write-probe')
    writeFileSync(probe, '')
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

/** Directory the stores are opened in; resolved on first use, then cached. */
let resolvedDataDir
function activeDataDir() {
  if (resolvedDataDir === undefined) {
    if (isWritableDir(packageDataDir)) {
      resolvedDataDir = packageDataDir
    } else {
      mkdirSync(fallbackDataDir, { recursive: true })
      resolvedDataDir = fallbackDataDir
    }
  }
  return resolvedDataDir
}

/** Schema installed for every prompt store connection. */
const PROMPT_SCHEMA = `
  PRAGMA journal_mode = DELETE;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS prompt_cards (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    skill_id TEXT NOT NULL DEFAULT 'auto',
    group_id TEXT NOT NULL DEFAULT 'other',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS prompt_overrides (
    template_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    skill_id TEXT NOT NULL DEFAULT 'auto',
    group_id TEXT NOT NULL DEFAULT 'other',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS skill_states (
    name TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`

/**
 * Group table. A group belongs to exactly one kind: `skill` groups label skill
 * cards, `prompt` groups group prompt cards. Names are unique per kind, so
 * 「其他」 exists once for each kind.
 */
const GROUPS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    descr TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS groups_kind_name ON groups (kind, name_key);
`

/**
 * Skill-library cards. A card is a prompt entry point: it may describe a skill
 * this machine has installed (installed = 1, skill_dir points at the copied
 * folder) or just stand in for one the user still has to import.
 */
const SKILL_CARDS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS skill_cards (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'skill-other',
    summary TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    installed INTEGER NOT NULL DEFAULT 0,
    skill_dir TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`

/**
 * Built-in content the user removed from the workbench pages. The rows are
 * tombstones: the bundled skill and the example template stay in the package,
 * so putting one back is a single flip. `prev_state` remembers the skill
 * switch (enabled / manual / disabled) it had before it was hidden.
 */
const HIDDEN_SCHEMA = `
  CREATE TABLE IF NOT EXISTS hidden_builtins (
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    prev_state TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (kind, ref)
  );
`

/**
 * Skills shipped in `skills/`. They are read-only from the workbench: deleting
 * a card that points at one of them must not remove package files.
 */
const BUNDLED_SKILLS = new Set([
  'web-test-case-generator',
])

/** Provider name registered on `ctx.skills`. */
const PROVIDER = 'quality-workbench'

/** Same-origin endpoint used by the add-card dialog. */
const IMPORT_PATH = '/quality-workbench/api/skills/import'

/** Same-origin endpoint used to remove an imported skill. */
const DELETE_PATH = '/quality-workbench/api/skills/delete'

/** Same-origin endpoint for prompt cards and template overrides. */
const PROMPTS_PATH = '/quality-workbench/api/prompts'

/** Same-origin endpoint for the shared group taxonomy. */
const GROUPS_PATH = '/quality-workbench/api/groups'
const SKILL_CARDS_PATH = '/quality-workbench/api/skill-cards'

/** Same-origin endpoint for the per-skill invocation state. */
const SKILL_STATE_PATH = '/quality-workbench/api/skills/state'

/** Three per-skill states: normal, hidden from the model, or fully disabled. */
const SKILL_STATES = ['enabled', 'manual', 'disabled']

/** The two group kinds: skill cards use `skill`, prompt cards use `prompt`. */
const GROUP_KINDS = ['skill', 'prompt']

/** The default group of each kind. Both are protected from deletion. */
const DEFAULT_GROUPS = [
  { id: 'skill-other', kind: 'skill', name: '其他' },
  { id: 'other', kind: 'prompt', name: '其他' },
]

/** Group id that receives content whose own group was deleted, per kind. */
const FALLBACK_GROUPS = { skill: 'skill-other', prompt: 'other' }

/** Temporary holding area for a skill directory while its catalog entry is rewritten. */
const trashDir = join(packageDir, '.trash')

/** The registration lifecycle handle, used to refresh the catalog after mutation. */
let providerControl = null

/** One import at a time; a second click is refused rather than racing the copy. */
let importing = false

/** One delete at a time; imports wait too, so the catalog cannot be rewritten concurrently. */
let deleting = false

/** Render a native path with forward slashes, matching SkillResourceBase conventions. */
function toResourcePath(path) {
  return path.split(sep).join('/')
}

/**
 * Remove the YAML frontmatter block from a skill file, keeping the Markdown body.
 * @param {string} raw - the full `SKILL.md` content.
 * @returns {string} the instruction body.
 */
function stripFrontmatter(raw) {
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u.exec(raw)
  return (match === null ? raw : raw.slice(match[0].length)).trim()
}

/**
 * Minimal YAML-frontmatter reader for the fields a skill needs. It supports
 * single-line values and `|` / `>` block scalars; nested maps and lists are
 * ignored on purpose.
 * @param {string} raw - the full `SKILL.md` content.
 * @returns {Record<string, string>} top-level scalar fields.
 */
function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (match === null) return {}
  const data = {}
  let key = null
  let style = '|'
  let block = []
  const flush = () => {
    if (key !== null) {
      const text = block.join(style === '>' ? ' ' : '\n').trim()
      if (text !== '') data[key] = text
    }
    key = null
    style = '|'
    block = []
  }
  for (const line of match[1].split(/\r?\n/u)) {
    if (key !== null && (line.trim() === '' || /^\s+/u.test(line))) {
      block.push(line.trim())
      continue
    }
    flush()
    const item = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/u.exec(line)
    if (item === null) continue
    const value = item[2].trim()
    if (value === '|' || value === '>' || value === '|-' || value === '>-') {
      key = item[1]
      style = value.startsWith('>') ? '>' : '|'
      block = []
      continue
    }
    let text = value
    if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
      text = text.slice(1, -1)
    }
    data[item[1]] = text
  }
  flush()
  return data
}

/** Create an error the client can map to a friendly message. */
function skillError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

/** True when `child` is `parent` itself or lives below it. */
function isInside(parent, child) {
  return child === parent || child.startsWith(parent + sep)
}

/** Read and validate the SKILL.md of the selected directory. */
async function readSkillMeta(sourceDir) {
  let raw
  try {
    raw = await readFile(join(sourceDir, 'SKILL.md'), 'utf8')
  } catch {
    throw skillError('missing-skill-md', '该目录下没有 SKILL.md')
  }
  const meta = parseFrontmatter(raw)
  const candidate = typeof meta.name === 'string' && meta.name.trim() !== ''
    ? meta.name.trim()
    : basename(sourceDir)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(candidate)) {
    throw skillError('invalid-name', 'SKILL.md 中的 name 不合法')
  }
  return {
    name: candidate,
    description: typeof meta.description === 'string' ? meta.description.trim() : '',
    whenToUse: typeof meta.whenToUse === 'string' ? meta.whenToUse.trim() : '',
    userInvocable: meta['user-invocable'] !== 'false',
    modelInvocable: meta['model-invocable'] !== 'false',
  }
}

/** Send one JSON response and finish it. */
function sendJson(response, status, payload) {
  if (response.headersSent) {
    response.end()
    return
  }
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}

/** Send a uniform error envelope. */
function sendError(response, status, error, extra = {}) {
  sendJson(response, status, { ok: false, error, ...extra })
}

/** Read a small JSON request body. */
async function readJsonBody(request, limit = 8192) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Only the page served by this DSH instance may read or write workbench data.
 * A cross-site form cannot set the custom header, so it never reaches the
 * handler; the origin check closes the remaining gap.
 */
function isTrustedPageRequest(request) {
  if (request.headers['x-quality-workbench'] !== '1') return false
  const site = request.headers['sec-fetch-site']
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') return false
  const origin = request.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

function isTrustedWrite(request) {
  if (request.method !== 'POST') return false
  const type = String(request.headers['content-type'] || '')
  if (!type.toLowerCase().includes('application/json')) return false
  return isTrustedPageRequest(request)
}

function isTrustedRead(request) {
  return request.method === 'GET' && isTrustedPageRequest(request)
}

/** Trim and cap a text field from a prompt payload. */
function promptText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** Validate the editable fields shared by custom cards and template overrides. */
function readPromptFields(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw skillError('invalid-prompt', '提示词数据格式不正确')
  }
  const title = promptText(input.title, 300)
  const prompt = promptText(input.prompt, 50000)
  if (title === '') throw skillError('invalid-prompt', '提示词标题不能为空')
  if (prompt === '') throw skillError('invalid-prompt', '提示词内容不能为空')
  const skillId = promptText(input.skillId, 200)
  return {
    title,
    description: promptText(input.desc, 1000),
    prompt,
    skillId,
    group: promptText(input.group, 200) || FALLBACK_GROUPS.prompt,
  }
}

/** Validate the id of a stored skill card. */
function skillCardId(value) {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id)) {
    throw skillError('invalid-skill', '技能卡片 id 不合法')
  }
  return id
}

/** Validate the editable fields of a skill card. */
function readSkillCardFields(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw skillError('invalid-skill', '技能卡片数据格式不正确')
  }
  const name = promptText(input.name, 64)
  if (!/^[A-Za-z0-9._-]{1,64}$/u.test(name)) {
    throw skillError('invalid-skill', '技能卡片的技能名不合法')
  }
  const title = promptText(input.title, 200)
  if (title === '') throw skillError('invalid-skill', '技能卡片标题不能为空')
  const prompt = promptText(input.prompt, 50000)
  if (prompt === '') throw skillError('invalid-skill', '技能卡片提示词不能为空')
  return {
    name,
    title,
    category: promptText(input.category, 200) || FALLBACK_GROUPS.skill,
    summary: promptText(input.summary, 1000),
    prompt,
    installed: input.installed === true,
    skillDir: promptText(input.skillDir, 1024),
  }
}

/** Validate the kind of a group typed or posted by the page. */
function readGroupKind(value) {
  const kind = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (GROUP_KINDS.includes(kind)) return kind
  throw skillError('invalid-group', '分组分类必须是「技能」或「提示词」')
}

/**
 * Install the group table and make sure both default groups exist. The starter
 * package only creates the current schema; it deliberately does not adopt or
 * rebuild a database written by an older build.
 */
function ensureGroups(db) {
  db.exec(GROUPS_SCHEMA)
  const insert = db.prepare(
    'INSERT OR IGNORE INTO groups (id, kind, name, name_key, descr, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
  const base = Date.parse('2024-01-01T00:00:00.000Z')
  DEFAULT_GROUPS.forEach((group, index) => {
    insert.run(group.id, group.kind, group.name, groupNameKey(group.name), '', new Date(base + index * 1000).toISOString())
  })
}

/** Normalise a group name for the case-insensitive uniqueness check. */
function groupNameKey(value) {
  return value.trim().toLowerCase()
}

/** Validate a group name typed by the user. */
function readGroupName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (name === '') throw skillError('invalid-group', '分组名称不能为空')
  if (name.length > 32) throw skillError('invalid-group', '分组名称最长 32 个字符')
  if (/[\u0000-\u001f\u007f]/u.test(name)) throw skillError('invalid-group', '分组名称包含非法字符')
  return name
}

/** Validate the optional one-line description of a group. */
function readGroupDescr(value) {
  const descr = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (descr.length > 200) throw skillError('invalid-group', '分组说明最长 200 个字符')
  if (/[\u0000-\u001f\u007f]/u.test(descr)) throw skillError('invalid-group', '分组说明包含非法字符')
  return descr
}

/** Validate a custom card id or a built-in template id. */
function promptKey(value, pattern, label) {
  const key = typeof value === 'string' ? value.trim() : ''
  if (!pattern.test(key)) throw skillError('invalid-prompt', label + '不合法')
  return key
}

/** Validate the kind + reference of a hidden built-in; an empty ref means "all". */
function builtinRef(kind, ref, allowAll = false) {
  if (kind !== 'skill' && kind !== 'template') throw skillError('invalid-skill', '未知的内置类型')
  const value = typeof ref === 'string' ? ref.trim() : ''
  if (value === '' && allowAll) return { kind, ref: '' }
  const pattern = kind === 'skill' ? /^[a-z0-9][a-z0-9-]{0,63}$/u : /^[a-z0-9][a-z0-9-]{0,79}$/u
  if (!pattern.test(value)) {
    throw skillError(
      kind === 'skill' ? 'invalid-skill' : 'invalid-prompt',
      (kind === 'skill' ? '技能名' : '模板 id') + '不合法',
    )
  }
  return { kind, ref: value }
}

/**
 * Open one SQLite store for this plugin activation. The loader may call
 * `apply()` again after a hot reload, so the connection and prepared
 * statements must be owned by the activation, not by the module.
 */
function createPromptStore() {
  const dbPath = process.env.QUALITY_WORKBENCH_DB
    ? resolve(process.env.QUALITY_WORKBENCH_DB)
    : join(activeDataDir(), 'quality-workbench.db')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(PROMPT_SCHEMA)
  db.exec(SKILL_CARDS_SCHEMA)
  db.exec(HIDDEN_SCHEMA)
  ensureGroups(db)
  const upsertCard = db.prepare(`
    INSERT INTO prompt_cards (id, title, description, prompt, skill_id, group_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      prompt = excluded.prompt,
      skill_id = excluded.skill_id,
      group_id = excluded.group_id,
      updated_at = excluded.updated_at
  `)
  const upsertOverride = db.prepare(`
    INSERT INTO prompt_overrides (template_id, title, description, prompt, skill_id, group_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(template_id) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      prompt = excluded.prompt,
      skill_id = excluded.skill_id,
      group_id = excluded.group_id,
      updated_at = excluded.updated_at
  `)
  const selectCards = db.prepare(`
    SELECT id, title, description, prompt, skill_id, group_id
    FROM prompt_cards
    ORDER BY created_at DESC, id DESC
  `)
  const selectOverrides = db.prepare(`
    SELECT template_id, title, description, prompt, skill_id, group_id
    FROM prompt_overrides
  `)
  const deleteCardStatement = db.prepare('DELETE FROM prompt_cards WHERE id = ?')
  const selectGroups = db.prepare('SELECT id, kind, name, descr, created_at FROM groups ORDER BY created_at DESC, id DESC')
  const selectGroup = db.prepare('SELECT id, kind, name, descr FROM groups WHERE id = ?')
  const selectGroupByKey = db.prepare('SELECT id FROM groups WHERE kind = ? AND name_key = ?')
  const insertGroup = db.prepare('INSERT INTO groups (id, kind, name, name_key, descr, created_at) VALUES (?, ?, ?, ?, ?, ?)')
  const renameGroupStatement = db.prepare('UPDATE groups SET name = ?, name_key = ?, descr = ? WHERE id = ?')
  const deleteGroupStatement = db.prepare('DELETE FROM groups WHERE id = ?')
  const reassignCards = db.prepare('UPDATE prompt_cards SET group_id = ? WHERE group_id = ?')
  const reassignOverrides = db.prepare('UPDATE prompt_overrides SET group_id = ? WHERE group_id = ?')
  const reassignSkillCards = db.prepare('UPDATE skill_cards SET category = ? WHERE category = ?')
  const selectSkillCards = db.prepare(`
    SELECT id, name, title, category, summary, prompt, installed, skill_dir
    FROM skill_cards
    ORDER BY created_at DESC, id DESC
  `)
  const upsertSkillCard = db.prepare(`
    INSERT INTO skill_cards (id, name, title, category, summary, prompt, installed, skill_dir, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      title = excluded.title,
      category = excluded.category,
      summary = excluded.summary,
      prompt = excluded.prompt,
      installed = excluded.installed,
      skill_dir = excluded.skill_dir,
      updated_at = excluded.updated_at
  `)
  const deleteSkillCardStatement = db.prepare('DELETE FROM skill_cards WHERE id = ?')
  const selectHiddenBuiltins = db.prepare('SELECT kind, ref, prev_state FROM hidden_builtins ORDER BY created_at, ref')
  const insertHiddenBuiltin = db.prepare(`
    INSERT INTO hidden_builtins (kind, ref, prev_state, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(kind, ref) DO UPDATE SET prev_state = excluded.prev_state
  `)
  const deleteHiddenBuiltin = db.prepare('DELETE FROM hidden_builtins WHERE kind = ? AND ref = ?')
  const deleteHiddenKind = db.prepare('DELETE FROM hidden_builtins WHERE kind = ?')
  const selectSkillStates = db.prepare('SELECT name, state FROM skill_states')
  const upsertSkillState = db.prepare(`
    INSERT INTO skill_states (name, state, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at
  `)

  /**
   * Map a stored prompt-side group value onto an existing prompt group. Skill
   * cards keep their own values in the browser, so only `prompt` groups are
   * valid here.
   */
  function resolveGroupId(value) {
    const id = typeof value === 'string' ? value.trim() : ''
    if (id === '') return FALLBACK_GROUPS.prompt
    const row = selectGroup.get(id)
    return row === undefined || row.kind !== 'prompt' ? FALLBACK_GROUPS.prompt : id
  }

  function snapshot() {
    const custom = selectCards.all().map((row) => ({
      id: row.id,
      title: row.title,
      desc: row.description,
      prompt: row.prompt,
      skillId: row.skill_id,
      group: row.group_id,
    }))
    const overrides = {}
    for (const row of selectOverrides.all()) {
      overrides[row.template_id] = {
        title: row.title,
        desc: row.description,
        prompt: row.prompt,
        skillId: row.skill_id,
        group: row.group_id,
      }
    }
    return { custom, overrides, ...hiddenSnapshot() }
  }

  function saveCard(id, input) {
    const fields = readPromptFields(input)
    const group = resolveGroupId(fields.group)
    const now = new Date().toISOString()
    upsertCard.run(
      id,
      fields.title,
      fields.description,
      fields.prompt,
      fields.skillId,
      group,
      now,
      now,
    )
    return { id, ...fields, group }
  }

  function saveOverride(templateId, input) {
    const fields = readPromptFields(input)
    const group = resolveGroupId(fields.group)
    upsertOverride.run(
      templateId,
      fields.title,
      fields.description,
      fields.prompt,
      fields.skillId,
      group,
      new Date().toISOString(),
    )
    return { ...fields, group }
  }

  /**
   * Create the prompt groups a backup names when this database has no group
   * with that name. A group is matched by name first, then its id is reused;
   * an id already taken by another group gets a fresh one and the file id is
   * remapped. Only prompt groups are adopted: skill categories stay local.
   * @returns the file id → local id map and how many groups were created.
   */
  function adoptImportGroups(fileGroups) {
    const list = Array.isArray(fileGroups) ? fileGroups.slice(0, 200) : []
    const map = new Map()
    const now = Date.now()
    let created = 0
    for (const entry of list) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      if (entry.kind !== undefined && entry.kind !== 'prompt') continue
      let name
      try {
        name = readGroupName(entry.name)
      } catch {
        continue
      }
      let descr = ''
      try {
        descr = readGroupDescr(entry.descr)
      } catch {
        descr = ''
      }
      const key = groupNameKey(name)
      const rawId = typeof entry.id === 'string' ? entry.id.trim() : ''
      const byName = selectGroupByKey.get('prompt', key)
      if (byName !== undefined) {
        if (rawId !== '') map.set(rawId, byName.id)
        continue
      }
      const usableId = rawId !== '' && rawId.length <= 200 && !/[\u0000-\u001f\u007f]/u.test(rawId)
        && selectGroup.get(rawId) === undefined
      const id = usableId
        ? rawId
        : 'group-' + (now + created).toString(36) + '-' + Math.random().toString(36).slice(2, 8)
      try {
        insertGroup.run(id, 'prompt', name, key, descr, new Date(now + created * 1000).toISOString())
      } catch {
        continue
      }
      created += 1
      if (rawId !== '') map.set(rawId, id)
    }
    return { map, created }
  }

  /** Point an imported card at the local group its file group was adopted as. */
  function remapImportedGroup(card, groupMap) {
    if (card === null || typeof card !== 'object' || Array.isArray(card)) return card
    const raw = typeof card.group === 'string' ? card.group.trim() : ''
    if (raw === '' || !groupMap.has(raw)) return card
    const local = groupMap.get(raw)
    return local === raw ? card : { ...card, group: local }
  }

  function importSnapshot(custom, overrides, fileGroups) {
    const cards = Array.isArray(custom) ? custom.slice(0, 500) : []
    const templates = overrides !== null && typeof overrides === 'object' && !Array.isArray(overrides)
      ? Object.entries(overrides).slice(0, 200)
      : []
    db.exec('BEGIN')
    let importedCards = 0
    let importedOverrides = 0
    let importedGroups = 0
    let groupMap = new Map()
    try {
      const adopted = adoptImportGroups(fileGroups)
      groupMap = adopted.map
      importedGroups = adopted.created
      for (const card of cards) {
        if (card === null || typeof card !== 'object') continue
        try {
          const id = promptKey(card.id, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u, '提示词 id')
          saveCard(id, remapImportedGroup(card, groupMap))
          importedCards += 1
        } catch (error) {
          if (!error || error.code !== 'invalid-prompt') throw error
        }
      }
      for (const [templateId, card] of templates) {
        if (card === null || typeof card !== 'object') continue
        try {
          const id = promptKey(templateId, /^[a-z0-9][a-z0-9-]{0,79}$/u, '模板 id')
          saveOverride(id, remapImportedGroup(card, groupMap))
          importedOverrides += 1
        } catch (error) {
          if (!error || error.code !== 'invalid-prompt') throw error
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
    return { cards: importedCards, overrides: importedOverrides, groups: importedGroups }
  }

  function listGroups() {
    return selectGroups.all().map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      descr: row.descr || '',
      createdAt: row.created_at,
    }))
  }

  function createGroup(input) {
    const kind = readGroupKind(input && input.kind)
    const name = readGroupName(input && input.name)
    const descr = readGroupDescr(input && input.descr)
    const key = groupNameKey(name)
    if (selectGroupByKey.get(kind, key) !== undefined) {
      throw skillError('duplicate-group', '同分类下已存在同名分组')
    }
    const now = new Date().toISOString()
    const id = 'group-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    insertGroup.run(id, kind, name, key, descr, now)
    return { id, kind, name, descr, createdAt: now }
  }

  function renameGroup(id, input) {
    const target = typeof id === 'string' ? id.trim() : ''
    const row = selectGroup.get(target)
    if (row === undefined) throw skillError('invalid-group', '分组不存在')
    const source = input && typeof input === 'object' ? input : { name: input }
    const name = readGroupName(source.name)
    // A missing field keeps the stored description, so older callers still work.
    const descr = source.descr === undefined ? row.descr || '' : readGroupDescr(source.descr)
    const key = groupNameKey(name)
    const conflict = selectGroupByKey.get(row.kind, key)
    if (conflict !== undefined && conflict.id !== target) {
      throw skillError('duplicate-group', '同分类下已存在同名分组')
    }
    renameGroupStatement.run(name, key, descr, target)
    return { id: target, kind: row.kind, name, descr }
  }

  /**
   * Delete a group and move everything bound to it to the fallback group. The
   * local skill cards live in the browser, so the client repeats the same move
   * for them after this call succeeds.
   */
  function deleteGroup(id) {
    const target = typeof id === 'string' ? id.trim() : ''
    const row = selectGroup.get(target)
    if (row === undefined) throw skillError('invalid-group', '分组不存在')
    if (DEFAULT_GROUPS.some((group) => group.id === target)) {
      throw skillError('protected-group', '默认分组「其他」不能删除')
    }
    const fallback = FALLBACK_GROUPS[row.kind] || FALLBACK_GROUPS.prompt
    db.exec('BEGIN')
    try {
      const cards = reassignCards.run(fallback, target)
      const overrides = reassignOverrides.run(fallback, target)
      const skillCards = reassignSkillCards.run(fallback, target)
      deleteGroupStatement.run(target)
      db.exec('COMMIT')
      return {
        kind: row.kind,
        cards: Number(cards.changes || 0),
        overrides: Number(overrides.changes || 0),
        skillCards: Number(skillCards.changes || 0),
      }
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
  }

  /**
   * Skill-library cards, newest first. The shape matches what the page renders,
   * so the client can replace its list with one response.
   */
  function skillCardSnapshot() {
    return {
      cards: selectSkillCards.all().map((row) => ({
        id: row.id,
        name: row.name,
        title: row.title,
        category: row.category || FALLBACK_GROUPS.skill,
        summary: row.summary || '',
        prompt: row.prompt,
        installed: Number(row.installed) === 1,
        skillDir: row.skill_dir || '',
      })),
      ...hiddenSnapshot(),
    }
  }

  /** Insert or update one card; the id is validated by the caller's route. */
  function saveSkillCard(id, input) {
    const card = readSkillCardFields(input)
    const now = new Date().toISOString()
    upsertSkillCard.run(
      id,
      card.name,
      card.title,
      card.category,
      card.summary,
      card.prompt,
      card.installed ? 1 : 0,
      card.skillDir,
      now,
      now,
    )
    return { id, ...card }
  }

  /** Delete many cards in one transaction; unknown ids are ignored. */
  function removeSkillCards(ids) {
    const list = Array.isArray(ids) ? ids : []
    let removed = 0
    db.exec('BEGIN')
    try {
      for (const id of list) {
        const key = skillCardId(id)
        removed += Number(deleteSkillCardStatement.run(key).changes || 0)
      }
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
    return { removed }
  }

  /** Move every card of a deleted group to the fallback group of its kind. */
  function assignSkillCards(from, to) {
    const source = typeof from === 'string' ? from.trim() : ''
    if (source === '') return { moved: 0 }
    const target = typeof to === 'string' && to.trim() !== '' ? to.trim() : FALLBACK_GROUPS.skill
    const result = reassignSkillCards.run(target, source)
    return { moved: Number(result.changes || 0) }
  }

  /** Bulk insert used once when a browser still holds the old local cards. */
  function importSkillCards(cards) {
    const list = Array.isArray(cards) ? cards.slice(0, 500) : []
    let imported = 0
    db.exec('BEGIN')
    try {
      for (const card of list) {
        if (card === null || typeof card !== 'object' || Array.isArray(card)) continue
        try {
          const id = skillCardId(card.id)
          saveSkillCard(id, card)
          imported += 1
        } catch (error) {
          if (!error || error.code !== 'invalid-skill') throw error
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
    return { cards: imported }
  }

  /**
   * The per-skill invocation state, keyed by skill name. A skill without a row
   * runs normally, so an untouched install needs no backfill.
   */
  function listSkillStates() {
    const states = {}
    for (const row of selectSkillStates.all()) {
      if (SKILL_STATES.includes(row.state)) states[row.name] = row.state
    }
    return states
  }

  /** Store one state for many skills in a single transaction. */
  function saveSkillStates(names, state) {
    if (!SKILL_STATES.includes(state)) {
      throw skillError('invalid-skill', '技能状态必须是「启用 / 仅手动 / 禁用」之一')
    }
    const stamp = new Date().toISOString()
    db.exec('BEGIN')
    try {
      for (const name of names) upsertSkillState.run(name, state, stamp)
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
    return names.length
  }

  /** Store one skill state; an unknown skill name or state is rejected. */
  function saveSkillState(name, state) {
    const key = typeof name === 'string' ? name.trim() : ''
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(key)) {
      throw skillError('invalid-skill', '技能名不合法')
    }
    if (!SKILL_STATES.includes(state)) {
      throw skillError('invalid-skill', '技能状态必须是「启用 / 仅手动 / 禁用」之一')
    }
    upsertSkillState.run(key, state, new Date().toISOString())
    return { name: key, state }
  }

  /**
   * Built-in content the user removed, split by kind for the two pages. Rows
   * are tombstones only: nothing under `skills/` is touched, so restoring is a
   * single delete.
   */
  function hiddenSnapshot() {
    const hiddenSkills = []
    const hiddenTemplates = []
    for (const row of selectHiddenBuiltins.all()) {
      if (row.kind === 'skill') hiddenSkills.push(row.ref)
      if (row.kind === 'template') hiddenTemplates.push(row.ref)
    }
    return { hiddenSkills, hiddenTemplates }
  }

  /** Tombstone one built-in; `prevState` is the skill switch to put back. */
  function hideBuiltin(kind, ref, prevState = '') {
    const key = builtinRef(kind, ref)
    insertHiddenBuiltin.run(
      key.kind,
      key.ref,
      typeof prevState === 'string' ? prevState : '',
      new Date().toISOString(),
    )
    return { kind: key.kind, ref: key.ref }
  }

  /** Put removed built-ins back — one of them, or every one of a kind. */
  function restoreBuiltin(kind, ref) {
    const key = builtinRef(kind, ref, true)
    const rows = selectHiddenBuiltins.all()
      .filter((row) => row.kind === key.kind && (key.ref === '' || row.ref === key.ref))
    if (key.ref === '') deleteHiddenKind.run(key.kind)
    else deleteHiddenBuiltin.run(key.kind, key.ref)
    return {
      kind: key.kind,
      restored: rows.map((row) => ({ ref: row.ref, prevState: row.prev_state })),
    }
  }

  return {
    snapshot,
    saveCard,
    saveOverride,
    skillCardSnapshot,
    saveSkillCard,
    removeSkillCards,
    assignSkillCards,
    importSkillCards,
    listSkillStates,
    saveSkillState,
    saveSkillStates,
    hiddenSnapshot,
    hideBuiltin,
    restoreBuiltin,
    removeCard(id) {
      return deleteCardStatement.run(id)
    },
    importSnapshot,
    listGroups,
    createGroup,
    renameGroup,
    deleteGroup,
    close() {
      db.close()
    },
  }
}

/**
 * The skill catalog, or the last good copy when `skills/catalog.json` is briefly
 * unreadable. The provider and the state endpoint both read through this, so a
 * transient error never empties the page.
 */
function safeCatalog() {
  try {
    catalog = readCatalog()
  } catch {
    // Keep the last good catalog.
  }
  return catalog
}

/** True when `name` is one of the skills this package registers. */
function isRegisteredSkill(name) {
  return safeCatalog().some((skill) => skill.name === name)
}
/**
 * Register the bundled QA skills with the Host skill registry.
 * @param ctx - the loader context of this bundle row.
 */
export function apply(ctx) {
  const promptStore = createPromptStore()
  ctx.effect(() => () => {
    try {
      promptStore.close()
    } catch {
      // Closing twice is harmless; the loader may dispose the row after a reload.
    }
  }, 'quality-workbench: prompt database')

  ctx.skills.registerProvider((control) => {
    providerControl = control
    return {
      name: PROVIDER,
      async list() {
        const skills = safeCatalog()
        // A disabled skill disappears from every session catalog; a manual one
        // stays loadable by name but is never offered to the model.
        const states = promptStore.listSkillStates()
        return skills
          .filter((skill) => states[skill.name] !== 'disabled')
          .map((skill) => {
            const manual = states[skill.name] === 'manual'
            const directory = join(skillsDir, skill.name)
            return {
              name: skill.name,
              path: join(directory, 'SKILL.md'),
              description: skill.description,
              ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
              invocation: {
                modelInvocable: !manual && skill.modelInvocable !== false,
                userInvocable: skill.userInvocable !== false,
              },
              provider: PROVIDER,
              source: 'bundled',
              rank: 600,
              resourceBase: { kind: 'directory', path: toResourcePath(directory) },
              locator: join(directory, 'SKILL.md'),
            }
          })
      },
      async get(candidate, options) {
        let raw
        try {
          raw = await readFile(candidate.locator, { encoding: 'utf8', signal: options.signal })
        } catch (error) {
          // A transient failure may clear on the next lookup; ask the registry to retry.
          if (options.signal?.aborted === true) throw error
          control.invalidate()
          return undefined
        }
        const { rank: _rank, locator: _locator, ...summary } = candidate
        return { ...summary, content: stripFrontmatter(raw) }
      },
    }
  })

  ctx.inject(['webServer'], (scope) => {
    const disposeImport = scope.webServer.register({
      kind: 'exact',
      path: IMPORT_PATH,
      handler: async (request, response) => {
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        if (importing || deleting) {
          sendError(response, 409, '正在处理另一个技能，请稍后再试', { code: 'busy' })
          return
        }
        let body
        try {
          body = await readJsonBody(request)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error)
          return
        }
        const raw = typeof body.sourceDir === 'string' ? body.sourceDir.trim() : ''
        if (raw === '' || !isAbsolute(raw)) {
          sendError(response, 400, '请提供技能目录的绝对路径', { code: 'invalid-path' })
          return
        }
        const sourceDir = resolve(raw)
        if (isInside(skillsDir, sourceDir) || isInside(sourceDir, skillsDir)) {
          sendError(response, 400, '不能选择插件自身的 skills 目录', { code: 'invalid-source' })
          return
        }
        let info
        try {
          info = await stat(sourceDir)
        } catch {
          sendError(response, 404, '目录不存在', { code: 'not-found' })
          return
        }
        if (!info.isDirectory()) {
          sendError(response, 400, '请选择文件夹，而不是文件', { code: 'not-directory' })
          return
        }
        let meta
        try {
          meta = await readSkillMeta(sourceDir)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error, {
            code: error && typeof error.code === 'string' ? error.code : 'invalid-skill',
          })
          return
        }
        try {
          catalog = readCatalog()
        } catch {
          // Validation below still refuses a duplicate name from the stale copy.
        }
        if (catalog.some((item) => item.name === meta.name)) {
          sendError(response, 409, '插件 skills 目录下已存在同名技能：' + meta.name, { code: 'exists' })
          return
        }
        const destination = join(skillsDir, meta.name)
        try {
          await stat(destination)
          sendError(response, 409, '插件 skills 目录下已存在同名技能：' + meta.name, { code: 'exists' })
          return
        } catch {
          // The destination does not exist, which is what the copy needs.
        }
        importing = true
        try {
          try {
            await cp(sourceDir, destination, { recursive: true, force: false, errorOnExist: true })
          } catch (error) {
            await rm(destination, { recursive: true, force: true }).catch(() => {})
            sendError(response, 500, '复制技能目录失败：' + (error && error.message ? error.message : error), {
              code: 'copy-failed',
            })
            return
          }
          const entry = {
            name: meta.name,
            description: meta.description,
            ...(meta.whenToUse === '' ? {} : { whenToUse: meta.whenToUse }),
            userInvocable: meta.userInvocable,
            modelInvocable: meta.modelInvocable,
          }
          catalog.push(entry)
          try {
            await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf8')
          } catch (error) {
            catalog.pop()
            await rm(destination, { recursive: true, force: true }).catch(() => {})
            sendError(response, 500, '写入技能目录索引失败：' + (error && error.message ? error.message : error), {
              code: 'catalog-failed',
            })
            return
          }
          if (providerControl !== null && typeof providerControl.invalidate === 'function') {
            providerControl.invalidate()
          }
          sendJson(response, 200, {
            ok: true,
            skill: {
              name: meta.name,
              description: meta.description,
              whenToUse: meta.whenToUse,
              path: destination,
            },
          })
        } finally {
          importing = false
        }
      },
    })
    const disposeDelete = scope.webServer.register({
      kind: 'exact',
      path: DELETE_PATH,
      handler: async (request, response) => {
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        if (importing || deleting) {
          sendError(response, 409, '正在处理另一个技能，请稍后再试', { code: 'busy' })
          return
        }
        deleting = true
        try {
          let body
          try {
            body = await readJsonBody(request)
          } catch (error) {
            sendError(response, 400, error && error.message ? error.message : error)
            return
          }
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(name) || basename(name) !== name) {
            sendError(response, 400, '技能名不合法', { code: 'invalid-name' })
            return
          }
          if (BUNDLED_SKILLS.has(name)) {
            sendError(response, 403, '内置技能不能删除，请直接删除卡片', { code: 'bundled-skill' })
            return
          }
          const target = join(skillsDir, name)
          if (!isInside(skillsDir, target) || target === skillsDir) {
            sendError(response, 400, '技能目录不安全，已拒绝删除', { code: 'invalid-target' })
            return
          }
          let info = null
          try {
            info = await lstat(target)
          } catch (error) {
            if (!error || error.code !== 'ENOENT') {
              sendError(response, 500, '读取技能目录失败：' + (error && error.message ? error.message : error), {
                code: 'delete-failed',
              })
              return
            }
          }
          if (info !== null) {
            if (info.isSymbolicLink() || !info.isDirectory()) {
              sendError(response, 400, '技能目录不安全，已拒绝删除', { code: 'invalid-target' })
              return
            }
            let real = null
            try {
              real = await realpath(target)
            } catch {
              real = null
            }
            if (real === null || !isInside(skillsDir, real) || real === skillsDir) {
              sendError(response, 400, '技能目录不安全，已拒绝删除', { code: 'invalid-target' })
              return
            }
          }
          const catalogIndex = catalog.findIndex((item) => item && item.name === name)
          if (info === null && catalogIndex < 0) {
            sendError(response, 404, '技能目录不存在', { code: 'not-found' })
            return
          }
          let backupPath = null
          if (info !== null) {
            try {
              await mkdir(trashDir, { recursive: true })
              backupPath = join(trashDir, name + '-' + Date.now().toString(36) + '-' + randomUUID().slice(0, 8))
              await rename(target, backupPath)
            } catch (error) {
              sendError(response, 500, '删除技能文件失败：' + (error && error.message ? error.message : error), {
                code: 'delete-failed',
              })
              return
            }
          }
          if (catalogIndex >= 0) {
            const [removed] = catalog.splice(catalogIndex, 1)
            try {
              await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf8')
            } catch (error) {
              catalog.splice(catalogIndex, 0, removed)
              if (backupPath !== null) await rename(backupPath, target).catch(() => {})
              sendError(response, 500, '写入技能目录索引失败：' + (error && error.message ? error.message : error), {
                code: 'catalog-failed',
              })
              return
            }
          }
          if (backupPath !== null) {
            await rm(backupPath, { recursive: true, force: true }).catch(() => {})
          }
          if (providerControl !== null && typeof providerControl.invalidate === 'function') {
            providerControl.invalidate()
          }
          sendJson(response, 200, { ok: true, skill: { name } })
        } finally {
          deleting = false
        }
      },
    })
    const disposePrompts = scope.webServer.register({
      kind: 'exact',
      path: PROMPTS_PATH,
      handler: async (request, response) => {
        if (request.method === 'GET') {
          if (!isTrustedRead(request)) {
            sendError(response, 403, 'forbidden')
            return
          }
          try {
            sendJson(response, 200, { ok: true, ...promptStore.snapshot() })
          } catch (error) {
            sendError(response, 500, error && error.message ? error.message : error, {
              code: 'db-failed',
            })
          }
          return
        }
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        let body
        try {
          body = await readJsonBody(request, 8 * 1024 * 1024)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error)
          return
        }
        try {
          const action = typeof body.action === 'string' ? body.action : ''
          if (action === 'save') {
            if (body.kind === 'custom') {
              const id = promptKey(body.id, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u, '提示词 id')
              const card = promptStore.saveCard(id, body.card)
              sendJson(response, 200, { ok: true, card })
              return
            }
            if (body.kind === 'override') {
              const templateId = promptKey(body.templateId, /^[a-z0-9][a-z0-9-]{0,79}$/u, '模板 id')
              const override = promptStore.saveOverride(templateId, body.card)
              sendJson(response, 200, { ok: true, override })
              return
            }
            sendError(response, 400, '未知提示词类型', { code: 'invalid-prompt' })
            return
          }
          if (action === 'delete') {
            if (body.kind !== 'custom') {
              sendError(response, 400, '未知提示词类型', { code: 'invalid-prompt' })
              return
            }
            const id = promptKey(body.id, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u, '提示词 id')
            const result = promptStore.removeCard(id)
            sendJson(response, 200, { ok: true, deleted: result.changes > 0 })
            return
          }
          if (action === 'import') {
            const imported = promptStore.importSnapshot(body.custom, body.overrides, body.groups)
            sendJson(response, 200, { ok: true, imported, ...promptStore.snapshot(), groups: promptStore.listGroups() })
            return
          }
          if (action === 'hide' || action === 'restore') {
            if (body.kind !== 'template') {
              sendError(response, 400, '未知的内置类型', { code: 'invalid-prompt' })
              return
            }
            if (action === 'hide') {
              promptStore.hideBuiltin('template', promptKey(body.id, /^[a-z0-9][a-z0-9-]{0,79}$/u, '模板 id'))
            } else if (body.all === true) {
              promptStore.restoreBuiltin('template', '')
            } else {
              promptStore.restoreBuiltin('template', promptKey(body.id, /^[a-z0-9][a-z0-9-]{0,79}$/u, '模板 id'))
            }
            sendJson(response, 200, { ok: true, ...promptStore.snapshot() })
            return
          }
          sendError(response, 400, '未知操作', { code: 'invalid-action' })
        } catch (error) {
          if (error && error.code === 'invalid-prompt') {
            sendError(response, 400, error.message, { code: 'invalid-prompt' })
            return
          }
          sendError(response, 500, error && error.message ? error.message : error, {
            code: 'db-failed',
          })
        }
      },
    })
    const disposeSkillCards = scope.webServer.register({
      kind: 'exact',
      path: SKILL_CARDS_PATH,
      handler: async (request, response) => {
        if (request.method === 'GET') {
          if (!isTrustedRead(request)) {
            sendError(response, 403, 'forbidden')
            return
          }
          try {
            sendJson(response, 200, { ok: true, ...promptStore.skillCardSnapshot() })
          } catch (error) {
            sendError(response, 500, error && error.message ? error.message : error, {
              code: 'db-failed',
            })
          }
          return
        }
        if (request.method !== 'POST') {
          sendError(response, 405, 'method not allowed')
          return
        }
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        let body
        try {
          body = await readJsonBody(request, 8 * 1024 * 1024)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error)
          return
        }
        try {
          const action = typeof body.action === 'string' ? body.action : ''
          if (action === 'save') {
            const id = skillCardId(body.id)
            const card = promptStore.saveSkillCard(id, body.card)
            sendJson(response, 200, { ok: true, card, ...promptStore.skillCardSnapshot() })
            return
          }
          if (action === 'delete') {
            const ids = Array.isArray(body.ids) ? body.ids : (body.id === undefined ? [] : [body.id])
            const result = promptStore.removeSkillCards(ids)
            sendJson(response, 200, { ok: true, ...result, ...promptStore.skillCardSnapshot() })
            return
          }
          if (action === 'assign') {
            const result = promptStore.assignSkillCards(body.from, body.to)
            sendJson(response, 200, { ok: true, ...result, ...promptStore.skillCardSnapshot() })
            return
          }
          if (action === 'import') {
            const imported = promptStore.importSkillCards(body.cards)
            sendJson(response, 200, { ok: true, imported, ...promptStore.skillCardSnapshot() })
            return
          }
          if (action === 'hide' || action === 'restore') {
            if (action === 'hide') {
              const name = typeof body.name === 'string' ? body.name.trim() : ''
              if (!isRegisteredSkill(name)) {
                sendError(response, 404, '技能不存在', { code: 'unknown-skill' })
                return
              }
              const states = promptStore.listSkillStates()
              promptStore.hideBuiltin('skill', name, states[name] || 'enabled')
              // The card is gone, so the skill also leaves the session catalogs.
              promptStore.saveSkillState(name, 'disabled')
            } else {
              const restored = body.all === true
                ? promptStore.restoreBuiltin('skill', '')
                : promptStore.restoreBuiltin('skill', typeof body.name === 'string' ? body.name : '')
              for (const row of restored.restored) {
                if (SKILL_STATES.includes(row.prevState)) promptStore.saveSkillState(row.ref, row.prevState)
              }
            }
            if (providerControl !== null && typeof providerControl.invalidate === 'function') {
              providerControl.invalidate()
            }
            sendJson(response, 200, {
              ok: true,
              ...promptStore.skillCardSnapshot(),
              ...skillStateSnapshot(),
            })
            return
          }
          sendError(response, 400, '未知操作', { code: 'invalid-action' })
        } catch (error) {
          if (error && error.code === 'invalid-skill') {
            sendError(response, 400, error.message, { code: 'invalid-skill' })
            return
          }
          sendError(response, 500, error && error.message ? error.message : error, {
            code: 'db-failed',
          })
        }
      },
    })
    const disposeGroups = scope.webServer.register({
      kind: 'exact',
      path: GROUPS_PATH,
      handler: async (request, response) => {
        if (request.method === 'GET') {
          if (!isTrustedRead(request)) {
            sendError(response, 403, 'forbidden')
            return
          }
          try {
            sendJson(response, 200, { ok: true, groups: promptStore.listGroups() })
          } catch (error) {
            sendError(response, 500, error && error.message ? error.message : error, {
              code: 'db-failed',
            })
          }
          return
        }
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        let body
        try {
          body = await readJsonBody(request, 64 * 1024)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error)
          return
        }
        try {
          const action = typeof body.action === 'string' ? body.action : ''
          if (action === 'add') {
            const group = promptStore.createGroup({
              name: body.name, kind: body.kind, descr: body.descr,
            })
            sendJson(response, 200, { ok: true, group, groups: promptStore.listGroups() })
            return
          }
          if (action === 'rename') {
            const group = promptStore.renameGroup(body.id, {
              name: body.name, descr: body.descr,
            })
            sendJson(response, 200, { ok: true, group, groups: promptStore.listGroups() })
            return
          }
          if (action === 'delete') {
            const moved = promptStore.deleteGroup(body.id)
            sendJson(response, 200, {
              ok: true,
              deleted: true,
              moved,
              groups: promptStore.listGroups(),
              ...promptStore.snapshot(),
              ...promptStore.skillCardSnapshot(),
            })
            return
          }
          sendError(response, 400, '未知操作', { code: 'invalid-action' })
        } catch (error) {
          const code = error && error.code ? error.code : ''
          if (code === 'invalid-group' || code === 'duplicate-group' || code === 'protected-group') {
            sendError(response, code === 'duplicate-group' ? 409 : 400, error.message, { code })
            return
          }
          sendError(response, 500, error && error.message ? error.message : error, {
            code: 'db-failed',
          })
        }
      },
    })
    /** Registered skills with their invocation state, in catalog order. */
    function skillStateSnapshot() {
      const states = promptStore.listSkillStates()
      return {
        skills: safeCatalog().map((skill) => ({
          name: skill.name,
          description: skill.description,
          state: states[skill.name] || 'enabled',
        })),
        states,
        ...promptStore.hiddenSnapshot(),
      }
    }
    const disposeSkillState = scope.webServer.register({
      kind: 'exact',
      path: SKILL_STATE_PATH,
      handler: async (request, response) => {
        if (request.method === 'GET') {
          if (!isTrustedRead(request)) {
            sendError(response, 403, 'forbidden')
            return
          }
          try {
            sendJson(response, 200, { ok: true, ...skillStateSnapshot() })
          } catch (error) {
            sendError(response, 500, error && error.message ? error.message : error, {
              code: 'db-failed',
            })
          }
          return
        }
        if (request.method !== 'POST') {
          sendError(response, 405, 'method not allowed')
          return
        }
        if (!isTrustedWrite(request)) {
          sendError(response, 403, 'forbidden')
          return
        }
        let body
        try {
          body = await readJsonBody(request, 64 * 1024)
        } catch (error) {
          sendError(response, 400, error && error.message ? error.message : error)
          return
        }
        try {
          const state = typeof body.state === 'string' ? body.state : ''
          if (!SKILL_STATES.includes(state)) {
            sendError(response, 400, '技能状态必须是「启用 / 仅手动 / 禁用」之一', { code: 'invalid-skill' })
            return
          }
          if (body.all === true) {
            // One click for every registered skill: one transaction, one
            // provider invalidation, instead of a write per skill. Removed
            // built-in cards stay removed — a bulk switch must not resurrect one.
            const hidden = new Set(promptStore.hiddenSnapshot().hiddenSkills)
            promptStore.saveSkillStates(
              safeCatalog().map((skill) => skill.name).filter((name) => !hidden.has(name)),
              state,
            )
          } else {
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (!isRegisteredSkill(name)) {
              sendError(response, 404, '技能不存在', { code: 'unknown-skill' })
              return
            }
            promptStore.saveSkillState(name, state)
          }
          if (providerControl !== null && typeof providerControl.invalidate === 'function') {
            providerControl.invalidate()
          }
          sendJson(response, 200, { ok: true, ...skillStateSnapshot() })
        } catch (error) {
          if (error && error.code === 'invalid-skill') {
            sendError(response, 400, error.message, { code: 'invalid-skill' })
            return
          }
          sendError(response, 500, error && error.message ? error.message : error, {
            code: 'db-failed',
          })
        }
      },
    })
    return () => {
      if (typeof disposeImport === 'function') disposeImport()
      if (typeof disposeDelete === 'function') disposeDelete()
      if (typeof disposePrompts === 'function') disposePrompts()
      if (typeof disposeSkillCards === 'function') disposeSkillCards()
      if (typeof disposeGroups === 'function') disposeGroups()
      if (typeof disposeSkillState === 'function') disposeSkillState()
    }
  })
}
