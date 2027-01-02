# Проверка имён для ребренда (02.01.2027)

Методика: GitHub Search API (`q=<имя> in:name`, с токеном; счётчик — все репозитории, где имя встречается в названии; `exact` — сколько из первых 10 результатов совпали по точному имени), npm registry (занят/свободен пакет), RDAP Verisign (`.com`), DNS Cloudflare (`.io/.app/.dev` — есть ли DNS), веб-поиск Tavily по точной фразе `"Имя"`. Проверено **131 имя**, из них 5 — твои.

Как читать: главный критерий — **сколько всего репозиториев на GitHub** (в скобках у топа — звёзды). «Точных» совпадений может быть меньше, чем всего: в `in:name` попадают `loom`, `blooming`, `loomabase` и т. п.

---

## 1. Твои пять вариантов

| Имя | GitHub `in:name` | Точных в топ-10 | npm | Топ-репозитории | Веб / бренды | Вердикт |
|---|---:|---:|---|---|---|---|
| **Looma** | **681** | 6 | занят | JustVugg/loomabase ★97, Saksham1387/Looma ★23, looma/Looma-II ★8 | плюс куча Looma-* | ❌ много конкурентов |
| **Loom** | **15 724** | 10 | занят | tokio-rs/loom ★2928, openjdk/loom ★2020, valkor-ai/loom ★1754 | Loom (видео), Project Loom (Java) | ❌ мега-коллизия, брать нельзя |
| **Kanso** | **1 117** | 7 | занят | kanso/kanso ★488, rivertwilight/kanso ★86, kris-ellery/Kanso ★54 | Kanso (дизайн/софт), японский термин | ❌ слишком занято |
| **Vela** | **14 825** | 8 | занят | PimpinPumpkin/Vela ★3252, LuxAlgo/Vela ★1841, heider-x/vela ★595 | Vela Games, Vela (медиа/флот) и др. | ❌ слишком занято |
| **Velair** | **34** | 4 | свободен | cgonfer/velair ★153, **JoSanson/velair ★11 — open-source альтернатива Arc для Windows/macOS**, bakins/velair ★2 | Velair (электровелосипеды), VelAir (HVAC), тот же браузер | ⚠️ лучший из пяти, но есть прямой софт-конкурент и бренды; брать только осознанно |

Итог по твоим: **Looma, Loom, Kanso, Vela — сразу нет** (сотни и тысячи репозиториев, npm занят). **Velair** — единственный терпимый по цифрам, но это уже имя другого браузера (Arc-альтернатива с 153★ у первого репо) и нескольких компаний; «Velair» также читается как «velour + air», красиво, но чистота спорная.

---

## 2. Рекомендации: чистая зона (0–5 репозиториев, npm свободен)

Все `.com` в этой нише заняты (домены скуплены под продажу — у 30 из 30 проверенных). Зато у финалистов свободны `.io/.app/.dev` (DNS не резолвится). Проверять у регистратора перед покупкой и не переплачивать за `.com`: для локального приложения и так сойдёт `name.app` / `name.io`.

| Место | Имя | GitHub | Топ-репо | npm | Свободные зоны | Что в вебе | Смысл и звучание |
|---:|---|---:|---|---|---|---|---|
| 🥇 | **Soltira** | **0** | — | свободен | `.io .app .dev` | мелкая Soltira LLC (Флорида), Soltira Catral — не IT | `sol` (солнце) + `lira` (лира/мера). **Солти́ра** — 3 слога, твёрдое «соль», легко на uk/ru/en, ничего не значит — чистый бренд |
| 🥈 | **Mirvella** | **0** | — | свободен | `.io .app .dev` | маленький магазин themirvella.com (Mirevella) | `mir` (мир/покой) + `vella` (красота, от лат. bella/vella). **Мирве́лла** — бархатное, 3 слога, запоминается с первого раза |
| 🥉 | **Vionira** | **0** | — | свободен | `.io .app .dev` | практически ничего: один профиль LinkedIn + созвучная Vonira Beauty | `vio` (от violet/vision/via) + `nira`; звучит как «визион + аура». **Виони́ра** — 4 слога, самое «воздушное» и мелодичное |
| 4 | **Sylvena** | 3 (0★) | Sylvenas ★2 | свободен | `.io .app .dev` | только личные имена людей (преподаватель, повар) | `sylva` (лес) + `ena`. **Сильве́на** — 3 слога, мягкое, лесное/бумажное настроение |
| 5 | **Nereia** | 3 (0★) | bhavitgrover/nereia-24 ★1 | свободен | `.io .app .dev` | свечной бренд nereia.co, парусник, род водорослей Nereia | Нереиды — морские нимфы; **Нере́я**, 3 слога, классика и благородство; чуть менее «стартапно» |
| 6 | **Veltina** | **0** | — | свободен | `.io .app .dev` | только имена людей в публичных записях США | `vel` (велюр/вуаль) + `tina`; **Велти́на** — 3 слога, нежное; риск: созвучно «Валентина/Виталина» |
| 7 | **Solvilia** | **0** | — | свободен | `.io .app .dev` | фамилия в публичных записях + созвучные Solvia/Solivias | `sol` + `vila` (в славянской мифологии — вила, дева-дух природы). **Сольви́лия** — 4 слога, певучее, с готовой легендой |
| 8 | **Vaelira** | 3 (0★) | kattykit1991/Vaelira ★0 | свободен | `.io .app .dev` | фэнтези-вики, Kickstarter-новелла, генераторы эльфийских имён | **Ваэли́ра** — красиво, но фэнтези-эльфийский оттенок; написание `Vae-` на слух неочевидно |

**Мой топ-3 для доски: Soltira, Mirvella, Vionira.** Если хочется украинский корень — из первого отчёта остаются **Oberig** (20 репо, 0★), **Kreida** (13), **Skelia** (15), **Polissia** (4), плюс **Vyriy** (10 репо, npm занят; `.io/.app` свободны; это настоящее украинское слово «Вирій» — тёплый край, куда птицы улетают зимой; написание для не-украинцев сложнее).

---

## 3. Зона «с оговорками» (можно, но проверь бренд)

| Имя | GitHub | npm | Веб / почему оговорка |
|---|---:|---|---|
| **Tessira** | 1 (0★) | свободен | `.com/.io/.app` заняты; в вебе — крошечный «AI Voice Studio Dashboard»; созвучно Tessera (есть open-source Tessera Storage) |
| **Velair** | 34 (153★) | свободен | JoSanson/velair — уже софт (Arc-альтернатива), плюс Velair e-bike и VelAir HVAC |
| **Vianora** | 8 (0★) | свободен | vianora.ai — AI-агентство, тот же IT-контекст |
| **Orvenia** | 0 | свободен | `.io/.app` заняты; в вебе — Orvena (строительство) |
| **Vinetia** | 0 | свободен | итальянское винное приложение в App Store (AIS Veneto) |
| **Solenna** | 4 | свободен | solenna.io — существующий продукт (когнитивное здоровье) |
| **Venilia** | 6 | свободен | venilia.ai — AI-компания |
| **Telmira** | 1 | свободен | telmira.ru — российский контрактный производитель электроники |
| **Eltira** | 5 | свободен | компании Eltira (Дубай и др.) |
| **Oltira** | 3 | свободен | oltira.com — занят компанией |
| **Velmaris** | 5 | свободен | обувной бренд Velmaris |
| **Selmira** | 2 | свободен | selmira.de — магазин |
| **Ysmira** | 1 | свободен | только люди; сложное написание `Ys-` |
| **Vessira** | 0 | свободен | рок-группа и тайский мебельный бренд |
| **Velvira** | 0 | свободен | `.io` занят; ювелирный Instagram-бренд velvira.co |
| **Kalvenia** | 0 | свободен | польская компания Kalvenia Sp. z o.o. |
| **Lirelia** | 0 | свободен | французская LIRELIA (помощь слабовидящим, lirelia.fr) |
| **Tesselia** | 0 | свободен | французская Tesselia 3D, `.app/.io` заняты |
| **Solvenna** | 1 | свободен | solvenna.com — ритейл-софт (США) |
| **Avelira** | 1 | свободен | avelira.app — PDF/PPT-ревьюер, прямой софт-конкурент по имени |
| **Zorvina** | 1 | свободен | lifestyle-приложение Zorvina + мебельный бренд |
| **Yvelia** | 1 | свободен | швейцарская Yvelia AG |
| **Tavelia** | 1 | свободен | фэнтези-вики Ravenloft (Tavelia) |

---

## 4. Что ещё проверено и отсеяно (сводка по зонам)

Полная таблица всех 131 имён — в конце файла. Быстрый ориентир:

- **0–5 репозиториев (46 имён)** — зелёная зона: Vinetia, Volira, Cyrelia, Vyrelia, Solvilia, Vianelia, Orvenia, Kalvenia, Mirvella, Lirelia, Soltira, Vionira, Veltina, Vessira, Velvira, Tessira, Venelia, Yvelia, Tavelia, Avelira, Zorvina, Ysmira, Telmira, Tolmira, Mirtela, Kansera, Velisia, Selmira, Vaelira, Nereia, Sylvena, Oltira, Solenna, Verlina, Veselia, Velmaris, Verelia, Lioria, Nalira, Sirelia, Lunelia, Nerelia, Vioria, Eltira и др. (часть отсеяна по вебу/созвучиям — см. таблицы).
- **6–20 (26 имён)** — жёлтая: Venilia, Livilla, Orvelia, Caelira, Vianora, Vestalia, Selmara, Zoriel, Vyriy, Solvira, Valiora, Vyria, Perenna, Melira, Selira, Aeliana, Valtira, Varelia, Solira, Veltria, Almyra, Kalyra, Talira, Volaria, Mirelia, Sorelia.
- **21–50 (18 имён)** — оранжевая: Valmira, Nuvela, Riella, Ismira, Lunavia, Velaria, Velair, Loriana, Ilyra, Valira, Aelira, Velira, Velmira, Orelia, Maelis, Sylvera, Verlaine, Ivrea.
- **51–200 (19 имён)**: Sylvara, Lavira, Aeloria, Zephira, Veltora, Liriel, Nerina, Tavira, Zorina, Yvaine, Virelia, Sefira, Elvara, Kiora, Volia, Kalira, Aurela, Elaria, Novira — уже есть заметные проекты/бренды.
- **200+ (22 имени)**: Ondine, Azora, Tamira, Aerin, Veloria, Lumira, Viridia, Velmora, Adira, Vaira, **Looma**, Kyria, Vespera, Lumea, **Kanso**, Vireo, Liora, Velar, Veyra, Velora, **Vela**, **Loom** — не брать.

---

## 5. Практические выводы

1. **Лучший выбор сейчас — Soltira** (0 репо, npm свободен, `.io/.app/.dev` свободны, минимальный веб-след, 3 слога, сильное и «дорогое» звучание) или **Mirvella** (0 репо, бархатное женственное имя). **Vionira** — если хочется более воздушного и мелодичного.
2. **Velair** — если он тебе очень нравится: он не «слишком занят» (34 репо), но учти JoSanson/velair (Arc-альтернатива, 11★) и Velair-бренды; в поиске придётся конкурировать.
3. **Все `.com` в выборке заняты** (доменные инвесторы). Не трать недели на переговоры: бери `.io` + `.app`/`.dev`, а для украинского рынка можно `.ua`/`.com.ua` (проверить у регистратора).
4. **Перед фиксацией**: быстрый поиск в App Store / Microsoft Store / Google Play по точному имени, проверка товарного знака в UA/EU/US (хотя бы по базам Укрпатент/EUIPO/USPTO), покупка домена и ника в GitHub/npm/Telegram в один день.
5. **Экономика переименования** — как в `docs/DESIGN_AUDIT_2027-01-02.md` (§3.1): `appId` не менять без миграции, `productName`/`%APPDATA%` мигрировать, версия 2.0.0.

---

## 6. Полная таблица (131 имя, сортировка по числу репозиториев GitHub)

| Имя | GitHub in:name | Точных в топ-10 | npm | Топ-репозитории | Зона |
|---|---:|---:|---|---|---|
| Cyrelia | 0 | 0 | свободен | — | 🟢 0–5 |
| Kalvenia | 0 | 0 | свободен | — | 🟢 0–5 |
| Lirelia | 0 | 0 | свободен | — | 🟢 0–5 |
| Mirvella | 0 | 0 | свободен | — | 🟢 0–5 |
| Orvenia | 0 | 0 | свободен | — | 🟢 0–5 |
| Soltira | 0 | 0 | свободен | — | 🟢 0–5 |
| Solvilia | 0 | 0 | свободен | — | 🟢 0–5 |
| Tesselia | 0 | 0 | свободен | — | 🟢 0–5 |
| Veltina | 0 | 0 | свободен | — | 🟢 0–5 |
| Velvira | 0 | 0 | свободен | — | 🟢 0–5 |
| Vessira | 0 | 0 | свободен | — | 🟢 0–5 |
| Vianelia | 0 | 0 | свободен | — | 🟢 0–5 |
| Vinetia | 0 | 0 | свободен | — | 🟢 0–5 |
| Vionira | 0 | 0 | свободен | — | 🟢 0–5 |
| Volira | 0 | 0 | свободен | — | 🟢 0–5 |
| Vyrelia | 0 | 0 | свободен | — | 🟢 0–5 |
| Avelira | 1 | 1 | свободен | avelira/avelira ★0 | 🟢 0–5 |
| Mirtela | 1 | 0 | свободен | mirtelanters/MirteLanters ★0 | 🟢 0–5 |
| Solvenna | 1 | 0 | свободен | Solvenna/competitive-app ★0 | 🟢 0–5 |
| Tavelia | 1 | 0 | свободен | kresteenqandeel/-tavelia-project- ★0 | 🟢 0–5 |
| Telmira | 1 | 0 | свободен | danovis/Hotel-telmira ★0 | 🟢 0–5 |
| Tessira | 1 | 0 | свободен | pedro-tessira/habitus ★0 | 🟢 0–5 |
| Tolmira | 1 | 1 | свободен | Snr2233/Tolmira ★0 | 🟢 0–5 |
| Venelia | 1 | 1 | свободен | rivetti/venelia ★0 | 🟢 0–5 |
| Ysmira | 1 | 0 | свободен | YsMira/PROYECTO-THE-DARK-ORDER ★0 | 🟢 0–5 |
| Yvelia | 1 | 0 | свободен | Yvelia/YinYinShop ★0 | 🟢 0–5 |
| Zorvina | 1 | 0 | свободен | Devanshi208/ZORVINA-SITE- ★0 | 🟢 0–5 |
| Kansera | 2 | 0 | свободен | Nazduru044/KanserAR ★0, KanserAA/KanserAA ★0 | 🟢 0–5 |
| Selmira | 2 | 0 | свободен | Rafaaase/selmirafa3.github.io ★0, logwith-app/selmira-legal ★0 | 🟢 0–5 |
| Velisia | 2 | 0 | свободен | mo87h87-byte/velisia-beauty ★0, JeremiHeruu/kessy-velisia-profile ★0 | 🟢 0–5 |
| Nereia | 3 | 1 | свободен | georgina-wood/nereia ★0, bhavitgrover/nereia-24 ★1, nereia-coatings/portfolio ★0 | 🟢 0–5 |
| Oltira | 3 | 0 | свободен | oltira/Progetto_TEP ★0, oltira/Web_service ★0, oltira/tps-5ib-22-test ★0 | 🟢 0–5 |
| Sylvena | 3 | 0 | свободен | Sylvenas/sylvenas.github.io ★2, afragXD/sylvenarr-service ★0, afragXD/sylvenarr-client ★0 | 🟢 0–5 |
| Vaelira | 3 | 1 | свободен | kattykit1991/Vaelira ★0, vaelira/vbackup ★0, kattykit1991/Vaelira_TimeHoppingAgency ★0 | 🟢 0–5 |
| Solenna | 4 | 3 | свободен | ultraasedev/solenna ★1, balazs-kis/solenna ★0, Carlos-Escandon-O/Solenna ★0 | 🟢 0–5 |
| Verlina | 4 | 2 | свободен | verlinachoirun-droid/verlina ★0, arsyalvarop-debug/verlina ★0, verlinachoirun-droid/verlinaa ★0 | 🟢 0–5 |
| Veselia | 4 | 2 | свободен | gabynichifor/veselia ★0, Qianmo0508/veselia ★0, KrugovihK/veseliaferma ★1 | 🟢 0–5 |
| Eltira | 5 | 0 | свободен | GrupoVeniu/eltiradero ★0, JalalEltira/JalalEltira ★0, GhadaEltiraifi/GhadaEltiraifi ★0 | 🟢 0–5 |
| Lioria | 5 | 0 | свободен | LiorianexGold/LiorianexGold ★0, eugevanz/Liorian ★0, Sofoniyastekalegn/lioria-dental ★0 | 🟢 0–5 |
| Lunelia | 5 | 0 | свободен | LunelianJDR/LunelianJDR ★0, tohirjonovam1-collab/Lunelia- ★0, stephanehirondelle-crypto/lunelia-legal ★0 | 🟢 0–5 |
| Nalira | 5 | 1 | свободен | edsoncantuaria/nalira ★0, nalirajesh2003/nalirajesh2003 ★0, Nalirajababu/Nalirajababu ★0 | 🟢 0–5 |
| Nerelia | 5 | 0 | свободен | JekaterinaSazo/NereliacinesDB ★0, VeronikaMack/Nereliacines_DB ★0, vasarepratuzaite/Nereliacines_duomenu_bazes ★0 | 🟢 0–5 |
| Sirelia | 5 | 2 | занят | SkeloGH/sirelia ★2, TufanCakir/Sirelia ★0, Sirelia0120/Sirelia0120 ★0 | 🟢 0–5 |
| Velmaris | 5 | 0 | свободен | jembot21/poster-velmaris ★0, jembot21/velmaris-poster ★0, Arjuna2510/velmaris-travel-poster ★0 | 🟢 0–5 |
| Verelia | 5 | 0 | свободен | omersalihgenc442-cmyk/vereliauptimetester ★0, Jansien/vereliauptimetester ★0, Verelia/commits ★0 | 🟢 0–5 |
| Vioria | 5 | 2 | свободен | aymenabbas489vioria/vioria ★0, MasterChain19/VIORIA ★0, viorian07/vioriankrisyeskitug185410077 ★0 | 🟢 0–5 |
| Venilia | 6 | 2 | свободен | rivetti/venilia ★0, venilia/venilia ★0, venilia/veni ★0 | 🟡 6–20 |
| Livilla | 7 | 1 | свободен | siebenschlaefer/livilla ★1, livillaranda/livillaranda.github.io ★0, livillaranda/P3-Hangman-LiVillaranda ★0 | 🟡 6–20 |
| Caelira | 8 | 0 | свободен | Caelira/Projects ★0, Caelira/blog ★0, Caelira/SeatServe ★0 | 🟡 6–20 |
| Orvelia | 8 | 4 | свободен | P4T3X/orvelia ★0, ProjectRemyx/Orvelia ★0, nathan-ZOUA/orvelia ★0 | 🟡 6–20 |
| Selmara | 8 | 1 | свободен | Selmara33/selmara ★0, soyvicente369-debug/ngl-selmara68245 ★0, soyvicente369-debug/Ngl.link-selmara68247 ★0 | 🟡 6–20 |
| Vestalia | 8 | 5 | свободен | mjljr/vestalia ★2, adramolokh/Vestalia ★1, falobo92/Vestalia ★0 | 🟡 6–20 |
| Vianora | 8 | 3 | свободен | bjbhargavi-cmd/Vianora ★0, ying31079-tech/Vianora ★0, devianisolikhah/Vianora ★0 | 🟡 6–20 |
| Zoriel | 9 | 2 | свободен | estherchu72/zoriel ★0, nimai-sahani/zoriel ★0, ZorielysDaGoat/ZorielysDaGoat ★0 | 🟡 6–20 |
| Solvira | 10 | 2 | свободен | datarider-interactive/solvira ★0, Antrophobic/solvira ★0, SolviraTech/SolviraTech2.0 ★0 | 🟡 6–20 |
| Valiora | 10 | 2 | свободен | costa007C/Valiora ★0, gautam994249-cmd/Valiora ★0, TheAPDev/ValioraEstate ★0 | 🟡 6–20 |
| Vyriy | 10 | 3 | занят | oliniih/VYRIY ★0, valeriiamezhova/vyriy ★0, evheniy/vyriy ★0 | 🟡 6–20 |
| Vyria | 11 | 1 | свободен | pglmc8/Vyria ★0, louisitvn/vyrian2 ★0, Ygeth/VyrianLib ★0 | 🟡 6–20 |
| Perenna | 12 | 4 | свободен | scarletkc/Perenna ★61, Perenna-Labs/perenna-contracts ★0, prince-sernine/perenna ★1 | 🟡 6–20 |
| Aeliana | 13 | 2 | свободен | Shivanish09/Aeliana ★0, alifmahomud41/Aeliana ★0, lauved/AelianaInvitation ★0 | 🟡 6–20 |
| Melira | 13 | 1 | свободен | MafCepeda/meliRA ★0, meliraa/meliraa ★0, videobrandaz/melira-previa ★0 | 🟡 6–20 |
| Selira | 13 | 2 | свободен | Amrul03/Selira ★1, EricM2/selira ★0, selira/plchef ★4 | 🟡 6–20 |
| Valtira | 13 | 1 | свободен | valtiraga/valtira ★0, adi3aura/Valtira- ★0, andrepicoli-valtira/andrepicoli-valtira ★0 | 🟡 6–20 |
| Solira | 14 | 5 | свободен | iriscaglayan/solira ★0, ahmedLehyani/solira ★0, PaladiumPvP/solira ★0 | 🟡 6–20 |
| Varelia | 14 | 1 | свободен | legaspinojericho4-blip/varelia ★0, Varelia/varelia.fr ★0, legaspinojericho4-blip/varelia- ★0 | 🟡 6–20 |
| Veltria | 15 | 4 | свободен | salonijoshi1980/Veltrian ★5, Raghavi-lab/veltria ★0, prmgonzaga/veltria ★0 | 🟡 6–20 |
| Almyra | 18 | 4 | свободен | Kau5hik-in/Almyra ★0, dokimastikos/almyra ★0, dmswam/almyra ★0 | 🟡 6–20 |
| Kalyra | 18 | 5 | свободен | kkarolinadd/Kalyra ★0, johnywalves/kalyra ★0, itsmeishantyt/Kalyra ★1 | 🟡 6–20 |
| Talira | 18 | 3 | свободен | Melnyktv84/talira ★0, dianesik/talira ★0, vladbaev11-netizen/talira ★0 | 🟡 6–20 |
| Mirelia | 19 | 7 | свободен | leopuzz7-byte/mirelia ★0, Styllerr/mirelia ★0, mireliia/mirelia ★0 | 🟡 6–20 |
| Volaria | 19 | 3 | свободен | LaurianoDiPaolantonio/Volaria ★0, ksenia007/volaria ★1, xlukeerwill-creator/volaria ★0 | 🟡 6–20 |
| Sorelia | 20 | 3 | свободен | vladqwwerstfygjuhlj/sorelia ★1, crew5397/sorelia ★0, jocaishek/Sorelia ★0 | 🟡 6–20 |
| Valmira | 22 | 2 | свободен | Valmira-xyz/valmira_frontend ★0, valmirasherifi/Valmira ★0, valmiraab/valmira ★0 | 🟠 21–50 |
| Nuvela | 24 | 7 | свободен | sulram/nuvela ★1, AxlRUI/nuvela ★0, astelvida/nuvela ★0 | 🟠 21–50 |
| Ismira | 25 | 2 | свободен | goodfella27/Ismira ★0, timoshapvl-cloud/ismira ★0, IsmiraNoushadCN/IsmiraNoushadCN ★0 | 🟠 21–50 |
| Riella | 25 | 2 | свободен | djanogly/riella ★0, Getvid/riella ★0, Heavenlydawn/RiellahCafe ★0 | 🟠 21–50 |
| Lunavia | 26 | 7 | свободен | vorpiikx99/Lunavia ★0, aabuiluk/lunavia ★0, phucpdbk/lunavia ★0 | 🟠 21–50 |
| Velaria | 33 | 9 | свободен | ashione/Velaria ★6, mattiascognamillo13-boop/Velaria ★0, TooWide/Velaria ★0 | 🟠 21–50 |
| Loriana | 34 | 3 | свободен | karekezilionel/loriana ★0, Keffury1/Loriana ★0, Lorianamajewska/loriana ★0 | 🟠 21–50 |
| Velair | 34 | 4 | свободен | cgonfer/velair ★153, JoSanson/velair ★11, bakins/velair ★2 | 🟠 21–50 |
| Ilyra | 36 | 6 | свободен | gordoperoguapo/ilyra ★2, vinciscontact/ILYRA ★0, setiawanandre06/ilyra ★0 | 🟠 21–50 |
| Aelira | 37 | 2 | свободен | Ecliptia/Aelira ★2, AeliraSenseLab/AeliraSense- ★3, gufransabir82-droid/Aelira ★0 | 🟠 21–50 |
| Valira | 37 | 3 | занят | massive-angular/valirator ★3, joaodouglasdantas/Valira ★0, lordfrooz/valira ★0 | 🟠 21–50 |
| Velira | 38 | 6 | свободен | azavana/velirano ★24, maivega017-afk/VELIRA ★0, Zzycx-cloud/Velira ★0 | 🟠 21–50 |
| Velmira | 38 | 10 | свободен | RoyTwT/Velmira ★1, velmira-bot/velmira ★0, ansarpm028/velmira ★0 | 🟠 21–50 |
| Orelia | 42 | 5 | свободен | MicrosoftMacroAssembler/Orelia-Injector ★26, MicrosoftMacroAssembler/Orelia-Fortnite-Internal ★7, talalyyahfoufi-coder/orelia ★0 | 🟠 21–50 |
| Maelis | 46 | 6 | свободен | aegontheconquerer/Maelis ★0, kauarodriguesvieiraadm-collab/MAELIS ★0, Maelis/maelis ★0 | 🟠 21–50 |
| Sylvera | 47 | 5 | свободен | lewcode/sylvera ★0, tanjasylvera/sylvera ★0, anushri-cloud/Sylvera ★0 | 🟠 21–50 |
| Verlaine | 49 | 6 | свободен | verlaine-muhungu/100-Days-of-Cisco-PyATS- ★71, ET33-StudioRelief/Verlaine ★0, Emil01001/Verlaine ★0 | 🟠 21–50 |
| Ivrea | 50 | 10 | свободен | aalericci/Ivrea ★0, Haooo23/Ivrea ★0, AlexanderMocchetti/ivrea ★0 | 🟠 21–50 |
| Sylvara | 53 | 9 | свободен | arcmonay/sylvara ★0, Andubanandu/sylvara ★0, solospecter-dev/Sylvara ★0 | 🟤 51–200 |
| Aeloria | 56 | 10 | свободен | Sumo4767/Aeloria ★0, 0xRhinoX/aeloria ★1, jwehrman25/aeloria ★0 | 🟤 51–200 |
| Lavira | 56 | 1 | свободен | NJU-R-L-Group-Embodied-Lab/lavira-code ★62, NJU-R-L-Group-Embodied-Lab/uni-lavira-code ★62, Darkness-hy/ultra-lavira-code ★40 | 🟤 51–200 |
| Zephira | 58 | 9 | свободен | Bradon177/Zephira ★0, aarongough/zephira ★1, zeakinky/zephira ★0 | 🟤 51–200 |
| Veltora | 59 | 10 | свободен | Lospy1/Veltora ★2, siavashhamiri-star/Veltora ★2, Aru-0504/veltora ★0 | 🟤 51–200 |
| Liriel | 61 | 4 | свободен | jundiai-wq/Liriel ★0, Space02Dandy/Liriel ★0, Liriel-Barros/liriel ★0 | 🟤 51–200 |
| Nerina | 66 | 7 | свободен | invitacionesweb/nerina ★0, Cvm3r/Nerina ★0, NerinX/nerina ★0 | 🟤 51–200 |
| Tavira | 67 | 4 | свободен | cadsondemak/taviraj ★16, ggopas/Tavira ★0, NHAMANBHAI/tavira ★0 | 🟤 51–200 |
| Zorina | 70 | 7 | свободен | a-zorina/gosh ★0, ZorinaKseniya/Zorina ★0, dyok-id/zorina ★0 | 🟤 51–200 |
| Yvaine | 83 | 2 | свободен | Yvaine-Zhang/Models-for-Intraday-Trading-Volume-Prediction ★57, Samshath/Yvaine ★0, 3100405902-ui/yvaine ★0 | 🟤 51–200 |
| Virelia | 85 | 9 | свободен | bolola777/Virelia ★5, yassertioursi/virelia ★3, virelia-water/compliance ★0 | 🟤 51–200 |
| Sefira | 101 | 6 | свободен | shrimqy/Sefirah ★3202, shrimqy/Sefirah-Android ★1044, vbar/sefira ★3 | 🟤 51–200 |
| Elvara | 102 | 9 | свободен | ElvaraOS-Team/ElvaraOS ★8, emmajohnson5861-sys/elvara ★0, ZoyaFatima-912/ELVARA ★0 | 🟤 51–200 |
| Kiora | 113 | 8 | свободен | sinkingpoint/kiora ★14, qhvssonic/kiora ★3, kiora/AE5i-Firmware-Studio ★6 | 🟤 51–200 |
| Volia | 119 | 9 | занят | volitank/volian ★9, jorama/volia ★0, contest23/volia ★0 | 🟤 51–200 |
| Kalira | 120 | 5 | свободен | mithun50/KaliRat_Bot ★11, SANKAR-MA/kalira ★0, zakariya2002/Kalira ★0 | 🟤 51–200 |
| Aurela | 145 | 9 | свободен | kritika660/Aurela-jewelery ★0, wittwiktor7-png/aurela ★0, queensh4/Aurela ★0 | 🟤 51–200 |
| Elaria | 164 | 10 | свободен | iKuriyalA/Elaria ★3, Yogesh-1209/Elaria ★0, RyanLeonildo13/Elaria ★0 | 🟤 51–200 |
| Novira | 190 | 10 | свободен | mohamedamin5382-ui/novira ★0, irjahnkhodro-hub/Novira ★0, dic0v/novira ★0 | 🟤 51–200 |
| Ondine | 202 | 10 | занят | wevm/ondine ★460, ShayneYeorg/Ondine ★6, ptimizeroracle/ondine ★7 | 🔴 201+ |
| Azora | 243 | 9 | занят | AZCompTox/AZOrange ★23, Azora-OS/azora ★2, ahmedllp26-ui/AZORA ★0 | 🔴 201+ |
| Tamira | 254 | 9 | занят | NathenaelTamirat/TamiratBizuneh ★4, JavaGod69killer/Tamira ★0, kkrrishnan/tamira ★0 | 🔴 201+ |
| Aerin | 266 | 10 | свободен | greenwhale00/aerin ★0, aerin2824/aerin ★0, japarado/aerin ★0 | 🔴 201+ |
| Veloria | 396 | 9 | занят | PeterBooker/veloria ★28, MAIDENMI/Veloria ★2, DevStar1016/veloria ★3 | 🔴 201+ |
| Lumira | 416 | 3 | занят | SAP-archive/lumira-extension-viz ★83, muhammedfidann06/lumira ★20, fholgado/simhub-lumirank-display ★22 | 🔴 201+ |
| Viridia | 490 | 0 | свободен | FSecureLABS/ViridianFuzzer ★140, viridia/quill ★203, viridia/faery-tale-amiga ★117 | 🔴 201+ |
| Velmora | 603 | 9 | занят | emreocell/velmora ★7, Av1ralS1ngh/Velmora ★3, charlesdove977/claude-velmora ★2 | 🔴 201+ |
| Adira | 610 | 7 | свободен | Anayverma/AdiraInterface ★4, mauricefikry-adira/ms-register ★1, Hemant9808/adiray-web ★1 | 🔴 201+ |
| Vaira | 624 | 10 | свободен | rfk777/Vaira ★0, creisey/vaira ★0, VairaPandiyan/VAIRA ★0 | 🔴 201+ |
| Looma | 681 | 6 | занят | Saksham1387/Looma ★23, JustVugg/loomabase ★97, looma/Looma-II ★8 | 🔴 201+ |
| Kyria | 697 | 2 | свободен | splitkb/kyria ★364, Kyria/EsiPy ★115, Kyria/LazyBlacksmith ★58 | 🔴 201+ |
| Vespera | 714 | 8 | занят | VectorBits/Vespera ★74, vespera-labs/Vespera ★0, dev-five-git/vespera ★31 | 🔴 201+ |
| Lumea | 743 | 9 | занят | lumea/Zandagort_hu ★5, JohnSanusi/LUMEA ★2, waniakart/Lumea ★0 | 🔴 201+ |
| Kanso | 1117 | 7 | занят | kanso/kanso ★488, rivertwilight/kanso ★86, kris-ellery/Kanso ★54 | 🔴 201+ |
| Vireo | 1174 | 8 | занят | twitter/vireo ★956, single-cell-genetics/vireo ★110, TexasDigitalLibrary/Vireo ★54 | 🔴 201+ |
| Liora | 1242 | 8 | занят | naruyaizumi/liora ★110, alwin-m/liora ★17, Jannchie/liora ★33 | 🔴 201+ |
| Velar | 1331 | 4 | занят | Velar-Bonds/Velar ★12, sherlock-audit/2024-08-velar-artha-judging ★32, velarx-project/velarx ★23 | 🔴 201+ |
| Veyra | 1999 | 6 | занят | gybeyond1/Veyra ★328, Likely7/Veyra-NRVideo ★7430, miladicode823-coder/VEYRA ★18 | 🔴 201+ |
| Velora | 7088 | 9 | занят | Kingler16/Velora ★53, FortyXD/Velora ★52, sushilk1991/velora ★23 | 🔴 201+ |
| Vela | 14825 | 8 | занят | LuxAlgo/Vela ★1841, PimpinPumpkin/Vela ★3252, heider-x/vela ★595 | 🔴 201+ |
| Loom | 15724 | 10 | занят | openjdk/loom ★2020, valkor-ai/loom ★1754, tokio-rs/loom ★2928 | 🔴 201+ |

---

## 7. Решение (02.01.2027)

**Выбрано имя: Mirvella** (произносится Мирве́лла; `mir` — мир/покой, `vella` — красота).

Почему оно:
- 0 репозиториев GitHub с `mirvella` в названии, npm-пакет свободен, `.io/.app/.dev` свободны (`.com` занят — для локального приложения допустимо);
- в вебе только маленький магазин `themirvella.com` (Mirevella), нет софта-конкурента и крупных брендов;
- 3 слога, легко пишется и читается на uk/ru/en, не привязано к «whiteboard» и не выглядит как мифологическое имя с переставленной буквой.

Отклонены финалисты: Soltira (рекомендация №1 скана), Vionira, Sylvena, Nereia, Veltina, Solvilia — свободны, но пользователь выбрал Mirvella.

Отклонённые имена из первого отчёта (Oberig, Kreida, Skelia, Polissia) и все 131 проверенных — см. таблицы выше.

Что закрепляется решением:
- написание латиницей единообразно: **Mirvella** (в коде — `mirvella`, `Mirvella`, идентификаторы `mirvellaHost`, CSS-классы `.mirvella-*`);
- версия ребренда: **2.0.0**, build 1 (отделяет от 1.2.5);
- `appId` electron-builder и внутренние origin (`app://kallisto`, `http://127.0.0.1:47832`) не меняются — иначе сломается автообновление с 1.2.5 и доступ к IndexedDB; меняется `productName`, каталог профиля `%APPDATA%\Mirvella` с миграцией из `%APPDATA%\Kallisto` при первом запуске;
- GitHub-репозиторий переименовывается в `DamaskkCode/mirvella` на этапе релиза (GitHub сохраняет редирект); ссылки в `package.json`, `electron/release.js`, README и скриптах обновляются.


