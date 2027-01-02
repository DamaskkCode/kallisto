# Mirvella

**A notebook, a canvas and a blackboard in one window. Your files stay on your PC.**

Mirvella is a local whiteboard for Windows with a notebook-like board manager,
handwriting, math tools and version history. No account and no cloud.

**Version 2.0.1** · Apache-2.0 · Windows

![Mirvella board, dark theme](docs/screenshots/shot_board_dark.png)

## What it is

Mirvella runs as an installed desktop program (Electron) and as a plain local web
app on `http://127.0.0.1:47832`. Boards live in IndexedDB on your machine, and an
optional `Folders` directory keeps JSON backups next to your own files. Nothing is
uploaded anywhere.

It grew out of a teacher's everyday work: an infinite canvas with real drawing
instruments, math tools (LaTeX formulas, function graphs, a unit circle) and a
board manager with live previews, folders and backups.

## Gallery

| Board manager, dark theme | Board manager, light theme |
| --- | --- |
| ![Board manager, dark theme](docs/screenshots/shot_manager_dark.png) | ![Board manager, light theme](docs/screenshots/shot_manager_light.png) |
| **Board, dark theme** | **Board, light theme** |
| ![Board, dark theme](docs/screenshots/shot_board_dark.png) | ![Board, light theme](docs/screenshots/shot_board_light.png) |

Each board card renders the real miniature of its canvas, so folders of notes stay
recognizable at a glance.

## Features

### Drawing and canvas

- Infinite canvas with pan and zoom; document mode with A3/A4/A5 pages; 3D mode.
- Pencil, marker and brush with line/shape assist, eraser, laser pointer,
  adjustable color and thickness, solid and decorative stroke styles.
- Shapes, lines, connectors and curves with labels and smart anchoring;
  2D shapes, lines and polylines flip horizontally and vertically.
- Text with a handwriting face (Propysy or the bundled Marck Script),
  hyphenation, snapping to notebook ruling, block fill and outline.
- Layers, undo/redo and version snapshots with restore.

### Math

- LaTeX formulas (MathLive) placed directly on the board.
- Function graphs with several colored curves, a unit circle with angle markers
  and projections, and grid overlays.

### Images and media

- Images from the clipboard, PNG/JPG files, and embedded YouTube players.

### Organization

- Board manager with live previews, folders with sorting and drag-and-drop order,
  board sorting, search across folders and boards, archive and folder backups.
- Export to PDF (whole board, selection or pages), PNG, and printing.

### Interface

- Three UI languages (Ukrainian, English, Russian), system-following light/dark
  themes, and interface scaling.
- Unified hover tooltips on every control, edge-aware and theme-aware.
- Built-in guide with live demos, spotlights and a guided tour.

## Data and privacy

- Boards are stored in IndexedDB; the optional `Folders` directory keeps JSON
  backups next to your files.
- No telemetry, no account, no network calls beyond the optional YouTube embeds.
- Uninstalling the app keeps your data in `%APPDATA%\Mirvella` and in your folder.
  On first launch after upgrading from Kallisto 1.x, the old `%APPDATA%\Kallisto`
  profile is moved over automatically.

## Current version

Release notes live in [GitHub Releases](https://github.com/DamaskkCode/mirvella/releases).
[`package.json`](package.json) holds the version and build number the installer is
compiled with. The board format and storage schema are documented in
[`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md).

## Handwriting font

Text objects on the board use a handwritten face. The app resolves it in this
order, so nothing breaks and nothing is lost on a machine without it:

1. **Propysy** installed on the user's system (`local()` in `@font-face`);
2. a local `fonts/Propysy-Regular.otf` (development checkouts only);
3. **Marck Script** (SIL OFL 1.1), the face bundled with the app.

The fallback is calibrated automatically: Marck Script is drawn at a larger font
size so its lowercase letters keep Propysy's x-height. Board previews in the
manager use the same calibration.

Propysy («Прописи» from Всеосвіта) is free of charge, but its author asks that the
file be shared by link rather than copied (<https://vseosvita.ua/3.1nep>), so it
is not part of the repository or of the installer. Install it yourself to get the
original look back: open the `.otf` in Windows and click *Install*. See
[`fonts/README.md`](fonts/README.md).

## Quick start

```powershell
git clone https://github.com/DamaskkCode/mirvella.git
cd mirvella
npm install
npm run dev        # run the desktop app
```

Browser-only mode (Windows, no Electron install):

```powershell
.\start.bat
```

The script starts two local servers (`app-server.ps1` for the app, `server.ps1`
for the YouTube player) and opens `http://127.0.0.1:47832/manager.html`.
Port `47832` must not change: IndexedDB and localStorage are bound to that origin.
The installed build ships the same launcher as `Mirvella-Browser.bat` next to
`Mirvella.exe` and adds a “Mirvella Browser” shortcut to the desktop and Start menu.

## Build

```powershell
npm run dist       # NSIS installer into dist/
npm run dist:dir   # unpacked build, no installer
```

## Tests

```powershell
npm test
```

Tests need no browser and no installed dependencies: they are plain Node scripts
that extract functions from the real source and execute them in `vm`. `npm test`
runs 48 suites; `tests/` contains 65 suites in total, including desktop paths
that need Electron.

## Project structure

| Path | Purpose |
| --- | --- |
| `index.html`, `app.js`, `app.css` | board: canvas, tools, rendering |
| `manager.html`, `manager.js`, `manager.css` | board manager, sorting, search, previews |
| `chrome.css`, `chrome.js`, `about.js`, `theme.js` | window chrome, About, themes |
| `storage.js`, `local-backup-core.js` | IndexedDB, snapshots, folder backups |
| `i18n.js`, `i18n-dict.js` | uk/en/ru translations |
| `rail-tooltip.js` | unified UI tooltips for board and manager |
| `board-surface.js`, `surfaces/` | canvas textures and color schemes |
| `help.js`, `help-content.js`, `help/` | built-in guide |
| `electron/` | app shell: window, IPC, files, updates |
| `build/`, `electron-builder.yml` | Mirvella icon, installer art and configuration |
| `tools/` | screenshot and asset capture scripts |
| `tests/` | Node test suites |
| `docs/` | release notes, publishing checklist, code map |

## License

Source code and original assets are licensed under the
[Apache License 2.0](LICENSE). Bundled third-party components (MathLive, fonts,
textures) keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
and [NOTICE](NOTICE). The Mirvella name and logo are trademarks of the author and
are not granted by the license.
