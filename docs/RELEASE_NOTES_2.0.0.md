# Mirvella 2.0.0 (build 2)

Mirvella is a local whiteboard for Windows: a board manager with live previews,
an infinite canvas with drawing and math tools, and optional folder backups.
No account and no cloud.

## Download & install

- Installer: `Mirvella-Setup-2.0.0.exe` (Windows x64, NSIS, per-user; no admin
  rights required), 129 026 275 bytes.
- SHA-256: `bf7458107b346bab5741ba8871a5d12c517ee3a6e4cca12df83df8b02c868625`
  (published next to the installer as `Mirvella-Setup-2.0.0.exe.sha256`).

## What's changed in 2.0.0

- Renamed from Kallisto to Mirvella, with a new flat mark and a new app icon.
- New "paper and graphite" interface palette with a burnt ochre accent.
- The light and dark interface theme now follows the system by default.
- Interface icons are drawn as SVG instead of emoji and text glyphs.
- Neutral board theme: a white or black canvas with a matching black or white
  grid, independent of the interface theme.
- The About dialog shows a large version number and a live update status.
- A welcome panel with three ready-to-use board scenarios: Lesson (A4),
  Lecture, Sketch.
- Updated built-in guide with new screenshots and demos.
- Updates are checked on launch, and every update state (check, download,
  verify, install) shares one consistent interface.
- Interface polish in build 2: more air in the interface-scale panel, flat
  scrollbars and thickness slider, 12 px minimum captions, warm graphite
  cursors, consistent update states, and fixed translations of the back button.
- The data profile moves from `%APPDATA%\Kallisto` to `%APPDATA%\Mirvella`
  automatically; boards, folders and settings are preserved.

## Updating from 1.2.x

- Open About and choose Check for updates, or run the 2.0.0 installer over the
  existing installation.
- On first launch the old `%APPDATA%\Kallisto` profile is moved over
  automatically, so your boards and settings stay in place.

<!-- mirvella-version:2.0.0 -->
<!-- mirvella-build:2 -->