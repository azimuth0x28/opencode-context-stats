# opencode-context-stats

TUI plugin for OpenCode V2. The `/context-stats` command opens a separate window with context usage for the active session: categories and calculations matching OpenCode Desktop, each category's share, a list of items with single-line previews clipped to a fixed label column, and the full text of the selected item.

![Context stats demo](assets/context-stats-demo.gif)

The plugin needs no tokenizer. It reads the server methods `experimental.session.contextUsage` and `experimental.session.contextRaw`.

Russian documentation: [README.ru.md](README.ru.md).

## Install from Git

```sh
opencode plugin add 'git+https://github.com/azimuth0x28/opencode-context-stats.git'
```

OpenCode also accepts other Git specifiers, such as `github:azimuth0x28/opencode-context-stats` or an SSH repository URL. This package ships only the TUI part, so `opencode plugin add` writes it to the global `cli.json`.

The plugin registers `/context-stats`. OpenCode's built-in `opencode.stats` plugin keeps its own `/stats` command, so both commands work side by side.

## Controls

| Action | Keys |
|---|---|
| Open statistics | `/context-stats` or `Context stats` in the command palette |
| Select a row | `Up` / `Down` or `j` / `k` |
| Open a category or message | `Enter` or click |
| Select a row from a chart | Click a chart segment |
| Open a category or item from a chart | Double-click a chart segment |
| Scroll a list or text | `PgUp` / `PgDn`, `Home` / `End` |
| Refresh data | `r` |
| Go back | `Esc` |
| Close the window | `Esc` on the root screen |

## What it shows

- Measured token count from the last provider step, the model limit, and usage percentage.
- Automatic compaction threshold when the server reports it.
- Cache statistics for the last step: read, write, and hit share.
- Context categories: system instructions, AGENTS.md, MCP, Skills, tool catalog, Code Mode, files, Shell, subagents, messages, reasoning, media, checkpoint, and service notices.
- A one-line composition bar above the category table with proportional segments colored to match each row. Tiny categories merge into an aggregate `Other` segment.
- Category shares. Each row has a 10-cell share mini-bar beside its percentage. When the estimate noticeably differs from measured tokens, the window shows a warning and scales small or moderate overestimates down to the measured count. Large mismatches keep the original estimates.
- An opened category shows its own composition bar, plus item share mini-bars and percentages based on the category item total.
- Click a composition bar segment to select its row and scroll it into view; double-click the segment to open the category or item. An aggregate `Other` segment selects its row when present and has no detail to open.
- Fixed-width, normalized columns keep token counts, mini-bars, percentages, and `in` / `out` values aligned when labels have different lengths. Long labels are truncated with an ellipsis.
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
    "/path/to/opencode-context-stats"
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
