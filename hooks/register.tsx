import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

// The plugin is thin: the commands and the tool are answered by lib/cli.mjs (text in, text out), the page by server/presets-server.mjs.
// Both are plain Node files of this plugin, started with the words typed as arguments, never through a shell. The pane only picks and applies.

const PANE = 'plugin-presets'
const TOOL = 'mcp__plugin-presets__apply_preset'

const summaryA = atom({ plugin: 'plugin-presets', key: 'summary' } as const, { applied: false, active: [], presets: [] })
const pickedA = atom({ plugin: 'plugin-presets', key: 'picked' } as const, [])
const messageA = atom({ plugin: 'plugin-presets', key: 'message' } as const, null)

// The tool applies, nothing more: no create, edit or delete exists for Claude, here or in the command.
const TOOL_SPEC = {
  name: 'apply_preset',
  description: `Switches on the presets the user saved (sets of plugins, MCP servers and skills) and switches off everything else the plugin manages. Several names mean the union of them. Use it only when the user asks to switch preset ("use the web preset"). Call it with no names to see the saved presets and which are applied. It cannot create, edit or delete a preset. Plugin changes need the user to run /reload-plugins.`,
  inputSchema: { type: 'object', properties: { presets: { type: 'array', items: { type: 'string' }, description: 'Preset names; empty to list.' } } },
  isDeferred: false,
}

/** What the hooks hold back or refuse: read from the files at the start and after every apply. */
let off: { mcp: string[]; skills: string[] } = { mcp: [], skills: [] }
let pageUrl: string | undefined

const cli = ($: EngineInterface) => `${$.plugin.root}/lib/cli.mjs`
const say = ($: EngineInterface, text: string | null) => update($, messageA, () => text)

async function node($: EngineInterface, file: string, args: string[], timeoutMs = 120_000) {
  const run = await $.process.run(['node', file, ...args], { timeoutMs }).catch(error => ({ exitCode: 1, stdout: '', stderr: String(error) }))
  return run.stdout.trim() || run.stderr.trim() || 'no answer (is Node.js installed?)'
}

async function refresh($: EngineInterface) {
  try {
    const s = JSON.parse(await node($, cli($), ['state'], 30_000)) as { applied: boolean; active: string[]; presets: string[] }
    await update($, summaryA, () => s)
    await update($, pickedA, p => (p.length || !s.applied ? p.filter(n => s.presets.includes(n)) : s.active))
    off = JSON.parse(await node($, cli($), ['held'], 30_000)) as typeof off
  } catch {
    await say($, 'plugin-presets: could not read the presets (is Node.js installed?)')
  }
}

// ---- the page ------------------------------------------------------------------------------------

async function openUrl($: EngineInterface, url: string) {
  const windows = (await $.env.get('OS')) === 'Windows_NT'
  const mac = !windows && (await $.process.run(['uname']).catch(() => ({ stdout: '' }))).stdout.trim() === 'Darwin'
  await $.process.run(windows ? ['cmd', '/c', 'start', '', url] : [mac ? 'open' : 'xdg-open', url]).catch(() => undefined)
}

/** Starts the page's server and answers its address once it says READY. */
function startServer($: EngineInterface): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = $.process.spawn({ argv: ['node', `${$.plugin.root}/server/presets-server.mjs`, '--page', `${$.plugin.root}/page/index.html`] })
    const timer = $.clock.after(15_000, () => reject(new Error('the page did not start: is Node.js installed?')))
    void (async () => {
      let buffer = ''
      try {
        for await (const piece of child) {
          if (piece.stream !== 'stdout') continue
          buffer += piece.text
          let nl: number
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim()
            buffer = buffer.slice(nl + 1)
            if (line.startsWith('READY ')) {
              timer.cancel()
              resolve(line.slice(6))
            }
          }
        }
      } catch (error) {
        reject(error)
      } finally {
        pageUrl = undefined
      }
      reject(new Error('the page server stopped before it was ready'))
    })()
  })
}

/** The page open in the browser: the server that is running if it still answers, else a new one. */
async function openPage($: EngineInterface): Promise<string> {
  if (!(pageUrl && (await $.http.fetch(`${pageUrl}api/state`).then(r => r.ok, () => false)))) pageUrl = await startServer($)
  await openUrl($, pageUrl)
  return pageUrl
}

async function page($: EngineInterface): Promise<string> {
  try {
    return `presets: the page is open in your browser: ${await openPage($)}`
  } catch (error) {
    return `presets: ${(error as Error).message}`
  }
}

// ---- commands and tool ------------------------------------------------------------------------------

async function command($: EngineInterface, args: string): Promise<string> {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const verb = (words[0] ?? '').toLowerCase()
  if (verb === '') {
    await refresh($)
    await $.ui.open({ id: PANE, title: 'Presets', focus: true })
    return 'presets: pane opened. /presets page opens the full page (create, edit, delete).'
  }
  if (verb === 'page') return page($)
  const text = await node($, cli($), words)
  if (verb === 'apply' || verb === 'off') await refresh($)
  return text
}

const isHeld = (list: string[], server: string) => list.some(h => server === h || server.endsWith(`:${h}`))

// ---- the module ---------------------------------------------------------------------------------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register(TOOL_SPEC)
    await $.command.register({ name: 'presets', description: 'Presets of plugins, MCP servers and skills: pick and apply them, combine two; /presets page to edit' })
    await refresh($)
    return next(e)
  })

  on('command.run', { command: 'presets' }, async ($, e) => ({ text: await command($, e.args) }))

  // Switching a preset changes the user's global settings: the user is asked each time.
  on('tool.check', async ($, e, next) => ((e.tool as string) === TOOL ? { decision: 'ask' as const, reason: 'plugin-presets: Claude wants to switch plugin, MCP and skill presets (global settings)' } : next(e)))

  on('tool.call', async ($, e, next) => {
    // A skill outside the union is refused when Claude calls it.
    if ((e.tool as string) === 'Skill') {
      const name = String((e as unknown as { skill?: unknown }).skill ?? '')
      return name && off.skills.includes(name) ? { deny: `plugin-presets: the skill "${name}" is switched off by the applied presets (/presets list).` } : next(e)
    }
    if ((e.tool as string) !== TOOL) return next(e)
    const names = (e as unknown as { presets?: unknown }).presets
    const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : []
    const text = await node($, cli($), list.length ? ['apply', ...list] : ['list'])
    if (list.length) await refresh($)
    return { result: text }
  })

  // A server outside the union is held back at the next connect; a plugin's own server follows its plugin.
  on('mcp.connect', async ($, e, next) => (isHeld(off.mcp, e.server) ? { value: { isConnected: false, reason: 'disabled', message: 'held by plugin-presets: not in the applied presets' } as const } : next(e)))

  // ---- the pane: only to pick and apply; the page does the rest ----
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const s = await read($, summaryA)
    const picked = await read($, pickedA)
    const message = await read($, messageA)
    const toggle = (n: string) => update($, pickedA, p => (p.includes(n) ? p.filter(x => x !== n) : [...p, n]))
    const run = async (args: string[]) => {
      await say($, 'working…')
      await say($, await node($, cli($), args))
      await refresh($)
    }
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          <Text bold>presets</Text>
          <Text color={s.applied ? 'success' : undefined} dimColor={!s.applied}>
            {s.applied ? `on: ${s.active.join(' + ') || 'always-on only'}` : 'none applied'}
          </Text>
        </Box>
        <Text dimColor>Tick one or more and apply: the union is switched on, everything else managed is switched off.</Text>
        {s.presets.length === 0 && <Text dimColor>No presets yet: create them in the page.</Text>}
        {s.presets.map(n => (
          <Button key={`pick-${n}`} plain label={`${picked.includes(n) ? '[x]' : '[ ]'} ${n}${s.applied && s.active.includes(n) ? ' • in force' : ''}`} onPress={() => toggle(n)} />
        ))}
        <Box flexDirection="row" gap={1}>
          <Button key="apply" plain label={`apply ${picked.length ? picked.join(' + ') : '(only always-on)'}`} onPress={() => run(picked.length ? ['apply', ...picked] : ['off'])} />
          <Button key="page" plain label="open the page" onPress={async () => say($, await page($))} />
          <Button key="reload" plain label="reload list" onPress={() => refresh($)} />
        </Box>
        {message && <Text>{message}</Text>}
      </Box>
    )
  })
}
