# Repository Rules for Agents

## Project

`opencode-context-stats` is an OpenCode V2 TUI plugin. The `/context-stats` command opens context usage statistics for the active session.

- `src/tui.tsx` contains the plugin entrypoint, command registration, dialogs, and navigation.
- `src/format.ts` contains pure formatting, share, preview, wrap, and reconciliation helpers.
- `tests/format.test.ts` contains unit tests for pure helpers.
- `package.json` exports `./tui` from `src/tui.tsx`. OpenCode loads the TypeScript source directly from Git, so there is no generated bundle to commit.
- Do not add a `scripts` block to `package.json`. OpenCode 2.6.4 failed to prepare the Git dependency when the package defined scripts; keep validation commands in documentation instead.

## Gitflow

- `main` is the release branch. Keep it stable and merge released changes from `develop` only.
- `develop` is the trunk and integration branch for active work.
- Start each feature or fix from `develop` in a short-lived branch:
  - `feat/<short-name>` for new behavior
  - `fix/<short-name>` for bug fixes
  - `docs/<short-name>` for documentation-only work
- Make commits on the short-lived branch, then merge them back into `develop`. Delete the short-lived branch after merge.
- Do not commit directly to `main`. Avoid committing directly to `develop` unless the change is a one-line repository maintenance edit.
- Use concise imperative commit messages with a Conventional Commit prefix: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, or `chore:`.
- Push the branch you are working on and keep the remote tracking branch up to date when pushing is available.

## Implementation Constraints

- Token accounting and category classification come from the server methods `experimental.session.contextUsage` and `experimental.session.contextRaw`. Do not add a tokenizer or recompute tokens from message text in the plugin.
- Keep pure display and calculation logic in `src/format.ts` so it can be tested with `bun test`. Keep OpenTUI and SolidJS rendering in `src/tui.tsx`.
- Preserve the plugin id `context-stats` and the slash command `/context-stats`. OpenCode's built-in `/stats` command belongs to the `opencode.stats` plugin.
- Match the existing TypeScript style: two-space indentation, double quotes, no semicolons, and explicit types where they clarify public data shapes.
- Keep user-facing UI text in English. Update `README.md` and `README.ru.md` when behavior, controls, installation, or commands change.
- Keep the TUI usable on narrow terminals and when the server does not support the experimental context endpoints. Show a readable message instead of throwing.
- Do not edit project files unrelated to the current change. Preserve existing user configuration in `~/.config/opencode`.

## Verification

Run these commands from the repository root after code changes:

```sh
bun test
bun build src/tui.tsx --external '@opencode/plugin/tui' --external 'solid-js' --external '@opentui/solid' --target=bun --outfile dist/tui.js
```

- Both commands must succeed before claiming the change is complete.
- Add or update unit tests in `tests/format.test.ts` for changes to formatting, shares, reconciliation, chart geometry, or other pure helpers.
- Report the exact checks run and their results. For UI changes, also note any manual TUI verification performed or still required.
- For Git dependency or manifest changes, verify that the package exports `./tui` and that the `files` list includes every runtime file and documentation file that should ship.
