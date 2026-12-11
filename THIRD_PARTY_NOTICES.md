# Third-party notices

Kallisto itself is licensed under the Apache License 2.0 (see `LICENSE`).
The components below are **not** covered by that license. They are included
as-is and remain under the terms listed here. Full license texts are shipped
next to each component.

## 1. MathLive — MIT License

- Files: `vendor/mathlive/mathlive.min.js`, `vendor/mathlive/mathlive-fonts.css`
- Project: <https://mathlive.io> · <https://github.com/arnog/mathlive>
- Copyright (c) 2017 - present Arno Gourdol. All rights reserved.
- License text: `vendor/mathlive/LICENSE.txt`

MathLive renders the LaTeX formula editor on the board. The bundled KaTeX
web fonts (`vendor/mathlive/fonts/KaTeX_*.woff2`) are part of the KaTeX
project and are distributed under the SIL Open Font License 1.1.

## 2. Fonts

All fonts are shipped locally in `fonts/`; the app does not use Google Fonts
or any CDN at runtime.

| Family | Files | License | Attribution |
| --- | --- | --- | --- |
| e-Ukraine | `e-Ukraine-Regular/Medium/Bold.woff2` | CC BY 4.0 | Fedoriv Agency for the Ministry of Digital Transformation of Ukraine, 2019 — <https://thedigital.gov.ua/fonts> |
| Inter | `inter-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | Rasmus Andersson — <https://rsms.me/inter/> |
| Golos Text | `golos-text-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | ParaType (Alexandra Korolkova, Vitaly Kuzmin) — <https://fonts.google.com/specimen/Golos+Text> |
| JetBrains Mono | `jetbrains-mono-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 | JetBrains — <https://www.jetbrains.com/lp/mono/> |
| Propysy | `Propysy-Regular.otf` | see note below | — |

- SIL Open Font License 1.1 full text: `fonts/OFL.txt`.
- e-Ukraine is used under CC BY 4.0; the attribution above and `fonts/README.md`
  are the required credit.
- **Propysy note:** the handwritten face has no license file in this repository.
  Until its redistribution terms are confirmed, treat it as “all rights
  reserved” and do not reuse it outside this project. See
  `docs/PUBLISHING_CHECKLIST.md`.

## 3. Application icons and screenshots

- `build/icon.png`, `build/icon.ico` — original artwork of the project.
- `shot_*.png`, `help/*.png` — screenshots of the application, original work.

## 4. Board surface textures

- `surfaces/*.jpg` (runtime tiles) and `surfaces/src/*` (source images) —
  original assets of the project. Provenance is documented in
  `docs/PUBLISHING_CHECKLIST.md` before any public release.

## 5. Development dependencies (not redistributed)

`electron`, `electron-builder` and their transitive dependencies are used for
building only and are **not** part of the distributed application sources.
They are listed in `package-lock.json` with their own licenses.
