# Шрифты интерфейса

Все файлы лежат локально и подключены в `typography.css`, поэтому шрифты
работают без интернета и не зависят от Google Fonts.

| Язык | Семейство | Файлы | Лицензия |
| --- | --- | --- | --- |
| `uk` | **e-Ukraine** | `e-Ukraine-Regular/Medium/Bold.woff2` | CC BY 4.0 |
| `en` | **Inter** | `inter-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 |
| `ru` | **Golos Text** | `golos-text-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 |
| все | **JetBrains Mono** | `jetbrains-mono-{latin,cyrillic}-wght-normal.woff2` | SIL OFL 1.1 |
| — | Propysy (рукописный текст на доске) | `Propysy-Regular.otf` | — |

## Почему так

- **e-Ukraine** — официальный шрифт цифрового государства Украины, разработан
  Fedoriv Agency при заказе Минцифры (дизайнер Дмитро Растворцев, 2019).
  Спроектирован специально для украинских интерфейсов и доступности, содержит
  полный набор `ґ є і ї`. Источник: <https://thedigital.gov.ua/fonts>.
  Требуется атрибуция по CC BY 4.0 — эта страница и есть атрибуция.
- **Inter** — нейтральный UI-гротеск Rasmus Andersson, эталон читаемости
  в мелких кеглях; полная кириллица (резерв для uk/ru).
- **Golos Text** — шрифт ParaType (Александра Королькова, Виталий Кузьмин),
  создан для русскоязычных государственных и социальных интерфейсов.
- **JetBrains Mono** — заменил DM Mono, у которого **нет кириллицы**:
  раньше подписи `СЕТКА`, `МАСШТАБ` и т. п. выпадали в Consolas, а латиница
  оставалась в DM Mono. JetBrains Mono содержит кириллицу и сохраняет
  технический вид и ту же ширину знака (0.6em).

## Форматы

- Inter, Golos Text и JetBrains Mono — variable-font подмножества
  `latin` + `cyrillic` из Fontsource (пакеты `@fontsource-variable/*`).
- e-Ukraine — официальные OTF, сконвертированы в WOFF2 без изменения контуров.

## Лицензии

- SIL Open Font License 1.1 — полный текст в `OFL.txt`.
- e-Ukraine — Creative Commons Attribution 4.0 International:
  <https://creativecommons.org/licenses/by/4.0/>.
