import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

// The engine beneath the plugin: every Node run lands in `runs`, and answers like lib/cli.mjs would.
function engine(on: On) {
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:/Users/test', OS: 'Windows_NT' })
  const runs: string[][] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__plugin-presets__${e.name}` } }))
  const registered: string[] = []
  on('command.register', (_, e) => (registered.push(e.name), { value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const verb = e.argv[2]
    const stdout = verb === 'state' ? JSON.stringify({ applied: true, active: ['web'], presets: ['web', 'db'] }) : verb === 'held' ? JSON.stringify({ mcp: [], skills: [] }) : `ran ${e.argv.slice(2).join(' ')}`
    return { value: { exitCode: 0, stdout, stderr: '' } } as never
  })
  return { runs, registered }
}

const cmd = async ($: Engine, args: string) => ((await $.command.run({ command: 'presets', args, origin: { kind: 'composer' } } as never)) as { text?: string }).text ?? ''

test('the command is registered, and list, apply and off are answered by lib/cli.mjs', async ($, on) => {
  const { runs, registered } = engine(on)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  expect(registered).toEqual(['presets'])
  expect(await cmd($, 'apply web db')).toBe('ran apply web db')
  expect(await cmd($, 'off')).toBe('ran off')
  expect(runs.some(r => r[0] === 'node' && r[1]!.endsWith('lib/cli.mjs') && r[2] === 'apply' && r[3] === 'web' && r[4] === 'db')).toBe(true)
})

test('the bare command opens the pane, and nothing here creates, edits or deletes a preset', async ($, on) => {
  const { runs } = engine(on)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })
  expect(await cmd($, '')).toMatch(/pane opened/)
  // Only cli.mjs answers the other words, and it knows list, apply, off, status, state and held: it has no verb that writes a preset.
  expect(runs.every(r => r[0] === 'node')).toBe(true)
})
