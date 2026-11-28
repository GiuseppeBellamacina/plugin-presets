// Switches skills and MCP servers in Claude Code's own files: a plugin may not write them through $.fs, a process may.
// Only `skillOverrides` (the "off" entries) and `disabledMcpServers` change; every other key stays. A copy of each file is kept first.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const OFF = 'off'

const list = (args, flag) => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? '').split(',').filter(Boolean) : [])

/** Pure: settings after the skills named are switched off or on. A value we did not write ("user-invocable-only") is never removed. */
export function skillsEdit(settings, off, on) {
  const next = { ...settings }
  const o = { ...(settings.skillOverrides ?? {}) }
  for (const id of off) o[id] = OFF
  for (const id of on) if (o[id] === OFF) delete o[id]
  if (Object.keys(o).length) next.skillOverrides = o
  else delete next.skillOverrides
  return next
}

/** Pure: ~/.claude.json after the servers named are disabled or enabled in every project it already lists (none is added). */
export function mcpEdit(config, off, on) {
  const next = { ...config }
  if (!config.projects || typeof config.projects !== 'object') return next
  next.projects = {}
  for (const [dir, p] of Object.entries(config.projects)) {
    const cur = Array.isArray(p?.disabledMcpServers) ? p.disabledMcpServers : []
    const set = [...cur.filter(s => !on.includes(s) && !off.includes(s)), ...off]
    next.projects[dir] = set.length === cur.length && set.every((s, i) => s === cur[i]) ? p : { ...p, disabledMcpServers: set }
  }
  return next
}

/** Reads, edits, backs up, and writes only if the file did not change meanwhile (Claude Code rewrites ~/.claude.json too). */
function edit(file, fn) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!fs.existsSync(file)) return 'missing'
    const before = fs.readFileSync(file, 'utf8')
    const next = JSON.stringify(fn(JSON.parse(before)), null, 2)
    if (next === JSON.stringify(JSON.parse(before), null, 2)) return 'unchanged'
    fs.writeFileSync(`${file}.presets.bak`, before)
    if (fs.readFileSync(file, 'utf8') !== before) continue
    fs.writeFileSync(`${file}.tmp`, next)
    fs.renameSync(`${file}.tmp`, file)
    return 'changed'
  }
  return 'busy: the file kept changing, try again'
}

export function run(args) {
  const home = args.includes('--home') ? args[args.indexOf('--home') + 1] : process.env.USERPROFILE || process.env.HOME
  const skillsOff = list(args, '--skills-off'), skillsOn = list(args, '--skills-on'), mcpOff = list(args, '--mcp-off'), mcpOn = list(args, '--mcp-on')
  const out = {}
  if (skillsOff.length || skillsOn.length) out.settings = edit(path.join(home, '.claude', 'settings.json'), s => skillsEdit(s, skillsOff, skillsOn))
  if (mcpOff.length || mcpOn.length) out.claudeJson = edit(path.join(home, '.claude.json'), c => mcpEdit(c, mcpOff, mcpOn))
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(run(process.argv.slice(2))))
