import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { start } from '../server/presets-server.mjs'

const setup = async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'presets-srv-'))
  fs.mkdirSync(path.join(home, '.claude'))
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true } }))
  const page = path.join(home, 'index.html')
  fs.writeFileSync(page, '<html></html>')
  const calls = []
  const { server, url } = await start({ page, home, log: () => {}, exec: async (f, a) => (calls.push([f, ...a]), { code: 0, stdout: '{}', stderr: '' }) })
  const origin = new URL(url).origin
  const post = (route, body, headers = { Origin: origin, 'X-Plugin-Presets': '1' }) => fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  return { home, server, url, post, calls }
}

test('the page is served only on its secret path; a write needs the page origin and its header', async () => {
  const { server, url, post } = await setup()
  try {
    assert.equal((await fetch(url)).status, 200)
    assert.equal((await fetch(new URL(url).origin + '/x/')).status, 404)
    assert.equal((await post('api/save', { data: {} }, {})).status, 403)
    assert.equal((await post('api/save', { data: {} }, { Origin: 'http://evil.example', 'X-Plugin-Presets': '1' })).status, 403)
  } finally {
    server.close()
  }
})

test('the page can create, edit and delete a preset (one save of the whole file) and apply it', async () => {
  const { home, server, url, post, calls } = await setup()
  try {
    const item = { kind: 'plugin', id: 'a@m' }
    const saved = await (await post('api/save', { data: { always: [], presets: { web: { items: [item], note: 'sites' }, 'bad name': { items: [] } } } })).json()
    assert.deepEqual(Object.keys(saved.data.presets), ['web'])
    assert.equal(saved.problems.length, 1)
    const state = await (await fetch(url + 'api/state')).json()
    assert.equal(state.catalog.find(i => i.id === 'a@m').on, true)
    const preview = await (await post('api/preview', { names: ['web'] })).json()
    assert.deepEqual(preview.unknown, [])
    const applied = await (await post('api/apply', { names: ['web'] })).json()
    assert.equal(applied.ok, true)
    assert.ok(calls.length >= 1)
    await post('api/save', { data: { always: [], presets: {} } })
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'plugin-presets', 'presets.json'), 'utf8')).presets, {})
    assert.equal((await post('api/apply', { names: 'web' })).status, 400)
  } finally {
    server.close()
  }
})
