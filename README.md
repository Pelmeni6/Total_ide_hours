# Time in IDE

**Local time tracking for VS Code.** Total time in the IDE, completed sessions, the current live session and their counts — with no network, telemetry or cloud.

Source code: [github.com/Pelmeni6/Total_ide_hours](https://github.com/Pelmeni6/Total_ide_hours) · Issues: [github.com/Pelmeni6/Total_ide_hours/issues](https://github.com/Pelmeni6/Total_ide_hours/issues)

## Features

- **Total time in IDE** — a large total-time counter in the Activity Bar panel.
- **Completed** — total time of finished sessions and their count.
- **This session** — live duration of the current window; updates about once per second while the panel is open.
- **Status Bar Item** with the total time — click it to open and focus the panel.
- **Command** `Time in IDE: Open Time in IDE Panel` in the Command Palette.
- **Multiple windows** — time is counted as a union of intervals, so overlaps are not double-counted.
- **Crash recovery** — a heartbeat every ~15 seconds; after a crash, time is counted only up to the last saved `lastSeenAt`.
- **Themes and languages** — only VS Code CSS variables (`--vscode-*`), English by default with Russian localization.
- **Privacy** — no network requests, accounts or telemetry; all data stays on your machine.

## Installation

### From the VS Code Marketplace

Search for **Time in IDE** on the Extensions view or install from the command line:

```powershell
code --install-extension Pelmeni6.total-ide-hours
```

Extension page: [marketplace.visualstudio.com/items?itemName=Pelmeni6.total-ide-hours](https://marketplace.visualstudio.com/items?itemName=Pelmeni6.total-ide-hours).

### From Open VSX (VSCodium, Cursor, Gitpod, etc.)

This extension is also compatible with VSCodium and other VS Code forks. Find **Time in IDE** on [Open VSX](https://open-vsx.org/extension/Pelmeni6/total-ide-hours) or install it with:

```powershell
codium --install-extension Pelmeni6.total-ide-hours
```

You can also install the VSIX file manually in any VS Code-compatible editor.

### From a VSIX file

Ready-to-install file: `total-ide-hours-0.1.0.vsix`.

```powershell
code --install-extension total-ide-hours-0.1.0.vsix
```

Or in VS Code: **Extensions → `…` → Install from VSIX…** and pick the file. Reload VS Code after installation.

The extension activates on `onStartupFinished`, so tracking starts as soon as VS Code starts, even if the panel is not open. It never steals focus.

### Build from source

Requires Node.js 20+, npm and VS Code 1.90+.

```powershell
npm install
npm run compile
npm test
npm run package
```

## Usage

- **Activity Bar** → clock icon → **Time in IDE** panel.
- **Status Bar** → click `$(clock) X.Yh` to open the panel.
- **Command Palette** (`Ctrl+Shift+P`) → `Time in IDE: Open Time in IDE Panel`.

The panel shows:

| Section | What it displays |
| --- | --- |
| Total time in IDE | Total time and the number of sessions |
| Live | The current window is active right now |
| Completed | Time of finished sessions and their count |
| This session | Duration of the current window |

## How time is counted

- Time runs while at least one VS Code window is open. Focus and idle time are not subtracted.
- Time between launches is not counted: only session intervals are summed, gaps between them are ignored.
- A window session is stored as `{ id, startedAt, lastSeenAt }`; `lastSeenAt` is refreshed by a heartbeat roughly every 15 seconds.
- On a normal window close or extension deactivation, the session is finalized into history.
- After a crash, a session is restored only up to the last `lastSeenAt`: time after the last heartbeat and idle time until the next launch are not added.
- Live windows never finalize other windows' sessions: a session is considered orphaned only when its owning process is gone or its heartbeat is stale.
- If the system clock goes backwards, `lastSeenAt` never decreases and active time never becomes negative.
- On overflow, values are capped at `Number.MAX_SAFE_INTEGER`.

### Formats

| Value | Examples |
| --- | --- |
| Total | `—`, `0h`, `<0.1h`, `1.5h` |
| Completed | `—`, `0m`, `<1m`, `42m`, `2h`, `1h 30m` |
| This session | `—`, `0s`, `<1s`, `45s`, `2m 5s`, `12m`, `3h`, `1h 30m` |
| Count | `0 sessions`, `1 session`, `3 sessions` / `0 сессий`, `1 сессия`, `3 сессии` |

An empty or zero history renders cleanly: `0h`, `0m`, `0s`, `1 session`, with no `NaN` or `undefined`.

## Data storage

All data lives in `context.globalStorageUri` — the extension's global storage folder:

- **Windows:** `%APPDATA%\Code\User\globalStorage\Pelmeni6.total-ide-hours\`
- **Linux:** `~/.config/Code/User/globalStorage/Pelmeni6.total-ide-hours/`
- **macOS:** `~/Library/Application Support/Code/User/globalStorage/Pelmeni6.total-ide-hours/`
- **VSCodium:** same layout under `%APPDATA%\VSCodium\`, `~/.config/VSCodium/` or `~/Library/Application Support/VSCodium/`

```text
Pelmeni6.total-ide-hours/
├── history.json          # completed sessions: { version, sessions: [{ id, startedAt, lastSeenAt }] }
├── active/
│   └── <session-id>.json # live window session: { id, startedAt, lastSeenAt, pid }
└── .lock/                # short-lived lock for writing history.json
```

- History writes are guarded by a cross-process lock, so several windows finishing at the same time never lose sessions.
- Files are replaced atomically through a temporary file and `rename`.
- A corrupted `history.json` never breaks the extension: a backup `history.corrupt-*.json` is kept before rewriting it.
- Broken history entries are dropped; duplicates with an `id` are merged by `id`, entries without an `id` by the `start|end|explicitMs` signature.
- To reset statistics manually, close all VS Code windows and delete the `Pelmeni6.total-ide-hours` folder.

## Limitations

- Time is measured by wall clock while a window is open: computer sleep or a locked screen with VS Code running count as IDE time.
- After an abnormal termination, up to ~15 seconds since the last heartbeat are lost; idle time until the next launch is not counted.
- "This session" shows the current window; Total and Completed use the union of intervals across all windows.
- No cross-machine sync, export or charts.
- Virtual workspaces are not supported (a local storage folder is required); untrusted workspaces are supported.
- There are no runtime dependencies — only dev dependencies for building, testing and packaging.

## Development

| Script | Purpose |
| --- | --- |
| `npm run compile` | Compile TypeScript into `out/` |
| `npm run watch` | Incremental compilation |
| `npm test` | Compile and run unit tests (`node --test`) |
| `npm run test:integration` | Integration test in VS Code via `@vscode/test-electron` |
| `npm run package` | Build the VSIX (`vsce package --no-dependencies`) |
| `npm run publish:ovsx` | Publish the built VSIX to Open VSX (`OVSX_PAT` env var) |

Project layout:

- `src/model.ts` — pure module with no VS Code API: normalization, deduplication, interval union, formatting.
- `src/store.ts` — local storage: heartbeat, recovery, locks, atomic writes.
- `src/webview.ts` — panel HTML generation: CSP, escaping, state.
- `src/extension.ts` — activation, Status Bar, Webview View, command, `deactivate()`.
- `media/` — `main.css`, `main.js`, Activity Bar icon.
- `test/` — unit tests and the integration test.

Tests cover formats, units, empty and corrupted history, `NaN`/`Infinity`, negative values, `end < start`, overflow, clocks going backwards, deduplication with and without `id`, equal durations with different `id`s, duplicate active sessions, crash recovery, persistence across activations, overlapping windows and concurrent writes.

To preview themes visually:

```powershell
npm run compile
node scripts/theme-preview.js
```

The script writes light, dark and high-contrast pages into `.preview/`, plus narrow Russian empty-state previews.

## License

MIT — see the `LICENSE` file.
