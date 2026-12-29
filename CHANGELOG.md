# Changelog

## 0.1.1

- The message after an apply is readable: one line each for the plugins, skills and MCP servers that actually changed, instead of one long line ending in the script's raw JSON. A file the script could not write is now reported as a failure.

## 0.1.0

- Presets of plugins, MCP servers and skills, kept in `~/.claude/plugin-presets/presets.json`. Applying several presets switches on the union of them; everything else the plugin knows goes off, except the always-on items.
- A page (`/presets page`, same style as omniboard and session-manager) to create, edit, duplicate and delete presets, with a preview before every apply, tags coloured per preset, and a mark on items another preset already holds.
- A pane (`/presets`) to pick presets and apply them, and `/presets apply|off|list|status`.
- A tool, `apply_preset`, so Claude can apply a preset (asked for each time); Claude cannot create, edit or delete one.
- Plugins are switched with `claude plugin enable|disable`; skills and MCP servers by `lib/apply-settings.mjs` (`skillOverrides`, `disabledMcpServers`, with backups), plus hooks that refuse a skill and hold an MCP server that is switched off.
- Bundled `@builtin` plugins are listed and are switched off only once a preset or the always-on list names them.
