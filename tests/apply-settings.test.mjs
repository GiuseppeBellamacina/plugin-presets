import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { mcpEdit, run, skillsEdit } from '../lib/apply-settings.mjs'

test('skills: off is written, only our own off is removed, other keys and values stay', () => {
  const s = { model: 'x', skillOverrides: { a: 'user-invocable-only', b: 'off', c: 'user-invocable-only' } }
  const n = skillsEdit(s, ['d'], ['b', 'c'])
  assert.deepEqual(n.skillOverrides, { a: 'user-invocable-only', c: 'user-invocable-only', d: 'off' })
  assert.equal(n.model, 'x')
  assert.equal('skillOverrides' in skillsEdit({ skillOverrides: { b: 'off' } }, [], ['b']), false)
})

test('mcp: disabled in every listed project, re-enabled, no project added, no duplicate', () => {
  const c = { other: 1, projects: { p1: { disabledMcpServers: ['keep'] }, p2: {} } }
  const n = mcpEdit(c, ['docs'], [])
  assert.deepEqual(n.projects.p1.disabledMcpServers, ['keep', 'docs'])
  assert.deepEqual(n.projects.p2.disabledMcpServers, ['docs'])
  assert.deepEqual(Object.keys(n.projects), ['p1', 'p2'])
  assert.deepEqual(mcpEdit(n, ['docs'], []).projects.p1.disabledMcpServers, ['keep', 'docs'])
  assert.deepEqual(mcpEdit(n, [], ['docs']).projects.p1.disabledMcpServers, ['keep'])
})

test('run: edits both files in a home folder, keeps a backup, and reports unchanged the second time', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-'))
  fs.mkdirSync(path.join(home, '.claude'))
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'x' }))
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ projects: { p: {} } }))
  const args = ['--home', home, '--skills-off', 'vgpu', '--mcp-off', 'docs']
  assert.deepEqual(run(args), { settings: 'changed', claudeJson: 'changed' })
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).skillOverrides.vgpu, 'off')
  assert.ok(fs.existsSync(path.join(home, '.claude', 'settings.json.presets.bak')))
  assert.deepEqual(run(args), { settings: 'unchanged', claudeJson: 'unchanged' })
})
