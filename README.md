# Kallisto

**A local-first interactive whiteboard for Windows — a notebook, a canvas and a desktop in one app.**
No server, no account, no cloud: boards, images and version history stay on your machine.

![Version](https://img.shields.io/github/v/release/DamaskkCode/kallisto?label=version&color=blue)
![License](https://img.shields.io/badge/license-Apache--2.0-green)
![Platform](https://img.shields.io/badge/platform-Windows-lightgrey)

![Kallisto board, dark theme](docs/screenshots/shot_board_dark.png)

## What it is

Kallisto is a desktop application built with Electron that is also a plain local web app:
the same code runs as an installed program and as a site on `http://127.0.0.1:47832`.
Everything lives in IndexedDB and in a `Folders` directory you pick yourself — nothing
is uploaded anywhere.

It grew out of a teacher's everyday work: an infinite canvas with real drawing instruments,
math tools (LaTeX formulas, function graphs, a unit circle) and a notebook-like board manager
with live previews, folders and backups. Whether you lecture, plan a lesson, sketch an idea
or take notes, the board behaves like paper you control — zoom, layer, snapshot, export —
without ever leaving your computer.

## Gallery

| Board manager, dark theme | Board manager, light theme |
| --- | --- |
| ![Board manager, dark theme](docs/screenshots/shot_manager_dark.png) | ![Board manager, light theme](docs/screenshots/shot_manager_light.png) |
| **Board, dark theme** | **Board, light theme** |
| ![Board, dark theme](docs/screenshots/shot_board_dark.png) | ![Board, light theme](docs/screenshots/shot_board_light.png) |

The manager keeps every board as a live miniature of its canvas: surface, theme and content
are rendered into the card, so folders of notes stay recognizable at a glance.

## Features

### Drawing and canvas

- **Infinite canvas** with pan and zoom; document mode with A3/A4/A5 pages; 3D mode.
- **Drawing tools**: pencil, marker and brush with line/shape assist, eraser,
  laser pointer, adjustable color and thickness, solid/dashed/calligraphy/wavy strokes.
- **Shapes and objects**: rectangles, ellipses, triangles, polygons, arrows and
  connectors with labels and smooth routing; 2D shapes, lines and polylines flip
  horizontally and vertically.
- **Text with a handwriting face** (Propysy or the bundled Marck Script), hyphenation,
  snapping to notebook ruling, block fill and outline.
- **Layers**, undo/redo and version snapshots with restore.

### Math

- **LaTeX formulas** (MathLive) placed directly on the board.
- **Function graphs**: several colored curves, a unit circle with angle markers and
  projections, grid overlays.

### Images and media

- **Images** from the clipboard, PNG/JPG files, and embedded YouTube players.

### Organization

- **Board manager**: live previews, folders with sorting and manual drag-and-drop
  order, board sorting, search across folders and boards, archive and folder backups.
- **Export**: PDF (whole board, selection or pages), PNG, and printing.

### Interface

- **Three UI languages** (Ukrainian, English, Russian), dark and light themes,
  interface scaling.
- **Unified hover tooltips** on every control — localized, theme-aware and
  edge-aware.
- **Built-in guide** with live demos, spotlights and a guided tour.

## Data and privacy

- Boards are stored in **IndexedDB** on your machine; the optional `Folders` directory
  keeps JSON backups next to your files.
- No telemetry, no account, no network calls beyond the optional YouTube embeds.
- Uninstalling the app keeps your data: it lives in `%APPDATA%\Kallisto` and in your folder.

## Current version

The version badge above is live: it reads the latest published
[GitHub release](https://github.com/DamaskkCode/kallisto/releases), so it never
needs a manual edit. [`package.json`](package.json) holds the build number that
the installer is compiled with. Release notes for each build live in
[`docs/`](docs/) (Russian and Ukrainian); the board format and storage schema
are documented in [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md).

## Handwriting font

Text objects on the board use a handwritten face. The app resolves it in this
order, so nothing breaks and nothing is lost on a machine without it:

1. **Propysy** installed on the user's system (`local()` in `@font-face`);
2. a local `fonts/Propysy-Regular.otf` (development checkouts only);
3. **Marck Script** (SIL OFL 1.1), which is the face bundled with the app.

The fallback is calibrated automatically: Marck Script is drawn at a larger
font size so its lowercase letters keep Propysy's x-height. Text therefore keeps
the same apparent size and stays on the notebook ruling («Коса лінія» and
«Лінійка») on a machine without Propysy; the board previews in the manager use
the same calibration.

Propysy — «Прописи» from Всеосвіта — is free of charge, but its author asks that
the file itself be shared by link rather than copied
(<https://vseosvita.ua/3.1nep>), so it is not part of the repository or of the
installer. Install it yourself to get the original look back: open the `.otf` in
Windows and click *Install*. See [`fonts/README.md`](fonts/README.md).

## Quick start

```powershell
git clone https://github.com/DamaskkCode/kallisto.git
cd kallisto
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
The installed build ships the same launcher as `Kallisto-Browser.bat` next to
`Kallisto.exe` and adds a “Kallisto Browser” shortcut to the desktop and Start menu.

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
that extract functions from the real source and execute them in `vm`. The default
run covers 29 suites; `tests/` contains 46 suites in total, including the
desktop-only paths that need Electron.

## Project structure

| Path | Purpose |
| --- | --- |
| `index.html`, `app.js`, `app.css` | board: canvas, tools, rendering |
| `manager.html`, `manager.js`, `manager.css` | board manager, sorting, search, previews |
| `storage.js`, `local-backup-core.js` | IndexedDB, snapshots, folder backups |
| `i18n.js`, `i18n-dict.js` | uk/en/ru translations |
| `rail-tooltip.js` | unified UI tooltips for board and manager |
| `board-surface.js`, `surfaces/` | canvas textures and color schemes |
| `help.js`, `help-content.js`, `help/` | built-in guide |
| `electron/` | app shell: window, IPC, files, updates |
| `build/`, `electron-builder.yml` | icons and installer configuration |
| `tools/` | screenshot and asset capture scripts |
| `tests/` | Node test suites |
| `docs/` | technical docs, audits, code map |

## License

Source code and original assets are licensed under the
[Apache License 2.0](LICENSE). Bundled third-party components (MathLive, fonts,
textures) keep their own licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
and [NOTICE](NOTICE). The Kallisto name and logo are trademarks of the author and
are not granted by the license.