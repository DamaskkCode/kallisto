# Kallisto

**Локальная интерактивная доска для Windows: тетрадь, холст и рабочий стол в одном приложении.**
Без сервера, без аккаунта, без облака — все доски, изображения и история версий хранятся только на вашем компьютере.

![Доска Kallisto, тёмная тема](docs/screenshots/shot_board_dark.png)

[Русский](#русский) · [Українська](#українська) · [English](#english)

---

## Русский

### Что это

Kallisto — это настольное приложение (Electron) и одновременно обычная веб‑страница:
один и тот же код работает и как установленная программа, и как локальный сайт
на `http://127.0.0.1:47832`. Все данные лежат в IndexedDB браузера и в папке
`Folders`, которую вы выбираете сами.

### Возможности

- **Бесконечный холст** с панорамированием и масштабом, 2D‑ и 3D‑режимы.
- **Инструменты рисования**: карандаш, маркер, кисть с помощниками «Линии» и «Фигуры»,
  ластик, лазерная указка, толщина и цвет пера.
- **Фигуры и текст**: прямоугольники, эллипсы, стрелки, коннекторы; текст с
  рукописным шрифтом Propysy, переносом по складам, заливкой и обводкой блока.
- **Формулы LaTeX** (MathLive) прямо на доске.
- **Графики функций**: 2D‑ и 3D‑поверхности, единичная окружность, разметка сетки.
- **Картинки и видео**: вставка из буфера, PNG/JPG, YouTube‑плеер внутри доски.
- **Слои, отмена/повтор, снимки версий** и восстановление предыдущего состояния доски.
- **Экспорт**: PDF (доска, выделение, страницы), PNG и печать.
- **Менеджер досок**: превью, папки, поиск, архивирование, резервные копии в папку.
- **Три языка** (украинский, английский, русский), тёмная и светлая темы,
  масштаб интерфейса.
- **Встроенное руководство** с живыми демонстрациями, подсказками и экскурсией.

| Менеджер досок | Светлая тема |
| --- | --- |
| ![Менеджер досок](docs/screenshots/shot_manager_dark.png) | ![Светлая тема](docs/screenshots/shot_board_light.png) |

### Быстрый старт

```powershell
git clone https://github.com/DamaskkCode/kallisto.git
cd kallisto
npm install
npm run dev        # запуск настольного приложения
```

Без установки Electron (только браузер, Windows):

```powershell
.\Запустить доску.bat
```

Скрипт поднимает два локальных сервера (`app-server.ps1` — приложение,
`server.ps1` — плеер YouTube) и открывает `http://127.0.0.1:47832/manager.html`.
Порт `47832` менять нельзя: к нему привязаны IndexedDB и localStorage.

### Сборка установщика

```powershell
npm run dist       # NSIS-установщик в dist/
npm run dist:dir   # распакованная сборка без установщика
```

### Тесты

```powershell
npm test
```

Тесты не требуют браузера и внешних зависимостей: это обычные Node‑скрипты,
которые вырезают функции из рабочего кода и проверяют их в `vm`.

### Структура проекта

| Путь | Назначение |
| --- | --- |
| `index.html`, `app.js`, `app.css` | доска: холст, инструменты, рендер |
| `manager.html`, `manager.js`, `manager.css` | менеджер досок, поиск, превью |
| `storage.js`, `local-backup-core.js` | IndexedDB, снимки версий, резервные копии |
| `i18n.js`, `i18n-dict.js` | переводы uk/en/ru |
| `board-surface.js`, `surfaces/` | текстуры полотна и цветовые схемы |
| `help.js`, `help-content.js`, `help/` | встроенное руководство |
| `electron/` | оболочка приложения: окно, IPC, файлы, обновления |
| `build/`, `electron-builder.yml` | иконки и конфигурация установщика |
| `tests/` | 41 набор тестов на Node |
| `docs/` | техническая документация, аудит, карта кода |

Подробная карта кода — [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md).

### Лицензия

Код и оригинальные материалы проекта распространяются по
[Apache License 2.0](LICENSE). Сторонние компоненты (MathLive, шрифты, текстуры)
описаны в [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) и сохраняют свои лицензии.
Название и логотип Kallisto — товарные знаки автора; лицензия не даёт права
использовать их в названиях форков.

---

## Українська

**Kallisto** — локальна інтерактивна дошка для Windows: зошит, полотно й робочий
стіл в одній програмі. Без сервера, без акаунта, без хмари: усі дошки, зображення
та історія версій зберігаються лише на вашому комп'ютері.

- Нескінченне полотно, 2D/3D, пера, маркери, фігури, текст рукописним шрифтом.
- Формули LaTeX (MathLive), графіки функцій, одиничне коло, зображення й відео.
- Шари, скасування, знімки версій, експорт у PDF/PNG, друк.
- Менеджер дошок із прев'ю, пошуком, архівуванням і резервними копіями в теку.
- Українська, англійська та російська мови, темна й світла теми, масштаб інтерфейсу.

```powershell
npm install
npm run dev
npm test
```

Деталі — у [README вище](#русский) та [`docs/`](docs/).

---

## English

**Kallisto** is a local-first interactive whiteboard for Windows — a notebook,
a canvas and a desktop in one app. No server, no account, no cloud: boards,
images and version history stay on your machine in IndexedDB and a folder you pick.

Highlights: infinite canvas with 2D/3D modes, pen/marker/brush with line and shape
assist, shapes, text with a handwriting font, LaTeX formulas (MathLive), function
plots, unit circle, images, embedded YouTube player, layers, undo/redo, version
snapshots, PDF/PNG export and print, a board manager with previews, search,
archive and folder backups, three UI languages, dark/light themes and interface
scaling.

```powershell
npm install
npm run dev     # desktop app (Electron)
npm test        # 41 Node test suites, no browser needed
npm run dist    # Windows NSIS installer into dist/
```

### License

Source code and original assets are licensed under the
[Apache License 2.0](LICENSE). Bundled third-party components keep their own
licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The Kallisto
name and logo are trademarks of the author and are not granted by the license.
