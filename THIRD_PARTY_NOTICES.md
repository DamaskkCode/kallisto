# Third-party notices

Kallisto itself is licensed under the Apache License 2.0 (see `LICENSE`).
The components below are **not** covered by that license. They are included
as-is and remain under the terms listed here. Full license texts ship next to
each component.

## 1. MathLive — MIT License

- Files: `vendor/mathlive/mathlive.min.js`, `vendor/mathlive/mathlive-fonts.css`
- Project: <https://mathlive.io> · <https://github.com/arnog/mathlive>
- Copyright (c) 2017 - present Arno Gourdol. All rights reserved.
- License text: `vendor/mathlive/LICENSE.txt`

MathLive renders the LaTeX formula editor on the board. The bundled KaTeX web
fonts (`vendor/mathlive/fonts/KaTeX_*.woff2`) belong to the KaTeX project and are
distributed under the SIL Open Font License 1.1.

## 2. Fonts

All fonts ship locally in `fonts/`; the app never uses Google Fonts or a CDN at
runtime.

| Family | Files | License | Attribution |
| --- | --- | --- | --- |
| e-Ukraine | `e-Ukraine-Regular/Medium/Bold.woff2` | CC BY 4.0 | Fedoriv Agency for the Ministry of Digital Transformation of Ukraine, 2019 — <https://thedigital.gov.ua/fonts> |
| Inter | `inter-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | Rasmus Andersson — <https://rsms.me/inter/> |
| Golos Text | `golos-text-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | ParaType (Alexandra Korolkova, Vitaly Kuzmin) — <https://fonts.google.com/specimen/Golos+Text> |
| JetBrains Mono | `jetbrains-mono-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | JetBrains — <https://www.jetbrains.com/lp/mono/> |
| Marck Script | `MarckScript-Regular.ttf` | SIL OFL 1.1 | Denis Masharov, Marck Fogel, 2011 — <https://fonts.google.com/specimen/Marck+Script> |
| Propysy | `Propysy-Regular.otf` — **not redistributed** | free, link instead of file | Vseosvita, 2022 — <https://vseosvita.ua/3.1nep> |

- SIL Open Font License 1.1 full text: `fonts/OFL.txt`.
- e-Ukraine is used under CC BY 4.0; the attribution above and `fonts/README.md`
  are the required credit.
- Marck Script keeps its reserved font name: the file is redistributed unmodified,
  under its own name, as the OFL permits.
- **Propysy note:** the handwritten face used for handwriting objects on the board
  is *not* part of this repository or of the installer. It is free of charge, but
  its author asks to share a link to the download page instead of the file
  (<https://vseosvita.ua/3.1nep>). The `@font-face` rules in `app.css` and
  `manager.css` therefore try, in order: a copy installed on the user's system,
  a local `fonts/Propysy-Regular.otf`, and finally the bundled Marck Script.
  `docs/PUBLISHING_CHECKLIST.md` records this decision.

## 3. Application icons and screenshots

- `build/icon.png`, `build/icon.ico` — original artwork of the project.
- `docs/screenshots/*.png`, `help/*.png` — screenshots of the application,
  original work.

## 4. Board surface textures

- `surfaces/*.jpg` (runtime tiles) — original assets of the project, provenance
  is documented in `docs/PUBLISHING_CHECKLIST.md`.
- `surfaces/src/*` (the raw source images, ~21 MB) are **not** part of the
  repository: they are needed only to rebuild the tiles with
  `build/make-surfaces.js`, while their own licensing is unconfirmed. Drop your
  sources into `surfaces/src/` to regenerate.

## 5. Development dependencies (not redistributed)

`electron`, `electron-builder` and their transitive dependencies are used for
building only and are **not** part of the distributed application. They are
listed in `package-lock.json` with their own licenses.
