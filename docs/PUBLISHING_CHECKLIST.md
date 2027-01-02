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
- [x] **Propysy font** — resolved. The author of the face asks not to hand out the
      file but a link to the download page (<https://vseosvita.ua/3.1nep>), so
      `fonts/Propysy-Regular.otf` is git-ignored and excluded from the installer
      (`electron-builder.yml`). `app.css` / `manager.css` resolve the handwriting
      family in this order: a copy installed on the user's system (`local()`),
      a local `fonts/Propysy-Regular.otf`, then the bundled **Marck Script**
      (SIL OFL 1.1). Verified on Electron in all three states: with the font
      installed, without it but with the file present, and without either.
- [x] **Repository weight** — `surfaces/src/` (~21 MB of raw images) is git-ignored
      and kept out of the public copy; the runtime tiles `surfaces/*.jpg` stay.
- [x] Release `v1.1.7` published with the installer, and the social preview
      (1280×640) uploaded in the repository settings.
- [x] Release `v1.1.8` published with the installer, blockmap and `.sha256`
      sidecar. Rebuilt on 12.12.2026 with the handwriting-fallback fix and the
      assets replaced: `Kallisto-Setup-1.1.8.exe` is 129 157 102 bytes,
      SHA-256 `6ed1daa410f1b4c6415bad91ff146d60cd71a9bedbc290270fe771e248b82476`
      (`dist/latest.yml` matches).
- [x] Release `v1.1.9` published on 12.12.2026 with the installer, blockmap
      and `.sha256` sidecar: `Kallisto-Setup-1.1.9.exe` is 129 157 832 bytes,
      SHA-256 `1f83e54c374b59306e6b6059245d9dca0be4628948899af2b52beb87ee84357d`
      (`dist/latest.yml` matches). The release form was published through the
      browser; the 123 MB installer exceeded the browse upload limit (50 MB per
      call), so it was attached through the GitHub upload endpoint
      (`tools/upload-release-asset.js`).
- [x] Release `v1.1.10` published on 12.12.2026 with the installer, blockmap
      and `.sha256` sidecar: `Kallisto-Setup-1.1.10.exe` is 129 158 626 bytes,
      SHA-256 `cc17c3bcca4b9f60a9ce374f311f609d92469a6deb548e6da381555c09055c27`
      (`dist/latest.yml` matches). One-click self-update: a single click on
      «Скачать и установить» chains download → silent install (`--updated /S
      --force-run`, plus `/D=<app dir>` so the folder the app runs from is
      updated in place) → app restart. Also fixed the `available` bug in
      `updates:check` (version array compared as `"1,1,9"` never parsed, so
      «new version» never appeared). All three assets were attached through
      the GitHub upload endpoint (`tools/upload-release-asset.js`, now
      version-driven and uploading every `dist` asset of a release).
- [x] Release `v1.1.11` published on 13.12.2026: the in-app update download
      never started in 1.1.10 (progress stuck at 0 %) because `downloadFile`
      passed `maxRedirects: 0` to `httpsGet`, which then rejected GitHub's
      mandatory 302 instead of returning it to the caller. `httpsGet` got a
      `returnRedirects` mode; `downloadFile` walks the chain itself, keeps the
      redirect limit and sends the bearer token only to the original host
      (the signed asset host rejects a second auth mechanism). Covered by
      network-free tests with an injected `get` (302 → 200, file, progress,
      token scope, redirect limit). `Kallisto-Setup-1.1.11.exe` is
      129 158 759 bytes, SHA-256
      `8138ea4c6620db38ebd33db86083ad40f38e36a01c4450087fb9177792267276`.
- [x] Release `v1.2.0` published on 16.12.2026: a feature release — unified
      hover tooltips for the whole interface (`rail-tooltip.js`, new
      `tests/rail-tooltip.test.js` in `npm test`), pen-style thickness for 2D
      shapes and lines, horizontal/vertical flip of 2D objects, manager
      folder/board sorting and search across folders and boards, the fill
      checkerboard indicator, the Esc close priority and the drawing-tool
      colour reset on board entry. `Kallisto-Setup-1.2.0.exe` is
      129 165 489 bytes, SHA-256
      `523874cd9264b3767810008d74d41c887a3b1fb45e7ea9cbf437b9c48db9c5ec`
      (`dist/latest.yml` matches).
- [x] Release `v1.2.1` published on 18.12.2026: connector auto-anchor,
      brush pressure with speed fallback, group transforms, snapping and
      alignment guides, the curve tool, the new shape catalog with text
      inside shapes, the line-group flyout and the help rebuilt for the
      1.2.1 interface. `Kallisto-Setup-1.2.1.exe` is
      128 845 521 bytes, SHA-256
      `ee63db830daf8575cb4b17cc6f5eacc41416a990e2c7dc8cbe3e5a623aef9ae1`
      (`dist/latest.yml` matches); all three assets were attached through
      the GitHub upload endpoint (`tools/upload-release-asset.js`).
- [x] Release `v1.2.1` **rebuilt (build 2) on 19.12.2026**: fixed the colour
      swap arrow in Select mode for the selected line/shape/connector/curve
      and added per-board tool settings (text mode, size, line style, shape
      options, connector, emoji, laser, last tool) stored in each board's
      `toolSettings`. `package.json` now carries `"kallistoBuild": 2`, the
      updater compares release build markers (`<!-- kallisto-build:2 -->`)
      for same-version rebuilds, and the `.sha256` was regenerated.
      `Kallisto-Setup-1.2.1.exe` is 128 847 128 bytes, SHA-256
      `f9f4b34b8ff9fd372d97b600ecee4bb0b546c377c89538032391e3a3c36530d4`
      (`dist/latest.yml` matches). The `v1.2.1` assets and description were
      replaced, and a temporary `v1.2.2-update-bridge` release carries the
      same build-2 installer with `<!-- kallisto-version:1.2.1 -->` so
      installations of the original 1.2.1 (build 1) can update to the fixed
      1.2.1 in place; the bridge tag does not block a future real `v1.2.2`.
- [x] Release `v1.2.2` published on 24.12.2026: multi-selection with an
      oriented group frame, the «Rotation angle» field and common parameters
      for the selection; stroke shape invariance across the zoom preview, the
      exact cache and thinning (quantised-input smoothing, canonical render
      route `strokeRenderRoute`); plus the 23.12 fixes (board view preview on
      exit, per-board tool-settings policy, real n-th roots).
      `Kallisto-Setup-1.2.2.exe` is 128 869 659 bytes, SHA-256
      `6c63073fb9c6252b57493e51d5bbb156df05a811edf6e1cffa69ea566dcfef49`
      (`dist/latest.yml` matches); all three assets were attached through the
      GitHub upload endpoint (`tools/upload-release-asset.js`), and the tag
      `v1.2.2` was created on the public mirror HEAD (8fa8fd0).
      `kallistoBuild` was reset to 1 for the new version.
- [x] Release `v1.2.4` published on 29.12.2026: the new-version window on
      launch (browser and Electron) with the GitHub release notes, the
      **Auto-update on launch** switch in About (off by default) that downloads,
      verifies the checksum, installs silently and restarts, the browser launcher
      (`Kallisto-Browser.bat` + «Kallisto Browser» shortcuts) in the installer,
      tile cache R1 on by default (8K×2 auto-guard, R2 worker resource cleanup),
      light-theme polish for dialogs/About/updates and uk/en/ru localization of
      the update flow with locale-aware numbers.
      `Kallisto-Setup-1.2.4.exe` is 129 444 210 bytes, SHA-256
      `db7e269efc36ee661b9e39579e252549c42f18d61e72858acca20a489f86e8b0`
      (`dist/latest.yml` matches); the release carries the
      `<!-- kallisto-version:1.2.4 -->` / `<!-- kallisto-build:1 -->` markers
      and all three assets were attached through the GitHub upload endpoint
      (`tools/upload-release-asset.js`). Verified by a real helper run from an
      installed copy: download from GitHub → `.sha256` → silent install →
      restart (`downloading → verifying → installing → restarting → done`).
- [x] Release `v1.2.5` published on 30.12.2026: brush type selection for the
      Brush tool and for multi-selection (dense/broad, thin/grainy, wide/even,
      soft/blurry presets; tinted grain texture, layered soft rendering,
      time-based smoothing, width taper, nib-angle grain; per-board storage),
      commit-time post-correction (Gaussian smoothing + pressure-aware RDP +
      exit flick with tipMin), six line styles (solid, wavy, calligraphy,
      dotted, dashed, dash-dot) with `Shift+X` cycling and per-board storage,
      split Line/Graph tool buttons, canvas-cursor refresh (SVG cursors per
      brush type/style/colour, eraser and eyedropper cursors, colour sampling
      loupe with HEX), stroke-fidelity fixes (thick/soft strokes no longer
      clipped in previews/export/cache; dirty bounds cover width and
      softness; polyline closes near its start) and rendering fixes (stale
      zoom-preview flash after a move removed; drag residuals and partially
      painted selections removed via the per-gesture dirty-union cache flush).
      `Kallisto-Setup-1.2.5.exe` is 129 461 608 bytes, SHA-256
      `a66c65648d8351ff2dfd3ded786de5624787a5442acbf1842c1320d366bfaea6`
      (`dist/latest.yml` matches); the release carries the
      `<!-- kallisto-version:1.2.5 -->` / `<!-- kallisto-build:1 -->` markers
      and all three assets were attached through the GitHub upload endpoint
      (`tools/upload-release-asset.js`); the tag `v1.2.5` was created on the
      public mirror commit `1f9f3ea`.
- [x] Release `v1.2.5` **rebuilt (build 2) on 31.12.2026**: post-release fixes —
      readable Brush cursor on light and dark boards (thin 0.8 outline, steel
      instead of near-white parts; dark-grid sheet added), redo preserved after
      empty gestures (zero-length line, connector without drag, cancelled
      arc/polyline), `brushType` no longer applies to geometric node curves, and
      the Graph menu caret toggles the menu / clicks inside no longer dismiss
      it. `package.json` carries `"kallistoBuild": 2`; `Kallisto-Setup-1.2.5.exe`
      is 129 462 339 bytes, SHA-256
      `d3a48e26ca7ba9a85e3b7fc57d8dc495065afe5b8141e520d0f631084651b870`
      (`dist/latest.yml` matches). The `v1.2.5` release description and all
      three assets were replaced through the GitHub API, markers are
      `<!-- kallisto-version:1.2.5 -->` / `<!-- kallisto-build:2 -->`, and the
      `v1.2.5` tag was moved to the public mirror build-2 commit `0b3241f`.
      Verified from the public API: `releases/latest` returns build 2,
      `isUpdateAvailable('1.2.5','1.2.5',2,1)` is true, and the packaged build
      reports `currentBuild: 2` with `available: false`.
- [x] Repository switched Private → Public (12.12.2026) via the GitHub
      settings UI; the social preview (1280×640) is uploaded and
      `releases/latest` answers anonymously, so the auto-update needs no
      token for end users.
- [x] README shows a plain version/license line instead of shields.io badges
      (design audit, 02.01.2027).
- [x] Release `v2.0.0` build 2 (Mirvella rebrand): `Mirvella-Setup-2.0.0.exe`
      is 129 026 275 bytes, SHA-256
      `bf7458107b346bab5741ba8871a5d12c517ee3a6e4cca12df83df8b02c868625`
      (`dist/latest.yml` matches, packed `package.json` reports build 2);
      `.sha256` sidecar updated. Verified before publishing: silent
      install/uninstall and shortcuts, `win-unpacked` smoke, update 1.2.5 →
      2.0.0 build 2 over the same folder, profile migration
      `%APPDATA%\Kallisto` → `%APPDATA%\Mirvella` (marker and settings kept),
      `MirvellaHost.info().version = 2.0.0`, local browser server
      `/api/version` → `{version:"2.0.0", build:2, installed:false}`.
      GitHub repository renamed to `DamaskkCode/mirvella`; tag `v2.0.0`,
      release assets and update API checked after publishing. Published
      02.01.2027: `releases/latest` → `v2.0.0` («Mirvella 2.0.0 (build 2)»),
      markers `mirvella-version:2.0.0` / `mirvella-build:2`, both update paths
      (`update-core.js` and `electron/updates.js`) treat `2.0.0` build 1 as
      updateable and build 2 as current; downloaded installer SHA-256 matches
      `bf7458107b346bab5741ba8871a5d12c517ee3a6e4cca12df83df8b02c868625`;
      tag `v2.0.0` → `a050683`.

- [x] Release `v2.0.1` published (03.01.2027): bug-fix release for 2.0.0 —
      graph expression legend placement on rotated/zoomed graphs, tight
      visible-ink text selection/rotation bounds, inline editor caret/font
      metrics for Propysy and Marck Script, brush assistants preserving the
      selected brush type/stroke style, live graph formula preview while
      typing, and select-mode toolbar button fit.
      `Mirvella-Setup-2.0.1.exe` is 129 029 060 bytes, SHA-256
      `434eed12e6bcaf2a5b8fccd066f76f292c3e2e16b3ac3adbd2279aab12025814`
      (`dist/latest.yml` matches, `.sha256` sidecar uploaded); `package.json`
      reports version `2.0.1`, build `1`. `npm test` passed, `win-unpacked`
      smoke reports `MirvellaHost.info().version = 2.0.1`. Release id 507448343
      «Mirvella 2.0.1», markers `mirvella-version:2.0.1` /
      `mirvella-build:1`, 5 assets (see legacy alias below); tag `v2.0.1` →
      `0694e3f`. `releases/latest` checked via the public API: updater treats
      2.0.0 build 2 as updateable and 2.0.1 build 1 as current, installer asset
      SHA-256 matches.
      **Kallisto 1.2.5 update compatibility (03.01.2027):** 1.2.5 desktop
      rejected `Mirvella-Setup-*.exe` because its updater validates
      `^Kallisto-Setup-\d+(?:\.\d+)*\.exe$` and downloads `<asset>.sha256`.
      The release now also carries the same installer as
      `Kallisto-Setup-2.0.1.exe` + `.sha256`; `tools/upload-release-asset.js`
      creates and uploads this legacy alias automatically for future releases.
      Verified against the real 1.2.5 `electron/updates.js`: picks the legacy
      asset, downloads 129 029 060 bytes, verifies SHA-256
      `434eed12…25814`, `isInstallerInDir` true. 1.2.5 browser mode still
      cannot auto-update because its local server pins the pre-rename
      `DamaskkCode/kallisto` download URL; manual installer run is required.

## Needs the author's decision

- [ ] **Texture provenance** — confirm that `surfaces/src/*` and `surfaces/*.jpg`
      are own or generated assets, and record that in `THIRD_PARTY_NOTICES.md`.
- [ ] **Trademark** — check that the name Mirvella is free in your field; add a
      `TRADEMARK.md` if needed.
- [x] **Brand vs folder name** — `package.json` is now `mirvella`
      (`productName: Mirvella`); `appId: app.kallisto.board` and the origin
      `app://kallisto` are kept on purpose for auto-update and IndexedDB
      compatibility with 1.2.5 (decision recorded in the local design archive).
- [x] **Internal documents** — resolved (03.01.2027): internal specs and audits
      (`KALLISTO_*.md`, `AUDIT_*.md`, design audits and plans) moved out of the
      public repository into the local gitignored `.opencode/notes/archive/`;
      `docs/` keeps only release notes, the publishing checklist, the code map
      and interface screenshots.

## Optional

- [ ] Add `CHANGELOG.md` (currently history lives in commits and `docs/`).
- [ ] Ship the Propysy file alongside the release, e.g. as a GitHub release asset,
      if you would rather not rely on the author's download link.
