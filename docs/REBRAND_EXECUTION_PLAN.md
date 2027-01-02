# План ребренда Mirvella и исправления дизайн-аудита

Дата: 02.01.2027
Основание: `docs/DESIGN_AUDIT_2027-01-02.md` (9/13 признаков AI-слопа), `docs/NAME_RESEARCH_2027-01-02.md` (решение: **Mirvella**).
Статус: выполнено (02.01.2027; релиз v2.0.0).

## 0. Зафиксированные решения

- Имя: **Mirvella** (код `mirvella`, отображаемое `Mirvella`, CSS `.mirvella-*`, мост `MirvellaHost`).
- Версия: **2.0.0**, build 1 (новые поля `mirvellaBuild`; старые поля `kallistoBuild` читаются как fallback в обновлении).
- Не ломать обновление с 1.2.5 и данные:
  - `appId: app.kallisto.board` в `electron-builder.yml` **не менять**;
  - origin `app://kallisto` (Electron/IndexedDB) и `http://127.0.0.1:47832` (браузер) **не менять**;
  - `productName: Mirvella`, `artifactName: Mirvella-Setup-${version}.exe`;
  - профиль `%APPDATA%\Mirvella`, при первом запуске миграция из `%APPDATA%\Kallisto` (копирование/переименование до ready; если оба есть — не перетирать новый).
- Бренд-направление: «бумага и графит» + жжёная охра; плоский одноцветный знак, без градиентов/тени/свечения/капса-подписи; иконка без сетки и текста; шрифты: uk/en — e-Ukraine, ru — Golos Text, Inter удаляется; JetBrains Mono только для версий/кодов.
- Иконки: набор 24×24, stroke 1.75, round caps/joins, `currentColor`; эмодзи/юникод-глифы в хроме запрещены (кроме emoji-пикера холста).
- Тема: по умолчанию системная (`prefers-color-scheme`), явный выбор пользователя сохраняется.
- Ассеты: генерируются через Gemini (Antigravity, Nano Banana 2) по брифу; финальный знак доводится до чистого SVG и растрируется детерминированно (16–512 px, .ico).

## 1. Ассеты бренда

| Шаг | Результат | Файлы |
|---|---|---|
| 1.1 | Бриф + генерация в Gemini: плоский знак Mirvella (один цвет, без текста/градиентов/тени), 4–6 вариантов | `verification/brand/gemini-*.png` |
| 1.2 | Выбор лучшего варианта, обводка в SVG (геометрия 24/512) | `build/brand/mark.svg`, `build/brand/logo.svg` |
| 1.3 | Иконка приложения: PNG 512/256, ICO 16/20/24/32/48/64/128/256 | `build/icon.png`, `build/icon.ico`, `build/make-icon.ps1`, `build/sync-icon.mjs` |
| 1.4 | Баннеры установщика NSIS (164×314, 150×57) и иконки | `build/installerSidebar.bmp`, `build/installerHeader.bmp` |
| 1.5 | Логотип в шапке (SVG в HTML, `currentColor`) | `index.html`, `manager.html` |
| 1.6 | Проверка 16 px на светлой и тёмной панели | `verification/brand/icon-16-*.png` |

Критерии: на 16 px читается как одна фраза («росчерк-М»), минимум 2 px толщины штриха в 16 px (64 px в 512), без градиента, тени, текста, сетки.

## 2. Палитра, тема, формы (P0/P1)

- `app.css`, `manager.css`, `chrome.css`, `help.css`, `i18n.css`: ввести токены «бумага и графит» (светлая/тёмная из аудита §3.4), убрать `#6366F1`, `#4F46E5`, `#818CF8`, `#A5B4FC`, `#8AA4FF`, `#4F6BED`, `#4351C7` и Tailwind-slate семейство; проверить контраст (WCAG AA).
- Радиусы: только 4 / 8 / 999 px; убрать суп `0.375/0.5625/0.6/0.625/0.75rem` и прочие значения.
- Тени: 2 уровня; убрать `--accent-glow`, индиго-тени, декоративный `backdrop-filter` (оставить оверлеям или заменить на непрозрачную поверхность).
- Кнопки: одна primary на экран; «Очистить доску» — danger без pill-обёртки; «Отменить/Повторить» — компактная пара.
- `theme.js`: отсутствие записи = системная тема (`matchMedia('(prefers-color-scheme: dark)')`), слушатель изменения системной темы; `META_COLORS` новые.
- Ранние инлайн-скрипты в `index.html`/`manager.html`: та же логика «система по умолчанию».
- `electron/main.js`: `backgroundColor` окна по сохранённой/системной теме; корректная загрузка до создания окна.

## 3. Типографика и бренд-слой

- `typography.css`: удалить `@font-face` Inter, `--font-ui`: en → e-Ukraine (латиница), uk → e-Ukraine, ru → Golos Text; удалить `fonts/inter-*` из раздачи/списка (файлы можно оставить в `fonts/` до проверки, но не подключать) — проверить `fonts/README.md` и белый список сборки.
- Бренд-блок: `.mirvella-lockup` / `.mirvella-mark` / `.mirvella-wordmark`; убрать градиент (`background-clip:text`), `drop-shadow`, капс-подпись с трекингом; слово — `currentColor`, вес 700; знак — 1 цвет.
- Шкала размеров 12/13/15/17/20/26 px, заголовки экранов 20–22 px/700; убрать разнобой.
- `index.html`/`manager.html`: новая разметка логлапа, заголовки/aria-label Mirvella, meta theme-color из палитры.

## 4. Иконки вместо эмодзи/юникода (P0)

- Заменить: `📁` (`manager.html:144`); `♙`, `✂`, `⛶`, `✓`, `➤` (`index.html` райл/панели/контекст). Проверить `manager.js`, `app.js`, `chrome.js`, `i18n-dict.js` на эмодзи/глифы в UI-строках.
- Единый стиль SVG: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.75"`, `stroke-linecap/linejoin="round"`.
- Тест-сторож: в `index.html`/`manager.html`/`manager.js` вне emoji-пикера нет эмодзи и символов `♙✂⛶✓➤📁` в разметке.

## 5. «О программе» (P1)

- `about.js` + `chrome.css`: убрать `about-glow`, `about-art-halo`, `about-bento`, градиентную SVG-иллюстрацию и бесконечные анимации.
- Новая композиция: плоский знак + Mirvella + версия, кнопка «Проверить обновления» + статус, 3–5 фактов текстом с разделителями, лицензии/благодарности, ссылка на репозиторий.
- Анимация — один короткий штрих (400–600 ms) при открытии, отключается при `prefers-reduced-motion`.

## 6. Моушн, reduced-motion, запуск (P1)

- Токены `--dur-press: 90ms`, `--dur-state: 160ms`, `--dur-surface: 240ms`, `--ease-out`, `--ease-in-out`.
- Убрать бесконечные декоративные анимации: `aboutFloat`, `aboutSheen`, `previewShimmer`, `backupPulse` и аналоги; `transition: all` заменить на конкретные свойства.
- `prefers-reduced-motion` в `manager.css` (сейчас нет) и `typography.css`/`chrome.css` где нужно; проверить `help.css`/`app.css`.
- Запуск: без искусственной заставки; корректный фон окна, fade-in ≤180 ms (кроме reduced-motion); пустое состояние/приветственная карточка (2–3 сценария) — по возможности в `manager`/`index`.

## 7. Переименование Kallisto → Mirvella

### 7.1 Код и Electron

- `package.json`: `name: mirvella`, `productName: Mirvella`, `version: 2.0.0`, `mirvellaBuild: 1`, description, repository/homepage/bugs → `DamaskkCode/mirvella`, scripts (`test` переименовать brand-тест).
- `electron/release.js`: `REPO`, API/URL обновлений → `DamaskkCode/mirvella` (сохранить чтение старых полей релиза `kallistoBuild` при необходимости).
- `electron/paths.js`, `settings.js`, `main.js`, `updates.js`, `release.js`, `preload.js`: `%APPDATA%\Mirvella`, миграция из `%APPDATA%\Kallisto` при старте, лог/пути, `MirvellaHost` (в `preload.js`, inline-мостах HTML, `app.js`, `chrome.js`, тестах), заголовки/имя окна.
- `update-core.js`, `update-helper.ps1`, `local-backup-core.js`, `help.js`, `help-content.js`, `i18n-dict.js`: тексты и имена файлов (`Mirvella-Browser.bat`, `Mirvella.exe`, `Mirvella-Setup-*.exe`).
- `start.bat` остаётся; `electron-builder.yml`: productName, artifactName, `extraFiles` → `Mirvella-Browser.bat`, `installerHeader`/`installerSidebar`/иконки.
- `build/installer.nsh`: `APP_FILENAME` → `MirvellaBoard` (новая подпапка), ярлыки «Mirvella Browser», подписи на 3 языках.
- `index.html`, `manager.html`, `app.js`, `manager.js`, `about.js`, `chrome.js`, `theme.js`, `help-content.js`: UI-строки, title, aria-label, классы `.mirvella-*`.

### 7.2 Документация и метаданные

- `README.md`: новая обложка (реальные скриншоты), слоган без тройных `-ing`/`local-first`, факты, без стены эмодзи/тире.
- `CONTRIBUTING.md`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, `docs/PROJECT_CONTEXT.md`, `docs/PUBLISHING_CHECKLIST.md`, `docs/*_TZ.md` (исторические ТЗ — пометить, что имя сменилось, не переписывать историю), `fonts/README.md`.
- `docs/screenshots/*`: новые реальные скриншоты + `social-preview.jpg` (без 3D-рендера, эмодзи, градиентов).
- `tools/*`, `docs/PUBLISHING_CHECKLIST.md`: URL репозитория, заметки релиза 2.0.0 (без эмодзи-заголовков и длинных тире пачками).

### 7.3 Тесты

- `tests/kallisto-brand.test.js` → `tests/brand.test.js` (переписать под Mirvella, запретить градиенты/тень/капс в бренд-блоке, проверить состав ICO 16–256, `prefers-reduced-motion`, отсутствие эмодзи в хроме).
- Обновить все тесты, упоминающие `kallisto`/`KallistoHost`/`%APPDATA%\Kallisto`/`Kallisto-Browser.bat`; добавить тест миграции профиля.
- `npm test` — exit 0.

## 8. Сборка, проверка, релиз

1. `node --check` изменённых JS; `npm test`.
2. Пересобрать иконки: `npm run icons`; проверить размеры `.ico` и `icon.png`.
3. `npm run dist` (NSIS), проверить установщик и `win-unpacked` (запуск через Playwright/Electron): тема по системе, логотип, About, иконки, миграция `%APPDATA%`, обновление с 1.2.5.
4. Скриншоты в `verification/`: шапка, менеджер, меню, About, пустое состояние, светлая/тёмная, 16 px иконка.
5. Обновить `docs/PROJECT_CONTEXT.md`, `docs/PUBLISHING_CHECKLIST.md`, `.opencode/notes/HANDOFF.md`.
6. Синхронизировать зеркало `F:\Whiteboard-github`, коммиты/пуш, переименовать GitHub-репозиторий в `mirvella`, создать тег `v2.0.0`, релиз `Mirvella 2.0.0` с ассетами (`Mirvella-Setup-2.0.0.exe`, `.sha256`, `latest.yml`), проверить API/обновление.

## 9. Критерии приёмки (из аудита §5)

- [x] Нет `#6366F1/#4F46E5/#8B5CF6`, градиентного текста/обводок логотипа, тени/свечения у знака.
- [x] В `index.html`/`manager.html`/`manager.js` вне emoji-пикера нет эмодзи/юникод-глифов в роли иконок.
- [x] Тема по умолчанию системная; `prefers-reduced-motion` во всех CSS с анимациями; нет бесконечных декоративных анимаций (демо руководства `help.css` — намеренное исключение).
- [x] Радиусов ≤3 значений; primary-кнопка одна на экран; danger не pill.
- [x] Inter не используется; один UI-шрифт на язык.
- [x] Иконка читается на 16 px в светлой/тёмной панели задач; без сетки, текста, градиента (`verification/brand/icon-16-*.png`).
- [x] README/релиз/соцпревью без эмодзи-заголовков, тройных `-ing`, 3D-рендеров, стены тире.
- [x] Новое имя: 0 крупных коллизий, единое написание; `appId`/origin/`%APPDATA%` не ломают обновление с 1.2.5.
- [x] Скриншоты-регрессии в `verification/` (`verification/mirvella/`).

## 10. Порядок работ и параллелизм

- Волна 1: документы/решение (готово) → ассеты Gemini (бриф, генерация) + подзадача субагенту: замена эмодзи/юникода на SVG-иконки + тест.
- Волна 2: палитра/тема/типографика/бренд-слой/About/моушн (основной агент) + субагент: инвентарь переименования и/или README/релизные заметки.
- Волна 3: переименование Electron/сборки/миграция, установщик, тесты.
- Волна 4: сборка, скриншоты, финальная проверка, релиз.

Правило: одновременно работает не более одного субагента `qwen4-35-a3b`; основной агент проверяет и принимает результат перед следующей задачей.
