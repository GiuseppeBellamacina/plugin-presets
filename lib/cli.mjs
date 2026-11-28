#!/usr/bin/env node
// The commands of /presets as text in, text out, and the JSON the hooks and the pane read. Claude can apply a preset here; nothing in this file creates, edits or deletes one.
//   node cli.mjs list | status | apply <name>... | off | state | held   [--home <folder>]
import { fileURLToPath } from 'node:url'

import { apply, describeAll, held, homeOf, load, plan, scan, union } from './core.mjs'

export const HELP = ['/presets                    the pane: pick presets and apply', '/presets page               the page in your browser: create, edit, delete, apply', '/presets list               the presets and which are applied', '/presets apply <a> [b ...]  switch on the union of the presets (everything else managed goes off)', '/presets off                switch on only the always-on items', '/presets status             what is known and what is held'].join('\n')

export async function main(argv) {
  const hi = argv.indexOf('--home')
  const home = hi >= 0 ? argv[hi + 1] : homeOf()
  const rest = hi >= 0 ? argv.filter((_, i) => i !== hi && i !== hi + 1) : argv
  const [verb = 'help', ...names] = rest
  switch (verb) {
    case 'list':
      return describeAll(home)
    case 'apply':
      return names.length ? (await apply(home, names)).text : 'Usage: /presets apply <name> [name ...]'
    case 'off':
      return (await apply(home, [])).text
    case 'held':
      return JSON.stringify(held(home))
    case 'state': {
      const { data } = load(home)
      return JSON.stringify({ applied: data.applied, active: data.active, presets: Object.keys(data.presets) })
    }
    case 'status': {
      const { data, problems } = load(home)
      const c = scan(home)
      const n = k => c.filter(i => i.kind === k).length
      const h = held(home)
      return `applied: ${data.applied} (${data.active.join(' + ') || 'always-on only'}). Known: ${n('plugin')} plugins, ${n('mcp')} MCP, ${n('skill')} skills. MCP held: ${h.mcp.join(', ') || 'none'}. Skills off: ${h.skills.join(', ') || 'none'}.${problems.length ? ` Problems: ${problems.join('; ')}` : ''}`
    }
    default:
      return HELP
  }
}

export { plan, union }

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.stdout.write(`${await main(process.argv.slice(2))}\n`)
