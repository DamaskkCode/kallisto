# Contributing

Thanks for your interest in Kallisto. The project is small and has no bundler:
plain HTML, CSS and JavaScript, so changes go straight into the source files.

## Before you start

- Check whether a similar issue already exists.
- For larger changes (a new panel, a change to the board storage format), open an
  issue first — it saves everyone time.

## Local development

```powershell
git clone https://github.com/DamaskkCode/kallisto.git
cd kallisto
npm install
npm run dev      # desktop app
npm test         # required before a pull request
```

Browser mode on Windows: `.\Запустить доску.bat`
(local server on `http://127.0.0.1:47832`; the port is baked into the IndexedDB
origin, do not change it).

## Code requirements

- Follow the style and structure of the surrounding files. No bundlers, no ES
  modules at runtime, no new dependencies without discussion.
- Every user-facing string goes through `i18n-dict.js` (uk/en/ru) — no hardcoded
  UI text in the code.
- Behaviour changes need a test in `tests/`. The whole suite must pass: `npm test`.
- Comments explain **why**, not what. Russian and Ukrainian are fine, like the
  rest of the code.
- The board format and IndexedDB schema (`DB_VERSION`) change only with a
  migration and a dedicated test.

## Commits and pull requests

- One commit — one logical change. Message format:
  `type(area): short description` (`fix(pen): …`, `feat(help): …`, `docs(release): …`).
- In a PR describe what changed, why, and how it was verified (tests and manual
  scenarios); attach screenshots for visual changes.
- CI runs `npm test` and a syntax check — a red PR is not merged.

## Contribution license

By submitting a pull request you agree that your contribution is distributed
under the [Apache License 2.0](LICENSE), like the rest of the project
(section 5 of the license).
