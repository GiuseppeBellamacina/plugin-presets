// The whole logic of plugin-presets, in plain Node: the command line (lib/cli.mjs), the page's server and the hooks all use it.
// A preset is a set of items; an apply switches on the union of the presets named plus the always-on items, and off the rest of what is known.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const KINDS = ['plugin', 'mcp', 'skill']
/** Never turned off: switching this plugin off would take away the tool that switches things back. */
export const SELF = /^plugin-presets@/
export const NAME = /^[A-Za-z0-9._-]{1,48}$/
/** A tag colour: six hex digits, nothing a stylesheet could read as more. */
export const COLOR = /^#[0-9a-fA-F]{6}$/
/** Plugins bundled with Claude Code. Nothing lists them (not installed_plugins.json, not `claude plugin list`), so they are named here; `claude plugin enable|disable` takes them. */
export const BUILTIN = ['agents-md', 'plugin-authoring', 'privacy', 'sec-default', 'telemetry', 'you-should-know'].map(n => `cc-plugin-${n}@builtin`)

export const DEFAULT_DATA = {
  applied: false,
  always: [
    { kind: 'plugin', id: 'ponytail@ponytail' },
    { kind: 'plugin', id: 'plugin-presets@cosmic-plugins' },
  ],
  active: [],
  presets: {},
}

export const key = i => `${i.kind}:${i.id}`
const isItem = x => !!x && typeof x === 'object' && KINDS.includes(x.kind) && typeof x.id === 'string' && x.id.length > 0 && x.id.length < 200

export function homeOf(env = process.env) {
  return env.USERPROFILE || env.HOME || os.homedir()
}

export function pathsOf(home) {
  const claude = path.join(home, '.claude')
  return {
    settings: path.join(claude, 'settings.json'),
    claudeJson: path.join(home, '.claude.json'),
    installed: path.join(claude, 'plugins', 'installed_plugins.json'),
    skills: path.join(claude, 'skills'),
    dir: path.join(claude, 'plugin-presets'),
    file: path.join(claude, 'plugin-presets', 'presets.json'),
  }
}

const readJson = file => {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

// ---- the file of presets --------------------------------------------------------------------

/** Reads presets.json: anything malformed is dropped and told, never thrown. */
export function parseData(text) {
  const problems = []
  let raw
  try {
    raw = text ? JSON.parse(text) : {}
  } catch {
    return { data: structuredClone(DEFAULT_DATA), problems: ['presets.json is not valid JSON: using defaults (the file is left as it is until you save)'] }
  }
  const r = raw && typeof raw === 'object' ? raw : {}
  const items = (list, where) => (Array.isArray(list) ? list : []).filter(x => (isItem(x) ? true : (problems.push(`${where}: skipped an invalid item`), false)))
  const presets = {}
  for (const [name, p] of Object.entries(r.presets && typeof r.presets === 'object' ? r.presets : {})) {
    if (!NAME.test(name)) {
      problems.push(`preset "${name}": the name is not allowed (letters, digits, dot, dash, underscore), skipped`)
      continue
    }
    const note = typeof p?.note === 'string' ? p.note.slice(0, 200) : ''
    const color = typeof p?.color === 'string' && COLOR.test(p.color) ? p.color.toLowerCase() : ''
    presets[name] = { items: dedupe(items(p?.items, `preset ${name}`)), ...(note ? { note } : {}), ...(color ? { color } : {}) }
  }
  return {
    data: {
      applied: r.applied === true,
      always: Array.isArray(r.always) ? dedupe(items(r.always, 'always')) : structuredClone(DEFAULT_DATA.always),
      active: (Array.isArray(r.active) ? r.active : []).filter(n => typeof n === 'string' && n in presets),
      presets,
    },
    problems,
  }
}

const dedupe = list => [...new Map(list.map(i => [key(i), { kind: i.kind, id: i.id }])).values()]

export function load(home) {
  const p = pathsOf(home)
  return parseData(fs.existsSync(p.file) ? fs.readFileSync(p.file, 'utf8') : '')
}

/** Written whole, through a temporary file, so a crash never leaves half a file. */
export function save(home, data) {
  const p = pathsOf(home)
  fs.mkdirSync(p.dir, { recursive: true })
  fs.writeFileSync(`${p.file}.tmp`, JSON.stringify(data, null, 2))
  fs.renameSync(`${p.file}.tmp`, p.file)
}

// ---- what is known ----------------------------------------------------------------------------

/**
 * Installed plugins, user-scope MCP servers (names only, never their env or headers) and user skills, each with whether it is on now:
 * a plugin by `enabledPlugins`, a skill unless `skillOverrides` says "off", an MCP server unless every project already listed
 * in ~/.claude.json disables it (the same places the apply writes, so what it switched off reads as off).
 */
export function scan(home) {
  const p = pathsOf(home)
  const settings = readJson(p.settings)
  const enabled = settings.enabledPlugins ?? {}
  const overrides = settings.skillOverrides ?? {}
  const claudeJson = readJson(p.claudeJson)
  const projects = Object.values(claudeJson.projects ?? {})
  const mcpOn = id => projects.length === 0 || projects.some(pr => !(Array.isArray(pr?.disabledMcpServers) && pr.disabledMcpServers.includes(id)))
  const installed = readJson(p.installed).plugins ?? {}
  const seen = new Set()
  const out = []
  const add = (kind, id, extra = {}) => {
    const i = { kind, id, ...extra }
    if (id && !seen.has(key(i))) (seen.add(key(i)), out.push(i))
  }
  for (const id of [...Object.keys(installed), ...Object.keys(enabled)]) add('plugin', id, { on: enabled[id] === true })
  // Bundled plugins are on unless `enabledPlugins` says false (it holds a key only once someone toggled it).
  for (const id of BUILTIN) add('plugin', id, { on: enabled[id] !== false, builtin: true })
  // This plugin may run from a folder (a dev copy, --plugin-dir) and so be in neither list: it is always known, and always on.
  if (![...seen].some(k => k.startsWith('plugin:plugin-presets@'))) add('plugin', DEFAULT_DATA.always[1].id, { on: true })
  for (const id of Object.keys(claudeJson.mcpServers ?? {})) add('mcp', id, { on: mcpOn(id) })
  let dirs = []
  try {
    dirs = fs.readdirSync(p.skills)
  } catch {
    /* no skills folder */
  }
  for (const id of dirs) if (id !== 'synced' && fs.existsSync(path.join(p.skills, id, 'SKILL.md'))) add('skill', id, { on: overrides[id] !== 'off' })
  return out
}

// ---- the union and the plan -------------------------------------------------------------------

export function resolveName(data, q) {
  if (q in data.presets) return q
  const hits = Object.keys(data.presets).filter(n => n.toLowerCase() === q.toLowerCase())
  return hits.length === 1 ? hits[0] : undefined
}

/** The union (never the intersection) of the always-on items and the named presets; an unknown name is an error. */
export function union(data, names) {
  const on = new Set(data.always.map(key))
  const unknown = []
  for (const n of names) {
    const p = data.presets[n]
    if (!p) unknown.push(n)
    else p.items.forEach(i => on.add(key(i)))
  }
  return { on, unknown }
}

/** Every item some preset or the always-on list names: the ones the user has taken a position on. */
export const referenced = data => new Set([...data.always, ...Object.values(data.presets).flatMap(p => p.items)].map(key))

/**
 * What the union asks of the items known. An item nobody listed is left alone: only the catalog is managed.
 * A bundled plugin (privacy, sec-default, telemetry...) is never switched off just for being absent: only once a preset or the always-on list names it.
 */
export function plan(catalog, on, named = new Set(on)) {
  const out = { plugins: {}, skills: {}, mcp: {} }
  for (const i of catalog) {
    if (i.builtin && !named.has(key(i))) continue
    const want = on.has(key(i)) || (i.kind === 'plugin' && SELF.test(i.id))
    if (i.kind === 'plugin') out.plugins[i.id] = want
    else if (i.kind === 'skill') out.skills[i.id] = want
    else out.mcp[i.id] = want
  }
  return out
}

/** The ids switched off, for the hooks to hold back (MCP) or refuse (skills). */
export function held(home) {
  const { data } = load(home)
  if (!data.applied) return { mcp: [], skills: [] }
  const pl = plan(scan(home), union(data, data.active).on, referenced(data))
  const off = o => Object.entries(o).filter(([, w]) => !w).map(([id]) => id)
  return { mcp: off(pl.mcp), skills: off(pl.skills) }
}

/** What an apply would do now: the plugins that would flip, the skills and servers it would switch. */
export function preview(home, requested) {
  const { data } = load(home)
  const names = requested.map(q => resolveName(data, q) ?? q)
  const { on, unknown } = union(data, names)
  const catalog = scan(home)
  const pl = plan(catalog, on, referenced(data))
  const now = Object.fromEntries(catalog.filter(i => i.kind === 'plugin').map(i => [i.id, i.on === true]))
  const flips = Object.entries(pl.plugins).filter(([id, want]) => now[id] !== want).map(([id, want]) => ({ id, want }))
  const list = o => Object.entries(o).map(([id, want]) => ({ id, want }))
  const was = new Map(catalog.map(i => [key(i), i.on === true]))
  const diff = (kind, o) => list(o).filter(({ id, want }) => was.get(key({ kind, id })) !== want)
  const changed = { skills: diff('skill', pl.skills), mcp: diff('mcp', pl.mcp) }
  return { names, unknown, plan: pl, flips, changed, skills: list(pl.skills), mcp: list(pl.mcp), text: describe(names, unknown, flips, pl) }
}

function describe(names, unknown, flips, pl) {
  if (unknown.length) return `No preset named ${unknown.join(', ')}.`
  const off = o => Object.entries(o).filter(([, w]) => !w).map(([id]) => id)
  const lines = [`Presets: ${names.join(' + ') || 'only the always-on items'}`]
  lines.push(flips.length ? `Plugins: ${flips.map(f => `${f.want ? '+' : '-'} ${f.id}`).join(', ')}` : 'Plugins: no change')
  if (off(pl.skills).length) lines.push(`Skills off: ${off(pl.skills).join(', ')}`)
  if (off(pl.mcp).length) lines.push(`MCP off: ${off(pl.mcp).join(', ')}`)
  return lines.join('\n')
}

// ---- applying ----------------------------------------------------------------------------------

const run = (file, args, timeout = 60_000) => new Promise(resolve => execFile(file, args, { timeout, windowsHide: true, shell: process.platform === 'win32' && file === 'claude' }, (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr || error?.message || '') })))

/**
 * Plugins are switched by `claude plugin enable|disable` (the supported writer); skills and MCP servers by lib/apply-settings.mjs,
 * which edits only `skillOverrides` and `disabledMcpServers`, with a backup. `exec` is injectable for the tests.
 */
export async function apply(home, requested, exec = run) {
  const p = preview(home, requested)
  if (p.unknown.length) return { ok: false, text: `Nothing changed. ${p.text} Saved: ${Object.keys(load(home).data.presets).join(', ') || 'none'}.` }
  const done = []
  const failed = []
  for (const f of p.flips) {
    // The id reaches a command line (a shell on Windows): only what a plugin id is made of.
    if (!/^[\w.@-]+$/.test(f.id)) {
      failed.push(`${f.id} (not a plugin id)`)
      continue
    }
    const r = await exec('claude', ['plugin', f.want ? 'enable' : 'disable', f.id, '--scope', 'user'])
    ;(r.code === 0 ? done : failed).push(`${f.want ? '+' : '-'} ${f.id}${r.code === 0 ? '' : ` (${r.stderr.trim().slice(0, 80) || 'failed'})`}`)
  }
  const ids = (o, want) => Object.entries(o).filter(([, w]) => w === want).map(([id]) => id).join(',')
  const script = await exec(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'apply-settings.mjs'), '--home', home, '--skills-off', ids(p.plan.skills, false), '--skills-on', ids(p.plan.skills, true), '--mcp-off', ids(p.plan.mcp, false), '--mcp-on', ids(p.plan.mcp, true)])
  const { data } = load(home)
  save(home, { ...data, applied: true, active: p.names })
  // The script exits 0 also when a file stayed busy: its JSON says `changed` or `unchanged` for what it wrote.
  let written = {}
  try {
    written = JSON.parse(script.stdout)
  } catch {
    /* said below by the exit code */
  }
  const problem = script.code !== 0 ? script.stderr.trim().slice(0, 100) || 'the script failed' : Object.values(written).find(v => v !== 'changed' && v !== 'unchanged')
  const short = id => id.split('@')[0]
  const line = (label, changes) => (changes.length ? `${label}: ${changes.map(c => `${c.want ? '+' : '-'} ${short(c.id)}`).join('  ')}` : '')
  const lines = [
    line('Plugins', p.flips.filter(f => !failed.some(x => x.slice(2).startsWith(`${f.id} (`)))),
    problem ? '' : line('Skills', p.changed.skills),
    problem ? '' : line('MCP', p.changed.mcp),
  ].filter(Boolean)
  const text = [
    `Applied ${p.names.join(' + ') || 'only the always-on items'}${lines.length || failed.length || problem ? '' : ': nothing to change'}`,
    ...lines,
    failed.length ? `FAILED: ${failed.join(', ')}` : '',
    problem ? `Skills and MCP NOT written: ${problem}` : '',
    done.length ? 'Run /reload-plugins to use the plugin changes.' : '',
  ].filter(Boolean).join('\n')
  return { ok: failed.length === 0 && !problem, text }
}

export function describeAll(home) {
  const { data } = load(home)
  const rows = Object.entries(data.presets).map(([n, p]) => `${data.applied && data.active.includes(n) ? '[x]' : '[ ]'} ${n} (${p.items.length} items${p.note ? `, ${p.note}` : ''})`)
  return `${rows.join('\n') || 'No presets saved: create them in the page (/presets page).'}\nAlways on: ${data.always.map(i => i.id).join(', ') || 'nothing'}`
}
