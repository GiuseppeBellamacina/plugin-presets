# plugin-presets

Save presets of plugins, MCP servers and skills, and switch them with a click. Tick two presets and you get the **union** of both, never the intersection. The full page lets you create, edit, delete and apply presets; the pane in Claude Code only picks and applies. Claude can apply a preset with `/presets apply` or the `apply_preset` tool, but cannot create, edit or delete one.

## Install

`/plugin install plugin-presets@cosmic-plugins`

## Use

- `/presets page` opens the page in your browser (same look as omniboard and session-manager): create, edit, duplicate, delete, "Always on…", and apply with a preview of what changes.
- `/presets` opens the pane: tick presets and apply, or open the page.
- `/presets list`, `/presets apply <a> [b ...]`, `/presets off` (only the always-on items), `/presets status`.

There are no presets by default. The always-on items default to ponytail and this plugin; edit them in the page.

## What an apply does

The union of the ticked presets and the always-on items is switched on. Everything else this plugin knows about (installed plugins, user-scope MCP servers, user skills) is switched off. Anything it has never seen is left alone.

A plugin may not write Claude Code's settings through `$.fs`, so each kind is switched another way:

- **Plugins**: `claude plugin enable|disable <id> --scope user`. Run `/reload-plugins` afterwards: a mod cannot trigger it. A plugin's own skills and MCP server follow the plugin.
- **Skills** (the ones in `~/.claude/skills`): `lib/apply-settings.mjs`, a script the plugin runs, sets `skillOverrides` to `"off"` in `settings.json`. The Skill tool also refuses them as a second guard.
- **MCP servers** (user scope): the same script adds them to `disabledMcpServers` of every project already in `~/.claude.json` (it adds no project), and a hook holds them at the next connect.

The script edits only those two keys, keeps `*.presets.bak` copies, and does not write if the file changed while it read it. It sidesteps the engine's rule that a plugin may not write those files itself, so it exists only because you asked for it. To stop using presets, delete `presets.json` or set `applied` to false in it.

## Where things are

Presets live in `~/.claude/plugin-presets/presets.json` and can be edited by hand. Everything is global. The page is a small Node server on `127.0.0.1` behind a secret path; a write needs the page's own origin and a header a form on another site cannot send.

## Develop

`lib/core.mjs` holds the logic, `lib/cli.mjs` the commands, `server/presets-server.mjs` and `page/index.html` the page, `hooks/register.tsx` the thin wiring. `node --test "tests/*.test.mjs"` and `claude plugin test .`.
