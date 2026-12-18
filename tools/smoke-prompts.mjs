/**
 * Standalone smoke test for the SQLite prompt store.
 *
 * It gives the Host module a temporary database via QUALITY_WORKBENCH_DB,
 * exercises the GET/POST route, and removes the database afterwards.
 * Run with: node tools/smoke-prompts.mjs
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const tempDir = await mkdtemp(join(tmpdir(), 'qaw-prompts-'))
process.env.QUALITY_WORKBENCH_DB = join(tempDir, 'quality-workbench.db')
process.env.DSH_HOME = tempDir

const { apply } = await import('../host.js')

const routes = []
let closeDatabase = null
const ctx = {
  effect(fn) {
    closeDatabase = fn()
    return typeof closeDatabase === 'function' ? closeDatabase : () => {}
  },
  skills: {
    registerProvider() {
      return () => {}
    },
  },
  inject(_deps, callback) {
    return callback({
      webServer: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
    })
  },
}

function request(method, body) {
  return {
    method,
    headers: {
      'content-type': 'application/json',
      'x-quality-workbench': '1',
    },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body))
    },
  }
}

function response() {
  return {
    status: 0,
    payload: null,
    headersSent: false,
    writeHead(status) {
      this.status = status
      this.headersSent = true
    },
    end(text) {
      this.payload = text ? JSON.parse(text) : null
    },
  }
}

async function call(handler, method, body) {
  const res = response()
  await handler(request(method, body), res)
  return res
}

try {
  apply(ctx)
  const route = routes.find(item => item.path === '/quality-workbench/api/prompts')
  if (!route) throw new Error('prompt route was not registered')

  let res = await call(route.handler, 'GET')
  if (res.status !== 200 || !res.payload || res.payload.ok !== true) {
    throw new Error('prompt list failed: ' + res.status)
  }

  res = await call(route.handler, 'POST', {
    action: 'save',
    kind: 'custom',
    id: 'prompt-smoke',
    card: {
      title: 'SQLite 冒烟提示词',
      desc: '临时数据',
      prompt: '这是一个临时提示词。',
      skillId: 'api-test-helper',
      group: 'other',
    },
  })
  if (res.status !== 200 || !res.payload || res.payload.card.id !== 'prompt-smoke') {
    throw new Error('custom prompt save failed')
  }

  res = await call(route.handler, 'GET')
  if (!res.payload.custom.some(card => card.id === 'prompt-smoke' && card.group === 'other')) {
    throw new Error('saved custom prompt did not round-trip')
  }

  res = await call(route.handler, 'POST', {
    action: 'save',
    kind: 'override',
    templateId: 'smoke-template',
    card: {
      title: '覆盖',
      desc: '覆盖说明',
      prompt: '覆盖内容',
      skillId: '',
      group: 'other',
    },
  })
  if (res.status !== 200 || !res.payload.override || res.payload.override.title !== '覆盖') {
    throw new Error('template override save failed')
  }

  res = await call(route.handler, 'GET')
  if (!res.payload.overrides['smoke-template'] || res.payload.overrides['smoke-template'].group !== 'other') {
    throw new Error('saved override did not round-trip')
  }

  // A long prompt must survive the round-trip: the store used to cut at 20000.
  const longPrompt = '长'.repeat(40000)
  const longSave = await call(route.handler, 'POST', {
    action: 'save',
    kind: 'custom',
    id: 'prompt-long',
    card: { title: '长提示词', desc: '', prompt: longPrompt, skillId: '', group: 'other' },
  })
  if (longSave.status !== 200) throw new Error('a 40000 character prompt was rejected')
  const longRead = await call(route.handler, 'GET')
  const longCard = (longRead.payload.custom || []).find(card => card.id === 'prompt-long')
  if (!longCard || longCard.prompt.length !== 40000) {
    throw new Error('a 40000 character prompt did not round-trip')
  }
  const hugeSave = await call(route.handler, 'POST', {
    action: 'save',
    kind: 'custom',
    id: 'prompt-huge',
    card: { title: '超长提示词', desc: '', prompt: 'x'.repeat(60000), skillId: '', group: 'other' },
  })
  if (hugeSave.status !== 200 || hugeSave.payload.card.prompt.length !== 50000) {
    throw new Error('an over-long prompt should be capped at 50000 characters')
  }
  await call(route.handler, 'POST', { action: 'delete', kind: 'custom', id: 'prompt-long' })
  await call(route.handler, 'POST', { action: 'delete', kind: 'custom', id: 'prompt-huge' })

  res = await call(route.handler, 'POST', {
    action: 'delete',
    kind: 'custom',
    id: 'prompt-smoke',
  })
  if (res.status !== 200 || res.payload.deleted !== true) throw new Error('custom prompt delete failed')

  res = await call(route.handler, 'GET')
  if (res.payload.custom.some(card => card.id === 'prompt-smoke')) {
    throw new Error('deleted custom prompt still present')
  }

  res = await call(route.handler, 'POST', {
    action: 'save',
    kind: 'custom',
    id: 'prompt-invalid',
    card: { title: '', desc: '', prompt: 'x', skillId: '', group: 'other' },
  })
  if (res.status !== 400 || !res.payload || res.payload.code !== 'invalid-prompt') {
    throw new Error('invalid prompt was not rejected')
  }

  const groupRoute = routes.find(item => item.path === '/quality-workbench/api/groups')
  if (!groupRoute) throw new Error('group route was not registered')

  let groups = await call(groupRoute.handler, 'GET')
  if (groups.status !== 200 || !Array.isArray(groups.payload.groups)) throw new Error('group list failed')
  if (groups.payload.groups.length !== 2) {
    throw new Error('expected the two 其他 defaults, got ' + groups.payload.groups.length)
  }
  const defaultKinds = groups.payload.groups.map(group => group.kind + ':' + group.name).sort()
  if (JSON.stringify(defaultKinds) !== JSON.stringify(['prompt:其他', 'skill:其他'])) {
    throw new Error('default groups are wrong: ' + defaultKinds.join(', '))
  }
  if (groups.payload.groups.some(group => typeof group.descr !== 'string')) {
    throw new Error('every group should carry a descr string')
  }
  if (groups.payload.groups.some(group => group.descr !== '')) {
    throw new Error('a fresh database should start without descriptions')
  }

  const created = await call(groupRoute.handler, 'POST', {
    action: 'add', name: '冒烟分组', kind: 'prompt', descr: '冒烟说明',
  })
  if (created.status !== 200 || !created.payload.group
    || created.payload.group.name !== '冒烟分组' || created.payload.group.kind !== 'prompt') {
    throw new Error('group add failed')
  }
  const groupId = created.payload.group.id
  if (created.payload.group.descr !== '冒烟说明') throw new Error('group description was not stored')
  if (!created.payload.groups.some(group => group.id === groupId && group.descr === '冒烟说明')) {
    throw new Error('group description did not round-trip through the list')
  }
  if (created.payload.groups.length !== 3) throw new Error('group add did not grow the list')

  const duplicate = await call(groupRoute.handler, 'POST', { action: 'add', name: '冒烟分组', kind: 'prompt' })
  if (duplicate.status !== 409 || duplicate.payload.code !== 'duplicate-group') {
    throw new Error('duplicate group name was not rejected inside one kind')
  }

  const sameNameOtherKind = await call(groupRoute.handler, 'POST', { action: 'add', name: '冒烟分组', kind: 'skill' })
  if (sameNameOtherKind.status !== 200 || sameNameOtherKind.payload.group.kind !== 'skill') {
    throw new Error('the same name should be allowed in the other kind')
  }
  const skillGroupId = sameNameOtherKind.payload.group.id
  if (sameNameOtherKind.payload.groups.length !== 4) throw new Error('the second kind did not add a row')

  const invalidKind = await call(groupRoute.handler, 'POST', { action: 'add', name: '非法分组', kind: 'other' })
  if (invalidKind.status !== 400 || invalidKind.payload.code !== 'invalid-group') {
    throw new Error('an unknown kind was not rejected')
  }

  const renamed = await call(groupRoute.handler, 'POST', {
    action: 'rename', id: groupId, name: '冒烟分组二', descr: '改过的说明',
  })
  if (renamed.status !== 200
    || !renamed.payload.groups.some(group => group.id === groupId && group.name === '冒烟分组二')) {
    throw new Error('group rename failed')
  }
  if (renamed.payload.group.descr !== '改过的说明') throw new Error('rename did not update the description')

  const keptDescr = await call(groupRoute.handler, 'POST', {
    action: 'rename', id: groupId, name: '冒烟分组三',
  })
  if (keptDescr.payload.group.descr !== '改过的说明') {
    throw new Error('a rename without descr must keep the stored description')
  }

  const clearedDescr = await call(groupRoute.handler, 'POST', {
    action: 'rename', id: groupId, name: '冒烟分组三', descr: '',
  })
  if (clearedDescr.payload.group.descr !== '') throw new Error('an empty description must clear it')

  const longDescr = await call(groupRoute.handler, 'POST', {
    action: 'add', name: '超长说明', kind: 'prompt', descr: 'x'.repeat(240),
  })
  if (longDescr.status !== 400 || longDescr.payload.code !== 'invalid-group') {
    throw new Error('an over-long group description was not rejected')
  }
  if (!renamed.payload.groups.some(group => group.id === skillGroupId && group.name === '冒烟分组')) {
    throw new Error('renaming one kind should not touch the other kind')
  }

  // A prompt bound to the group must fall back to 其他(prompt) when that group goes away.
  await call(route.handler, 'POST', {
    action: 'save',
    kind: 'custom',
    id: 'prompt-grouped',
    card: { title: '分组提示词', desc: '', prompt: 'x', skillId: '', group: groupId },
  })

  const deletedGroup = await call(groupRoute.handler, 'POST', { action: 'delete', id: groupId })
  if (deletedGroup.status !== 200 || !deletedGroup.payload.deleted) throw new Error('group delete failed')
  if (deletedGroup.payload.moved.kind !== 'prompt') throw new Error('delete should report the group kind')
  if (deletedGroup.payload.moved.cards !== 1) throw new Error('group delete did not move the bound card')
  const movedCard = (deletedGroup.payload.custom || []).find(card => card.id === 'prompt-grouped')
  if (!movedCard || movedCard.group !== 'other') throw new Error('bound card did not fall back to 其他(prompt)')

  const deletedSkillGroup = await call(groupRoute.handler, 'POST', { action: 'delete', id: skillGroupId })
  if (deletedSkillGroup.status !== 200 || deletedSkillGroup.payload.moved.kind !== 'skill') {
    throw new Error('deleting a skill group failed')
  }
  if (deletedSkillGroup.payload.moved.cards !== 0) throw new Error('a skill group must not move prompt rows')

  for (const protectedId of ['other', 'skill-other']) {
    const protectedDelete = await call(groupRoute.handler, 'POST', { action: 'delete', id: protectedId })
    if (protectedDelete.status !== 400 || protectedDelete.payload.code !== 'protected-group') {
      throw new Error('the default group was not protected: ' + protectedId)
    }
  }

  const emptyName = await call(groupRoute.handler, 'POST', { action: 'add', name: '   ', kind: 'skill' })
  if (emptyName.status !== 400 || emptyName.payload.code !== 'invalid-group') {
    throw new Error('an empty group name was not rejected')
  }

  // ---- skill cards share the same database ----
  const cardRoute = routes.find(item => item.path === '/quality-workbench/api/skill-cards')
  if (!cardRoute) throw new Error('skill card route was not registered')

  const emptyCards = await call(cardRoute.handler, 'GET')
  if (emptyCards.status !== 200 || !Array.isArray(emptyCards.payload.cards)
    || emptyCards.payload.cards.length !== 0) {
    throw new Error('a fresh database should start without skill cards')
  }

  const savedCard = await call(cardRoute.handler, 'POST', {
    action: 'save',
    id: 'installed-smoke',
    card: {
      name: 'smoke-skill',
      title: '冒烟卡片',
      category: '准备',
      summary: '临时数据',
      prompt: '请使用 smoke-skill 技能。',
      installed: true,
      skillDir: 'D:/skills/smoke-skill',
    },
  })
  if (savedCard.status !== 200 || !savedCard.payload.card || savedCard.payload.card.installed !== true) {
    throw new Error('skill card save failed')
  }
  const roundTrip = (await call(cardRoute.handler, 'GET')).payload.cards
    .find(card => card.id === 'installed-smoke')
  if (!roundTrip || roundTrip.name !== 'smoke-skill' || roundTrip.skillDir !== 'D:/skills/smoke-skill') {
    throw new Error('the saved skill card did not round-trip')
  }
  if (roundTrip.icon !== undefined || roundTrip.tone !== undefined) {
    throw new Error('the database should only store the card fields, not the visuals')
  }

  const badName = await call(cardRoute.handler, 'POST', {
    action: 'save', id: 'bad-name', card: { name: '../escape', title: 'x', prompt: 'y' },
  })
  if (badName.status !== 400 || badName.payload.code !== 'invalid-skill') {
    throw new Error('an unsafe skill name was not rejected')
  }

  const emptyTitle = await call(cardRoute.handler, 'POST', {
    action: 'save', id: 'empty-title', card: { name: 'ok-name', title: '   ', prompt: 'y' },
  })
  if (emptyTitle.status !== 400 || emptyTitle.payload.code !== 'invalid-skill') {
    throw new Error('an empty card title was not rejected')
  }

  const importedCards = await call(cardRoute.handler, 'POST', {
    action: 'import',
    cards: [
      { id: 'custom-legacy', name: 'legacy-skill', title: '旧卡片', category: '用例', prompt: '旧提示词' },
      { id: 'custom-broken', name: 'bad name', title: '坏卡片', prompt: 'x' },
    ],
  })
  if (importedCards.status !== 200 || importedCards.payload.imported.cards !== 1) {
    throw new Error('the import should keep valid cards and skip invalid ones')
  }

  const assignedCards = await call(cardRoute.handler, 'POST', {
    action: 'assign', from: '准备', to: 'skill-other',
  })
  const assignedCard = (assignedCards.payload.cards || []).find(card => card.id === 'installed-smoke')
  if (assignedCards.status !== 200 || !assignedCard || assignedCard.category !== 'skill-other') {
    throw new Error('assign did not move the card to the target group')
  }

  const removedCards = await call(cardRoute.handler, 'POST', {
    action: 'delete', ids: ['custom-legacy'],
  })
  if (removedCards.status !== 200 || removedCards.payload.removed !== 1) {
    throw new Error('skill card delete failed')
  }

  const smokeGroup = await call(groupRoute.handler, 'POST', {
    action: 'add', name: '冒烟分组', kind: 'skill',
  })
  const smokeGroupId = smokeGroup.payload.group.id
  await call(cardRoute.handler, 'POST', {
    action: 'save',
    id: 'custom-grouped',
    card: { name: 'grouped-skill', title: '分组卡片', category: smokeGroupId, prompt: 'p' },
  })
  const deletedSmokeGroup = await call(groupRoute.handler, 'POST', { action: 'delete', id: smokeGroupId })
  if (deletedSmokeGroup.status !== 200 || deletedSmokeGroup.payload.moved.skillCards !== 1) {
    throw new Error('deleting a skill group did not move its cards')
  }
  if (!deletedSmokeGroup.payload.cards.every(card => card.category === 'skill-other')) {
    throw new Error('a moved skill card did not land in the fallback group')
  }

  const foreignWrite = response()
  await cardRoute.handler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ action: 'delete', ids: ['installed-smoke'] }))
    },
  }, foreignWrite)
  if (foreignWrite.status !== 403) throw new Error('an untrusted card write must be rejected')

  // The built-in example template can be removed and put back; the code keeps it.
  const hiddenTemplate = await call(route.handler, 'POST', {
    action: 'hide', kind: 'template', id: 'test-summary-report',
  })
  if (hiddenTemplate.status !== 200 || !hiddenTemplate.payload.hiddenTemplates.includes('test-summary-report')) {
    throw new Error('hiding the built-in template failed')
  }
  const listedHidden = await call(route.handler, 'GET')
  if (!listedHidden.payload.hiddenTemplates.includes('test-summary-report')) {
    throw new Error('the hidden template did not persist')
  }
  const badHidden = await call(route.handler, 'POST', { action: 'hide', kind: 'template', id: 'Bad Id' })
  if (badHidden.status !== 400 || badHidden.payload.code !== 'invalid-prompt') {
    throw new Error('an unsafe template id must be rejected, got ' + badHidden.status)
  }
  const restoredTemplate = await call(route.handler, 'POST', {
    action: 'restore', kind: 'template', id: 'test-summary-report',
  })
  if (restoredTemplate.status !== 200 || restoredTemplate.payload.hiddenTemplates.length !== 0) {
    throw new Error('restoring the built-in template failed')
  }

  // Importing prompts adopts the prompt groups named by the backup.
  const importedPreset = await call(route.handler, 'POST', {
    action: 'import',
    custom: [
      { id: 'import-new-group', title: '导入到新分组', prompt: 'p', group: 'group-import-1' },
      { id: 'import-by-name', title: '导入到同名分组', prompt: 'p', group: 'legacy-other' },
      { id: 'import-skill-group', title: '导入到技能分组', prompt: 'p', group: 'group-skill-1' },
      { id: 'import-unknown', title: '导入到未知分组', prompt: 'p', group: 'group-missing' },
    ],
    overrides: {
      'test-summary-report': { title: '导入覆盖', prompt: 'p', group: 'group-import-1' },
    },
    groups: [
      { id: 'group-import-1', kind: 'prompt', name: '导入分组', descr: '从备份恢复的分组说明' },
      { id: 'legacy-other', kind: 'prompt', name: '其他' },
      { id: 'group-skill-1', kind: 'skill', name: '导入技能分组' },
    ],
  })
  if (importedPreset.status !== 200) throw new Error('prompt import with groups failed: ' + importedPreset.status)
  if (!importedPreset.payload.imported || importedPreset.payload.imported.groups !== 1) {
    throw new Error('import should create exactly one missing prompt group, got ' + JSON.stringify(importedPreset.payload.imported))
  }
  const presetGroups = importedPreset.payload.groups || []
  const createdGroup = presetGroups.find(group => group.id === 'group-import-1')
  if (!createdGroup || createdGroup.kind !== 'prompt' || createdGroup.name !== '导入分组'
    || createdGroup.descr !== '从备份恢复的分组说明') {
    throw new Error('the missing prompt group was not created from the backup: ' + JSON.stringify(presetGroups))
  }
  if (presetGroups.filter(group => group.kind === 'prompt' && group.name === '其他').length !== 1) {
    throw new Error('an existing group with the same name should be reused, not duplicated')
  }
  if (presetGroups.some(group => group.name === '导入技能分组')) {
    throw new Error('a prompt import must not create skill groups')
  }
  const importedById = {}
  for (const card of importedPreset.payload.custom || []) importedById[card.id] = card
  if (importedById['import-new-group'].group !== 'group-import-1') {
    throw new Error('the card in the new group lost its group')
  }
  if (importedById['import-by-name'].group !== 'other') {
    throw new Error('a card in a same-name group should map to the existing group, got ' + importedById['import-by-name'].group)
  }
  if (importedById['import-skill-group'].group !== 'other') {
    throw new Error('a skill-group reference must fall back to other')
  }
  if (importedById['import-unknown'].group !== 'other') {
    throw new Error('an unknown group must fall back to other')
  }
  if (!importedPreset.payload.overrides || importedPreset.payload.overrides['test-summary-report'].group !== 'group-import-1') {
    throw new Error('an imported template override should keep the adopted group')
  }

  const hostSource = readFileSync(new URL('../host.js', import.meta.url), 'utf8')
  if (!hostSource.includes("join(packageDir, 'data')")) {
    throw new Error('the store should live in the package data folder')
  }
  if (hostSource.includes('adoptLegacyDatabase') || hostSource.includes('LEGACY_GROUP_DESCS')) {
    throw new Error('the starter pack must not restore or migrate an older database')
  }
  if (!hostSource.includes('CREATE TABLE IF NOT EXISTS hidden_builtins')) {
    throw new Error('removed built-in content needs its own tombstone table')
  }
  if (!hostSource.includes('CREATE TABLE IF NOT EXISTS skill_cards')) {
    throw new Error('skill cards need their own table next to the prompt tables')
  }
  if (!hostSource.includes("join(dshHome, 'storages', 'quality-workbench')")) {
    throw new Error('a read-only install location still needs the DSH storage fallback')
  }

  console.log('PASS prompt SQLite route + two-kind group taxonomy: save, list, override, delete, defaults, add, duplicate, rename, fallback, protected defaults')
  console.log('PASS group descriptions: stored, editable, cleared, length-capped')
  console.log('PASS length limits: a 40000 character prompt round-trips, 60000 is capped at 50000')
  console.log('PASS data directory: package data folder with a read-only fallback, no legacy adoption')
  console.log('PASS skill cards: stored in skill_cards, validated, imported once, moved on group delete, deleted in bulk, untrusted writes rejected')
  console.log('PASS built-in template: removable, validated, restorable, tombstone persisted')
  console.log('PASS prompt import: missing prompt groups are created, same-name groups reused, skill groups ignored, card/override groups remapped')
} finally {
  if (typeof closeDatabase === 'function') closeDatabase()
  await rm(tempDir, { recursive: true, force: true }).catch(() => {})
}
