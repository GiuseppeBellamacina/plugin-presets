import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { apply, held, parseData, plan, preview, scan, union } from '../lib/core.mjs'

const p = id => ({ kind: 'plugin', id })
const home = () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-'))
  const c = path.join(h, '.claude')
  fs.mkdirSync(path.join(c, 'plugins'), { recursive: true })
  fs.mkdirSync(path.join(c, 'plugin-presets'))
  fs.mkdirSync(path.join(c, 'skills', 'vgpu'), { recursive: true })
  fs.writeFileSync(path.join(c, 'skills', 'vgpu', 'SKILL.md'), '# vgpu')
  fs.writeFileSync(path.join(c, 'settings.json'), JSON.stringify({ model: 'sonnet', enabledPlugins: { 'a@m': true, 'b@m': true, 'c@m': false, 'ponytail@ponytail': true } }))
  fs.writeFileSync(path.join(c, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'a@m': [], 'b@m': [], 'c@m': [] } }))
  fs.writeFileSync(path.join(h, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://x' } }, projects: { proj: {} } }))
  fs.writeFileSync(path.join(c, 'plugin-presets', 'presets.json'), JSON.stringify({ always: [p('ponytail@ponytail')], presets: { one: { items: [p('a@m')] }, two: { items: [p('c@m'), { kind: 'skill', id: 'vgpu' }] } } }))
  return h
}
const presetsFile = h => path.join(h, '.claude', 'plugin-presets', 'presets.json')

test('two presets switch on the union, never the intersection', () => {
  const { data } = parseData(fs.readFileSync(presetsFile(home()), 'utf8'))
  assert.deepEqual([...union(data, ['one', 'two']).on].sort(), ['plugin:a@m', 'plugin:c@m', 'plugin:ponytail@ponytail', 'skill:vgpu'])
  assert.deepEqual(union(data, ['nope']).unknown, ['nope'])
})

test('what is outside the union goes off; the always-on items and this plugin never', () => {
  const pl = plan([p('ponytail@ponytail'), p('a@m'), p('b@m'), p('plugin-presets@x'), { kind: 'mcp', id: 'docs' }, { kind: 'skill', id: 'vgpu' }], new Set(['plugin:a@m', 'plugin:ponytail@ponytail']))
  assert.deepEqual(pl.plugins, { 'ponytail@ponytail': true, 'a@m': true, 'b@m': false, 'plugin-presets@x': true })
  assert.deepEqual([pl.mcp.docs, pl.skills.vgpu], [false, false])
})

test('a malformed file is not thrown at the user, and bad names and items are dropped', () => {
  assert.equal(parseData('{oops').problems.length, 1)
  const { data, problems } = parseData(JSON.stringify({ presets: { 'bad name': { items: [] }, ok: { items: [{ kind: 'x', id: 'y' }, p('m@m'), p('m@m')] } }, active: ['ok', 'gone'] }))
  assert.deepEqual(Object.keys(data.presets), ['ok'])
  assert.equal(data.presets.ok.items.length, 1)
  assert.deepEqual(data.active, ['ok'])
  assert.equal(problems.length, 2)
})

test('scan lists plugins with their state, MCP names only, and skills that have a SKILL.md', () => {
  const s = scan(home())
  assert.equal(s.find(i => i.id === 'a@m').on, true)
  assert.equal(s.find(i => i.id === 'c@m').on, false)
  assert.deepEqual(s.filter(i => i.kind !== 'plugin').map(i => `${i.kind}:${i.id}`), ['mcp:docs', 'skill:vgpu'])
  assert.equal(JSON.stringify(s).includes('https://x'), false)
})

test('scan says what is on now: plugins by enabledPlugins, skills unless off, MCP unless every listed project disables it', () => {
  const h = home()
  let s = scan(h)
  assert.deepEqual([s.find(i => i.id === 'docs').on, s.find(i => i.id === 'vgpu').on], [true, true])
  fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { vgpu: 'off', other: 'user-invocable-only' } }))
  fs.writeFileSync(path.join(h, '.claude.json'), JSON.stringify({ mcpServers: { docs: {} }, projects: { a: { disabledMcpServers: ['docs'] }, b: {} } }))
  s = scan(h)
  assert.equal(s.find(i => i.id === 'vgpu').on, false)
  assert.equal(s.find(i => i.id === 'docs').on, true) // still on in project b
  fs.writeFileSync(path.join(h, '.claude.json'), JSON.stringify({ mcpServers: { docs: {} }, projects: { a: { disabledMcpServers: ['docs'] }, b: { disabledMcpServers: ['docs'] } } }))
  assert.equal(scan(h).find(i => i.id === 'docs').on, false)
})

test('apply: plugins by the claude CLI, skills and MCP by the script, the union saved, nothing run for an unknown name', async () => {
  const h = home()
  const calls = []
  const exec = async (file, args) => (calls.push([file, ...args]), { code: 0, stdout: file === 'claude' ? '' : '{"settings":"changed","claudeJson":"changed"}', stderr: '' })
  assert.equal((await apply(h, ['nope'], exec)).ok, false)
  assert.equal(calls.length, 0)
  const r = await apply(h, ['one', 'two'], exec)
  assert.equal(r.ok, true)
  assert.deepEqual(calls.filter(c => c[0] === 'claude').map(c => c.slice(2, 4).join(' ')), ['disable b@m', 'enable c@m'])
  const script = calls.find(c => c[0] !== 'claude')
  assert.equal(script[script.indexOf('--skills-on') + 1], 'vgpu')
  assert.equal(script[script.indexOf('--mcp-off') + 1], 'docs')
  assert.match(r.text, /^Applied one \+ two\nPlugins: - b  \+ c\nMCP: - docs\nRun \/reload-plugins/)
  assert.doesNotMatch(r.text, /changed/)
  const saved = JSON.parse(fs.readFileSync(presetsFile(h), 'utf8'))
  assert.equal(saved.applied, true)
  assert.deepEqual(saved.active, ['one', 'two'])
  assert.deepEqual(held(h), { mcp: ['docs'], skills: [] })
  assert.equal(preview(h, []).unknown.length, 0)
})

test('apply refuses an id a command line could misread', async () => {
  const h = home()
  fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'a&calc@m': true } }))
  const calls = []
  const r = await apply(h, [], async (f, a) => (calls.push([f, ...a]), { code: 0, stdout: '{}', stderr: '' }))
  assert.equal(calls.filter(c => c[0] === 'claude').length, 0)
  assert.match(r.text, /not a plugin id/)
})

test('bundled plugins are listed with their state and never switched off for being absent, only once a preset or always-on names them', () => {
  const h = home()
  fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'cc-plugin-you-should-know@builtin': false } }))
  const s = scan(h)
  const on = id => s.find(i => i.id === id).on
  assert.deepEqual([on('cc-plugin-privacy@builtin'), on('cc-plugin-you-should-know@builtin')], [true, false])
  const { data } = parseData(fs.readFileSync(presetsFile(h), 'utf8'))
  assert.equal('cc-plugin-privacy@builtin' in preview(h, ['one']).plan.plugins, false)
  data.presets.one.items.push(p('cc-plugin-privacy@builtin'))
  fs.writeFileSync(presetsFile(h), JSON.stringify(data))
  assert.equal(preview(h, ['two']).plan.plugins['cc-plugin-privacy@builtin'], false) // named by a preset, and not in the union asked for: off
  assert.equal(preview(h, ['one']).plan.plugins['cc-plugin-privacy@builtin'], true)
})

test('a preset keeps a valid tag colour, in lower case, and drops anything else', () => {
  const { data } = parseData(JSON.stringify({ presets: { a: { items: [], color: '#D97757' }, b: { items: [], color: 'red; background:url(x)' }, c: { items: [], color: '#abc' } } }))
  assert.deepEqual([data.presets.a.color, data.presets.b.color, data.presets.c.color], ['#d97757', undefined, undefined])
})
