# opencode-context-stats

TUI plugin for OpenCode V2. The `/stats` command opens a separate window with context usage for the active session: categories and calculations matching OpenCode Desktop, each category's share, a list of messages with the first 50 characters as a preview, and the full text of the selected item.

The plugin needs no tokenizer. It reads the server methods `experimental.session.contextUsage` and `experimental.session.contextRaw`.

Russian documentation: [README.ru.md](README.ru.md).

## Install from Git

```sh
opencode plugin add 'git+https://github.com/azimuth0x28/opencode-context-stats.git'
```

OpenCode also accepts other Git specifiers, such as `github:azimuth0x28/opencode-context-stats` or an SSH repository URL. This package ships only the TUI part, so `opencode plugin add` writes it to the global `cli.json`.

The built-in `opencode.stats` plugin registers `/stats` as well. Disable it so the command opens this window without a conflict. Edit `~/.config/opencode/cli.json` and add `-opencode.stats` next to the entry that `opencode plugin add` wrote:

```jsonc
{
  "plugins": [
    "git+https://github.com/azimuth0x28/opencode-context-stats.git",
    "-opencode.stats"
  ]
}
```

Keep the plugin string exactly as it appears in your config if you installed it with a different Git specifier. The important part is the `-opencode.stats` entry.

## Controls

| Action | Keys |
|---|---|
| Open statistics | `/stats` or `Context stats` in the command palette |
| Select a row | `Up` / `Down` or `j` / `k` |
| Open a category or message | `Enter` or click |
| Scroll a list or text | `PgUp` / `PgDn`, `Home` / `End` |
| Refresh data | `r` |
| Go back | `Esc` |
| Close the window | `Esc` on the root screen |

## What it shows

- Measured token count from the last provider step, the model limit, and usage percentage.
- Automatic compaction threshold when the server reports it.
- Cache statistics for the last step: read, write, and hit share.
- Context categories: system instructions, AGENTS.md, MCP, Skills, tool catalog, Code Mode, files, Shell, subagents, messages, reasoning, media, checkpoint, and service notices.
- Category shares. When the estimate noticeably differs from measured tokens, the window shows a warning and scales small or moderate overestimates down to the measured count. Large mismatches keep the original estimates.
- Category items with token counts and full text on `Enter`: system prompts and tool definitions come from `contextUsage`, messages and tool output from `session.message.get`, and the rest from `contextRaw`.

If the server does not support these methods, the window reports that statistics are unavailable.

## Development

Requirements: Bun and OpenCode V2. Tested on OpenCode 2.6.4.

```sh
bun test
bun build src/tui.tsx --external '@opencode/plugin/tui' --external 'solid-js' --external '@opentui/solid' --target=bun --outfile dist/tui.js
```

To run the working copy without installing from Git, point `~/.config/opencode/cli.json` at the project directory:

```jsonc
{
  "plugins": [
    "/path/to/opencode-context-stats",
    "-opencode.stats"
  ]
}
```

Layout:

```text
src/tui.tsx       TUI plugin, commands, dialog, and navigation
src/format.ts     formatting, share calculation, and reconciliation with measured tokens
tests/            unit tests for pure helpers
```

## License

MIT
