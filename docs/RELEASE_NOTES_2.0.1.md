# Mirvella 2.0.1

Bug-fix release for Mirvella 2.0.0: canvas text, graph and brush-assistant
fixes, plus small toolbar polish.

## Download & install

- Installer: `Mirvella-Setup-2.0.1.exe` (Windows x64, NSIS, per-user; no admin
  rights required), 129 029 060 bytes.
- SHA-256: `434eed12e6bcaf2a5b8fccd066f76f292c3e2e16b3ac3adbd2279aab12025814`
  (published next to the installer as `Mirvella-Setup-2.0.1.exe.sha256`).

## What's changed in 2.0.1

- Graph expression legend now stays inside the graph when the graph is rotated
  or zoomed, keeping a constant 5 px screen inset.
- Text selection and rotation frame now hugs the visible ink instead of the
  full text layout box, so empty padding no longer catches clicks or looks
  like part of the selection.
- The inline text editor caret and text no longer jump or grow huge with the
  Propysy and Marck Script handwriting fonts.
- The "Lines" and "Shapes" brush assistants now keep the selected brush type
  and stroke style: results are rendered with the current brush preset instead
  of turning into plain brush or geometry strokes.
- Graph formula preview updates on the canvas immediately while typing, without
  waiting for an extra click on the graph.
- Select-mode buttons in the toolbar no longer touch the toolbar edge.

## Updating from Kallisto 1.2.5

- The built-in updater in Kallisto 1.2.5 (desktop) works with this release:
  the same installer is also published as `Kallisto-Setup-2.0.1.exe` with a
  matching `.sha256` sidecar, because the 1.2.5 updater only accepts that
  filename.
- If you use the browser launcher (`Kallisto-Browser.bat`), download
  `Mirvella-Setup-2.0.1.exe` from this page and run it over the existing
  installation.

## Updating from 2.0.0

- Open About and choose Check for updates, or run the 2.0.1 installer over the
  existing installation. Boards, folders and settings are kept in place.

<!-- mirvella-version:2.0.1 -->
<!-- mirvella-build:1 -->
