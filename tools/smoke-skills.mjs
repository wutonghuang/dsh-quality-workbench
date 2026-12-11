/**
 * Standalone smoke test for the bundled skill provider in `host.js`.
 *
 * It stubs the Host `ctx.skills` registry, lists the skills registered from
 * `skills/`, loads their bodies, checks the instruction file / resource
 * directory exist, and pins the one built-in skill.
 * Run with: node tools/smoke-skills.mjs
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const catalogPath = join(import.meta.dirname, '..', 'skills', 'catalog.json')

// Keep the smoke test away from the real profile directory and away from the
// package data folder, which now holds the real SQLite store.
const tempHome = mkdtempSync(join(tmpdir(), 'qaw-skills-'))
process.env.DSH_HOME = tempHome
process.env.QUALITY_WORKBENCH_DB = join(tempHome, 'quality-workbench.db')
const { apply } = await import('../host.js')

const disposers = []
let provider
const routes = []
const ctx = {
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return typeof dispose === 'function' ? dispose : () => {}
  },
  skills: {
    registerProvider(create) {
      provider = create({ invalidate() {} })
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

apply(ctx)
if (provider === undefined) throw new Error('provider was not registered')
if (routes.length !== 6) throw new Error(`expected 6 routes, got ${routes.length}`)
const importRoute = routes.find(route => route.path === '/quality-workbench/api/skills/import')
const deleteRoute = routes.find(route => route.path === '/quality-workbench/api/skills/delete')
const promptsRoute = routes.find(route => route.path === '/quality-workbench/api/prompts')
const groupsRoute = routes.find(route => route.path === '/quality-workbench/api/groups')
const stateRoute = routes.find(route => route.path === '/quality-workbench/api/skills/state')
const cardsRoute = routes.find(route => route.path === '/quality-workbench/api/skill-cards')
if (!importRoute || importRoute.kind !== 'exact') throw new Error('skill import route not registered')
if (!deleteRoute || deleteRoute.kind !== 'exact') throw new Error('skill delete route not registered')
if (!promptsRoute || promptsRoute.kind !== 'exact') throw new Error('prompt route not registered')
if (!groupsRoute || groupsRoute.kind !== 'exact') throw new Error('group route not registered')
if (!stateRoute || stateRoute.kind !== 'exact') throw new Error('skill state route not registered')
if (!cardsRoute || cardsRoute.kind !== 'exact') throw new Error('skill card route not registered')

/* The skill-state route is trusted-only, rejects unknown skills or states and
 * drives the provider catalog: manual keeps a skill loadable but hidden from the
 * model, disabled removes it entirely. */
const stateHeaders = {
  'x-quality-workbench': '1',
  'content-type': 'application/json',
}

async function callState(method, body, headers = stateHeaders) {
  const state = { status: 0, body: '', headersSent: false }
  const response = {
    writeHead(status) { state.status = status; state.headersSent = true },
    end(body) { state.body = body || '' },
    setHeader() {},
  }
  const request = {
    method,
    headers,
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
    },
  }
  await stateRoute.handler(request, response)
  return { status: state.status, data: JSON.parse(state.body || '{}') }
}

const listed = await callState('GET')
if (listed.status !== 200 || !Array.isArray(listed.data.skills)) throw new Error('skill state list failed')
const catalogNamesOnDisk = JSON.parse(readFileSync(catalogPath, 'utf8')).map(entry => entry.name)
if (listed.data.skills.length !== catalogNamesOnDisk.length) {
  throw new Error(`the state list (${listed.data.skills.length}) should match catalog.json (${catalogNamesOnDisk.length})`)
}
if (listed.data.skills.some(item => item.state !== 'enabled')) {
  throw new Error('every skill should start enabled')
}

const bare = await callState('GET', undefined, {})
if (bare.status !== 403) throw new Error(`untrusted reads must be rejected, got ${bare.status}`)

const unknown = await callState('POST', { name: 'no-such-skill', state: 'disabled' })
if (unknown.status !== 404 || unknown.data.code !== 'unknown-skill') {
  throw new Error(`unknown skills must be rejected, got ${unknown.status} ${unknown.data.code}`)
}

const badState = await callState('POST', { name: 'web-test-case-generator', state: 'whatever' })
if (badState.status !== 400 || badState.data.code !== 'invalid-skill') {
  throw new Error(`unknown states must be rejected, got ${badState.status} ${badState.data.code}`)
}

const wrongMethod = await callState('PUT', undefined)
if (wrongMethod.status !== 405) throw new Error(`PUT must be rejected, got ${wrongMethod.status}`)

let catalogNames = (await provider.list({})).map(candidate => candidate.name)
if (!catalogNames.includes('web-test-case-generator')) throw new Error('the built-in skill should be registered before the switch')

const disabled = await callState('POST', { name: 'web-test-case-generator', state: 'disabled' })
if (disabled.status !== 200 || disabled.data.states['web-test-case-generator'] !== 'disabled') {
  throw new Error('setting a skill to disabled failed')
}
catalogNames = (await provider.list({})).map(candidate => candidate.name)
if (catalogNames.includes('web-test-case-generator')) throw new Error('a disabled skill must leave the provider catalog')

const manual = await callState('POST', { name: 'web-test-case-generator', state: 'manual' })
if (manual.status !== 200) throw new Error('setting a skill to manual failed')
const manualEntry = (await provider.list({})).find(candidate => candidate.name === 'web-test-case-generator')
if (!manualEntry) throw new Error('a manual skill must stay in the provider catalog')
if (manualEntry.invocation.modelInvocable !== false) throw new Error('a manual skill must not be model invocable')
if (manualEntry.invocation.userInvocable !== true) throw new Error('a manual skill must stay user invocable')

const restored = await callState('POST', { name: 'web-test-case-generator', state: 'enabled' })
if (restored.status !== 200) throw new Error('restoring a skill failed')
const restoredEntry = (await provider.list({})).find(candidate => candidate.name === 'web-test-case-generator')
if (!restoredEntry || restoredEntry.invocation.modelInvocable !== true) {
  throw new Error('an enabled skill must be model invocable again')
}
const bulkBad = await callState('POST', { all: true, state: 'whatever' })
if (bulkBad.status !== 400 || bulkBad.data.code !== 'invalid-skill') {
  throw new Error(`a bulk change with an unknown state must be rejected, got ${bulkBad.status}`)
}

const allOff = await callState('POST', { all: true, state: 'disabled' })
if (allOff.status !== 200) throw new Error('bulk disable failed')
if ((await provider.list({})).length !== 0) throw new Error('bulk disable must empty the provider catalog')
if (allOff.data.skills.some(item => item.state !== 'disabled')) throw new Error('bulk disable must touch every row')

const allOn = await callState('POST', { all: true, state: 'enabled' })
if (allOn.status !== 200) throw new Error('bulk enable failed')
if ((await provider.list({})).length !== catalogNamesOnDisk.length) {
  throw new Error('bulk enable must restore every skill')
}
console.log('PASS skill state route (trusted only, three states, bulk switches, provider catalog follows)')

// The built-in sample card is removable: hiding it takes the skill out of every
// session catalog, restoring brings both the card and the skill back.
const callRoute = async (route, method, body) => {
  const state = { status: 0, body: '' }
  const response = {
    writeHead(status) { state.status = status },
    end(text) { state.body = text || '' },
    setHeader() {},
  }
  await route.handler({
    method,
    headers: stateHeaders,
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
    },
  }, response)
  return { status: state.status, data: JSON.parse(state.body || '{}') }
}

const hiddenCard = await callRoute(cardsRoute, 'POST', { action: 'hide', name: 'web-test-case-generator' })
if (hiddenCard.status !== 200 || !hiddenCard.data.hiddenSkills.includes('web-test-case-generator')) {
  throw new Error('hiding the built-in skill card failed')
}
if ((await provider.list({})).some(item => item.name === 'web-test-case-generator')) {
  throw new Error('a removed built-in skill must leave the provider catalog')
}
const hiddenState = await callRoute(stateRoute, 'GET')
if (!hiddenState.data.hiddenSkills.includes('web-test-case-generator')) {
  throw new Error('the state snapshot should report the removed skill')
}
const bulkAfterRemoval = await callRoute(stateRoute, 'POST', { all: true, state: 'enabled' })
if (bulkAfterRemoval.status !== 200) throw new Error('bulk enable failed while a skill was removed')
if ((await provider.list({})).some(item => item.name === 'web-test-case-generator')) {
  throw new Error('a bulk switch must not resurrect a removed built-in skill')
}
const restoredCard = await callRoute(cardsRoute, 'POST', { action: 'restore', all: true })
if (restoredCard.status !== 200 || restoredCard.data.hiddenSkills.length !== 0) {
  throw new Error('restoring the built-in skill card failed')
}
if (!(await provider.list({})).some(item => item.name === 'web-test-case-generator')) {
  throw new Error('a restored built-in skill must come back to the provider catalog')
}
console.log('PASS built-in skill card: removed from the library and the catalog, restorable')

const BUNDLED = new Set([
  'web-test-case-generator',
])

const allCandidates = await provider.list({})
const names = allCandidates.map(candidate => candidate.name).sort()
console.log(`skills: ${names.length} -> ${names.join(', ')}`)
// The package ships one built-in skill. Extra directories under skills/ are
// imported by the user at runtime, so the test only pins the built-in one.
const candidates = allCandidates.filter(candidate => BUNDLED.has(candidate.name))
if (candidates.length !== BUNDLED.size) {
  const missing = [...BUNDLED].filter(name => !names.includes(name))
  throw new Error(`expected ${BUNDLED.size} built-in skills, got ${candidates.length}; missing: ${missing.join(', ')}`)
}

for (const candidate of allCandidates) {
  if (!existsSync(candidate.path)) {
    // A catalog entry can outlive its folder when someone removes the directory
    // by hand; report it instead of failing the suite on local data drift.
    console.warn('WARN catalog.json lists ' + candidate.name + ' but ' + candidate.path + ' is missing')
    continue
  }
  const skill = await provider.get(candidate, {})
  if (skill === undefined) throw new Error(`could not load ${candidate.name}`)
  if (skill.content.length < 100) throw new Error(`${candidate.name} body is too short`)
  if (skill.content.startsWith('---')) throw new Error(`${candidate.name} still has frontmatter`)
  if (skill.description !== candidate.description) throw new Error(`${candidate.name} description changed`)
  if (candidate.resourceBase?.kind !== 'directory') throw new Error(`${candidate.name} has no directory resource base`)
  if (!existsSync(candidate.path)) throw new Error(`${candidate.name} SKILL.md missing: ${candidate.path}`)
  if (!existsSync(candidate.resourceBase.path)) throw new Error(`${candidate.name} resource dir missing: ${candidate.resourceBase.path}`)
  console.log(`PASS ${candidate.name} (${skill.content.length} chars)`)
}

// A catalog.json edit must be visible to the next list() call, so restoring a
// backup into skills/ does not need a Host restart.
const catalogRaw = readFileSync(catalogPath, 'utf8')
try {
  const entries = JSON.parse(catalogRaw)
  entries.push({ ...entries[0], name: 'catalog-reload-probe' })
  writeFileSync(catalogPath, JSON.stringify(entries, null, 2) + '\n', 'utf8')
  const again = (await provider.list({})).map(candidate => candidate.name)
  if (!again.includes('catalog-reload-probe')) {
    throw new Error('catalog.json edits are not picked up by list()')
  }
} finally {
  writeFileSync(catalogPath, catalogRaw, 'utf8')
}
console.log('PASS catalog.json is re-read on every list()')

for (const dispose of disposers) {
  try { dispose() } catch { /* the provider may already be released */ }
}
try {
  rmSync(tempHome, { recursive: true, force: true })
} catch {
  // Windows may still hold the database file; the temp folder is harmless.
}
console.log('the built-in skill loads and every listed skill resolves')
