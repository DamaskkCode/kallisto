# Publishing checklist

Status of each item before the first public push.

## Done

- [x] `LICENSE` — Apache 2.0 (Copyright 2026 DamaskkCode).
- [x] `NOTICE` — required by Apache 2.0.
- [x] `THIRD_PARTY_NOTICES.md` — MathLive, fonts, e-Ukraine attribution (CC BY 4.0).
- [x] `README.md` — overview, screenshots, quick start, build, tests, structure, license.
- [x] `package.json` → `"license": "Apache-2.0"`, plus `repository`, `homepage`, `bugs`.
- [x] `.gitignore` — `node_modules`, `dist`, `Folders`, archives.
- [x] No secrets in the repository (checked across all tracked files).
- [x] All text files are UTF-8; line endings are pinned in `.gitattributes`.
- [x] Tests resolve paths relatively (`path.join(__dirname, '..')`), so a fresh
      clone on any machine — including CI — runs them.
- [x] CI runs `npm test` and `node --check` on Node 20/22/24.

## Needs the author's decision

- [ ] **Propysy font** (`fonts/Propysy-Regular.otf`) — no license file and the
      redistribution terms are unknown. Options: find the original license,
      replace it with a free handwritten face (for example Caveat, OFL), or keep
      the file out of the public repository. Do not publish until this is settled.
- [ ] **Texture provenance** — confirm that `surfaces/src/*` and `surfaces/*.jpg`
      are own or generated assets, and record that in `THIRD_PARTY_NOTICES.md`.
- [ ] **Trademark** — check that the name Kallisto is free in your field; add a
      `TRADEMARK.md` if needed.
- [ ] **Brand vs folder name** — `package.json` is `kallisto`, while the code and
      older notes say “Whiteboard”; decide whether both names stay.
- [ ] **Internal documents** (`docs/KALLISTO_TZ.md`, `docs/AUDIT_*.md`,
      `docs/KALLISTO_HELP_TZ.md`) — keep public or move to a private repository?
      They are written in Russian.

## Optional

- [ ] Shrink the repository: `surfaces/src/` is 25 MB of source images that are
      not needed at runtime. Could move to Git LFS or drop from the public copy.
- [ ] Add `CHANGELOG.md` (currently history lives in commits and `docs/`).
- [ ] Enable GitHub Releases and attach `Kallisto-Setup-*.exe` from `npm run dist`.
- [ ] Add a social preview image (1280×640) in repository settings.
