/* help.js — встроенное руководство Mirvella.
 *
 * Один диалог на обе страницы (доска и рабочий стол): разделы, карточки с
 * демонстрациями настоящего интерфейса, прогресс изучения и пошаговый экскурс
 * с подсветкой реальных элементов. Скриншоты, вырезанные панели и их геометрия
 * лежат в help/, help-spots.js; поверх них остаются только клик и действие.
 *
 * Контент лежит отдельно в help-content.js (uk/en/ru), поэтому здесь нет
 * текстов — только разметка, действия и состояние.
 *
 * Публичный API: window.WBHelp.open(sectionId?), close(), startTour().
 * Горячая клавиша: F1.
 */
(function (global) {
    'use strict';

    const STORE = 'kallisto-help-progress-v1';
    const PENDING_TOOL = 'kallisto-help-tool';
    const reduced = () => {
        try { return global.matchMedia('(prefers-reduced-motion: reduce)').matches; }
        catch (error) { return false; }
    };

    // Демонстрації крутяться без кінця. Їх можна зупинити, щоб вони не
    // відвертали увагу й не рухалися разом із reduced-motion.
    let motionPaused = false;

    function setMotionPaused(value) {
        motionPaused = !!value;
        ['help-dialog', 'help-lightbox'].forEach((id) => {
            const dialog = document.getElementById(id);
            if (!dialog) return;
            dialog.classList.toggle('is-motion-paused', motionPaused);
            dialog.querySelectorAll('svg').forEach((svg) => {
                if (typeof svg.pauseAnimations === 'function') {
                    if (motionPaused) svg.pauseAnimations();
                    else if (typeof svg.unpauseAnimations === 'function') svg.unpauseAnimations();
                }
            });
        });
        syncMotionControls();
    }

    function toggleMotion() {
        setMotionPaused(!motionPaused);
    }

    function syncMotionControls() {
        const meta = content() && content().meta;
        if (!meta) return;
        document.querySelectorAll('[data-help-motion-toggle]').forEach((button) => {
            const label = motionPaused ? tr(meta.motionPlay) : tr(meta.motionPause);
            button.innerHTML = icon(motionPaused ? 'play' : 'pause') + '<span>' + label + '</span>';
            button.setAttribute('aria-label', label);
            button.title = label;
        });
    }

    // ==================== Контент и язык ====================

    function content() { return global.WB_HELP_CONTENT || null; }

    function lang() {
        if (global.WBI18N && typeof global.WBI18N.getLang === 'function') {
            const value = global.WBI18N.getLang();
            if (value === 'uk' || value === 'en' || value === 'ru') return value;
        }
        return 'ru';
    }

    function tr(value) {
        if (!value) return '';
        if (typeof value === 'string') return value;
        return value[lang()] || value.ru || value.en || value.uk || '';
    }

    function isManager() {
        return !document.getElementById('board-title-text');
    }

    function metaSubtitle(data) {
        return isManager() ? (data.meta.subtitleManager || data.meta.subtitle) : data.meta.subtitle;
    }

    function metaTour(data) {
        return isManager() ? (data.meta.tourManager || data.meta.tour) : data.meta.tour;
    }

    function sections() {
        const data = content();
        if (!data) return [];
        return data.sections.filter((section) => !(section.managerOnly && !isManager()));
    }

    // ==================== Прогресс ====================

    let state = null;

    function loadState() {
        if (state) return state;
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (error) { stored = null; }
        state = stored && typeof stored === 'object' ? stored : {};
        if (!state.learned || typeof state.learned !== 'object') state.learned = {};
        return state;
    }

    function saveState(patch) {
        loadState();
        Object.assign(state, patch || {});
        try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (error) { /* приватный режим */ }
    }

    function isLearned(id) { return !!loadState().learned[id]; }

    function toggleLearned(id, value) {
        const data = loadState();
        if (value) data.learned[id] = 1;
        else delete data.learned[id];
        saveState();
        return !!data.learned[id];
    }

    function allTopics() {
        const list = [];
        sections().forEach((section) => {
            if (section.kind === 'keys') return;
            (section.topics || []).forEach((topic) => list.push(topic));
        });
        return list;
    }

    function progress() {
        const topics = allTopics();
        const learned = topics.filter((topic) => isLearned(topic.id)).length;
        return { total: topics.length, learned, percent: topics.length ? Math.round((learned / topics.length) * 100) : 0 };
    }

    // ==================== Живые демонстрации ====================
    //
    // Демонстрация — это настоящий скриншот приложения (светлый и тёмный,
    // uk/en/ru) с анимированной подсветкой нужного элемента. Так карточка
    // показывает реальный интерфейс, а не абстрактную картинку.
    //
    // Координаты сняты с окна 1440×900 (см. help/*.png). Регион — область,
    // которую подсвечиваем и приближаем; ring — кнопка, на которую «кликаем».

    const FRAME = { x: 0, y: 0, w: 1440, h: 900 };

    function geometry() {
        return global.WB_HELP_SPOTS || { hotspots: {}, panels: {} };
    }

    function hotspots(shot) {
        const byPage = (geometry().hotspots || {})[shot] || {};
        return byPage[lang()] || byPage.ru || byPage.en || byPage.uk || {};
    }

    function panelGeometry(name) {
        const byLang = (geometry().panels || {})[name] || {};
        return byLang[lang()] || byLang.ru || byLang.en || byLang.uk || null;
    }

    // shot — основной скриншот; region — что приблизить; ring — цель клика;
    // panel — настоящая вырезанная панель; target — элемент внутри неё.
    const DEMOS = {
        'board-plus': { shot: 'manager', panel: 'newboard', target: 'title', ring: 'create', zoom: 1.12, kind: 'newboard' },
        'tool-pick': { region: 'rail', ring: 'pen', zoom: 1.35, kind: 'toolpick' },
        pen: { region: 'work', ring: 'pen', zoom: 1.18, kind: 'pen' },
        present: { region: 'presentation', ring: 'presentation', zoom: 1.65, kind: 'present' },
        eraser: { region: 'work', ring: 'eraser', zoom: 1.18, kind: 'eraser' },
        shapes: {
            panel: 'shapes', target: 'rectangle', ring: 'rectangle', zoom: 1.35, kind: 'shapes',
            panelPhase: 'shape',
            extraPanels: [{ name: 'emoji', phase: 'emoji' }],
            spotPhases: [
                { panel: 'shapes', target: 'rectangle', phase: 'shape' },
                { panel: 'emoji', target: 'smiley', phase: 'emoji' }
            ]
        },
        // З 1.2.1 лінії об’єднані в кнопку з випадаючим меню: демо показує
        // справжній виліт і гладку кривую на полотні.
        line: { panel: 'line', target: 'curve', ring: 'curve', zoom: 1.22, kind: 'line' },
        // З'єднувач сам обирає точку причеплення: пульсуюче кільце на
        // найближчій точці контуру, звідти — гладке з'єднання до фігури.
        connector: { region: 'work', ring: 'connector', zoom: 1.18, kind: 'connector' },
        text: { region: 'work', ring: 'text', zoom: 1.18, kind: 'text' },
        laser: { region: 'work', ring: 'laser', zoom: 1.18, kind: 'laser' },
        select: { region: 'work', ring: 'select', zoom: 1.18, kind: 'select' },
        modes: { panel: 'settings-mode', target: 'segment', ring: 'segment', zoom: 1.08, kind: 'modes' },
        format: { panel: 'settings-format', target: 'size', ring: 'size', zoom: 1.08, kind: 'format' },
        grid: { panel: 'settings-grid', target: 'choice', ring: 'choice', zoom: 1.08, kind: 'grid' },
        theme: { region: 'theme', ring: 'theme', zoom: 1.9, kind: 'theme', themeSwap: true },
        'canvas-theme': { panel: 'settings', target: 'canvasTheme', ring: 'canvasThemeDark', zoom: 1.7, kind: 'canvas-theme' },
        'canvas-background': { panel: 'settings', target: 'surface', ring: 'surfaceColor', zoom: 1.55, kind: 'canvas-background' },
        pages: { panel: 'settings-format', target: 'count', ring: 'count', zoom: 1.08, kind: 'pages' },
        zoom: { region: 'zoom', ring: 'zoomFit', zoom: 1.9, kind: 'zoom' },
        image: { region: 'image', ring: 'image', zoom: 1.8, kind: 'image' },
        video: { region: 'video', ring: 'video', zoom: 1.8, kind: 'video' },
        graph: { regionRect: { x: 440, y: 250, w: 760, h: 400 }, ring: 'graph', zoom: 1.15, kind: 'graph' },
        circle: { region: 'unitCircle', ring: 'graph', zoom: 1.15, kind: 'circle' },
        export: { panel: 'export', target: 'formats', ring: 'formats', zoom: 1.06, kind: 'export' },
        settings: { panel: 'settings', ring: 'settings', zoom: 1, kind: 'settings' },
        layers: { panel: 'layers', target: 'list', ring: 'list', zoom: 1.5, kind: 'layers' },
        history: { panel: 'history', ring: 'history', zoom: 1.12, kind: 'history' },
        keys: { panel: 'shortcuts', target: 'list', ring: 'list', zoom: 1.12, kind: 'keys' },
        folders: { shot: 'manager', region: 'sidebar', ring: 'sidebar', zoom: 1.5, kind: 'folders' },
        search: { shot: 'manager', region: 'search', ring: 'search', zoom: 1.5, kind: 'search' },
        sync: { shot: 'manager', region: 'backup', ring: 'backup', zoom: 1.7, kind: 'sync' }
    };

    function demoCenter(rect) {
        return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    }

    /** Рамка-подсказка «клик сюда»: пульсирующее кольцо и точка. */
    function demoClick(x, y) {
        return '<g class="demo-click" transform="translate(' + x + ' ' + y + ')">' +
            '<circle class="demo-ring" r="22"></circle>' +
            '<circle class="demo-ring demo-ring--late" r="22"></circle>' +
            '<circle class="demo-dot" r="7"></circle>' +
        '</g>' +
        '<path class="demo-pointer" d="M0 0l17 6.5-6.4 2.6L7.5 16z" transform="translate(' + (x + 10) + ' ' + (y + 10) + ')"></path>';
    }

    /** Анимация поверх скриншота. Координаты — в системе 1440×900. */
    function demoOverlay(kind, ring, uid, ctx) {
        const id = String(uid || kind || 'demo').replace(/[^a-zA-Z0-9_-]/g, '-');
        const ringMark = ring ? demoClick(ring.x, ring.y) : '';
        const boardSpots = (ctx && ctx.board) || {};
        const panelAt = (ctx && ctx.panelAt) || (() => null);
        // Выделение на доске: пунктирная рамка снаружи объекта, квадратные ручки
        // 12×12, ручка поворота на 28 px выше верхней грани. Всё — как в
        // drawObjectSelection(), поэтому рамка ложится ровно на объект.
        const selection = (bounds, className) => {
            const pad = 10;
            const left = bounds.x - pad;
            const top = bounds.y - pad;
            const right = bounds.x + bounds.w + pad;
            const bottom = bounds.y + bounds.h + pad;
            const centreX = (left + right) / 2;
            const handle = (x, y) => '<rect class="demo-sel-handle" x="' + (x - 6) + '" y="' + (y - 6) +
                '" width="12" height="12"></rect>';
            return '<g class="' + className + '">' +
                '<rect class="demo-sel-frame" x="' + left + '" y="' + top + '" width="' + (right - left) +
                    '" height="' + (bottom - top) + '"></rect>' +
                handle(left, top) + handle(right, top) + handle(right, bottom) + handle(left, bottom) +
                '<path class="demo-sel-stem" d="M' + centreX + ' ' + top + 'V' + (bounds.y - 28) + '"></path>' +
                '<circle class="demo-sel-rotate" cx="' + centreX + '" cy="' + (bounds.y - 28) + '" r="8"></circle>' +
            '</g>';
        };
        const typedWord = lang() === 'uk' ? 'Привіт!' : (lang() === 'en' ? 'Hello!' : 'Привет!');
        const eraseMaskId = 'demo-erase-mask-' + id;
        const textClipId = 'demo-text-clip-' + id;
        const textCaretX = 540 + typedWord.length * 38;

        switch (kind) {
            case 'pen': {
                // Товщина суцільного штриха залежить від натиску або швидкості:
                // повільна ділянка товща, швидка — тонша. Стрічку будуємо вздовж
                // гладкої кривої: ширина плавно зменшується від початку до кінця.
                const pts = [[470, 560], [640, 430], [830, 555], [1050, 375]];
                const smoothPoints = (points, perSeg) => {
                    const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
                    const out = [];
                    for (let i = 0; i < points.length - 1; i++) {
                        const p0 = at(i - 1);
                        const p1 = at(i);
                        const p2 = at(i + 1);
                        const p3 = at(i + 2);
                        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
                        const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
                        for (let k = (i === 0 ? 0 : 1); k <= perSeg; k++) {
                            const t = k / perSeg;
                            const mt = 1 - t;
                            out.push([
                                mt * mt * mt * p1[0] + 3 * mt * mt * t * c1[0] + 3 * mt * t * t * c2[0] + t * t * t * p2[0],
                                mt * mt * mt * p1[1] + 3 * mt * mt * t * c1[1] + 3 * mt * t * t * c2[1] + t * t * t * p2[1]
                            ]);
                        }
                    }
                    return out;
                };
                const ribbon = (points, widthAt) => {
                    const left = [];
                    const right = [];
                    const last = points.length - 1;
                    for (let i = 0; i <= last; i++) {
                        const prev = points[Math.max(0, i - 1)];
                        const next = points[Math.min(last, i + 1)];
                        const tx = next[0] - prev[0];
                        const ty = next[1] - prev[1];
                        const len = Math.hypot(tx, ty) || 1;
                        const nx = -ty / len;
                        const ny = tx / len;
                        const half = widthAt(i / last) / 2;
                        left.push((points[i][0] + nx * half).toFixed(1) + ' ' + (points[i][1] + ny * half).toFixed(1));
                        right.push((points[i][0] - nx * half).toFixed(1) + ' ' + (points[i][1] - ny * half).toFixed(1));
                    }
                    return 'M' + left.join('L') + 'L' + right.reverse().join('L') + 'Z';
                };
                const stroke = ribbon(smoothPoints(pts, 30), (t) => 3 + 13 * Math.pow(1 - t, 1.35));
                const clipId = 'demo-pen-clip-' + id;
                const speedWord = lang() === 'uk' ? 'повільно → швидко' : (lang() === 'en' ? 'slow → fast' : 'медленно → быстро');
                const tipWidth = Math.round(speedWord.length * 9.6) + 30;
                return ringMark +
                    '<defs><clipPath id="' + clipId + '" clipPathUnits="userSpaceOnUse">' +
                        '<rect class="demo-pen-reveal" x="430" y="320" width="680" height="300"></rect>' +
                    '</clipPath></defs>' +
                    '<g clip-path="url(#' + clipId + ')">' +
                        '<path class="demo-pen-stroke" d="' + stroke + '"></path>' +
                    '</g>' +
                    '<circle class="demo-ink-dot" cx="1050" cy="375" r="7"></circle>' +
                    '<g class="demo-tooltip"><rect x="452" y="596" width="' + tipWidth + '" height="34" rx="8"></rect>' +
                    '<text x="466" y="619">' + esc(speedWord) + '</text></g>';
            }
            case 'eraser':
                return ringMark +
                    '<defs><mask id="' + eraseMaskId + '" maskUnits="userSpaceOnUse" x="520" y="360" width="660" height="240">' +
                        '<rect x="520" y="360" width="660" height="240" fill="#fff"></rect>' +
                        '<rect class="demo-erase-cut" x="830" y="360" width="300" height="240" fill="#000"></rect>' +
                    '</mask></defs>' +
                    '<g class="demo-erase" mask="url(#' + eraseMaskId + ')">' +
                        '<rect class="demo-object" x="560" y="390" width="270" height="180" rx="18"></rect>' +
                        '<path class="demo-object-line" d="M600 530l60-80 50 52 42-58 56 86"></path>' +
                    '</g>' +
                    '<rect class="demo-eraser" x="787" y="453" width="86" height="54" rx="12"></rect>';
            case 'line': {
                // Крива завжди гладка: кубічні Безьє крізь вузли (Catmull-Rom),
                // жодної прямої ділянки. Вузли видно — криву й полілінію можна
                // ставити кліками по точках.
                const pts = [[480, 620], [650, 420], [830, 560], [1040, 360]];
                const smooth = (points) => {
                    const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
                    let d = 'M' + points[0][0] + ' ' + points[0][1];
                    for (let i = 0; i < points.length - 1; i++) {
                        const p0 = at(i - 1);
                        const p1 = at(i);
                        const p2 = at(i + 1);
                        const p3 = at(i + 2);
                        const c1x = (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1);
                        const c1y = (p1[1] + (p2[1] - p0[1]) / 6).toFixed(1);
                        const c2x = (p2[0] - (p3[0] - p1[0]) / 6).toFixed(1);
                        const c2y = (p2[1] - (p3[1] - p1[1]) / 6).toFixed(1);
                        d += 'C' + c1x + ' ' + c1y + ' ' + c2x + ' ' + c2y + ' ' + p2[0] + ' ' + p2[1];
                    }
                    return d;
                };
                const anchors = pts.map((p) =>
                    '<circle class="demo-anchor" cx="' + p[0] + '" cy="' + p[1] + '" r="8"></circle>').join('');
                return ringMark +
                    '<g class="demo-line-smooth">' +
                        '<path class="demo-ink" pathLength="1" d="' + smooth(pts) + '"></path>' +
                        anchors +
                    '</g>';
            }
            case 'connector': {
                // Авто-якорь, як connectorAutoAnchorLocalPoint на дошці:
                // пульсуюче кільце на найближчій точці контуру, звідти
                // рисується гладке з'єднання до іншої фігури.
                return ringMark +
                    '<rect class="demo-object" x="520" y="392" width="210" height="140" rx="16"></rect>' +
                    '<rect class="demo-object" x="880" y="520" width="230" height="150" rx="16"></rect>' +
                    '<path class="demo-ink" pathLength="1" d="M730 462C812 474 806 566 880 590"></path>' +
                    '<circle class="demo-anchor" cx="880" cy="590" r="7"></circle>' +
                    '<g class="demo-click" transform="translate(730 462)">' +
                        '<circle class="demo-ring" r="20"></circle>' +
                        '<circle class="demo-dot" r="6"></circle>' +
                    '</g>';
            }
            case 'text':
                return ringMark +
                    '<defs><clipPath id="' + textClipId + '" clipPathUnits="userSpaceOnUse">' +
                        '<rect class="demo-text-reveal" x="532" y="388" width="380" height="110"></rect>' +
                    '</clipPath></defs>' +
                    '<rect class="demo-text-box" x="520" y="394" width="' + (typedWord.length * 38 + 90) + '" height="104" rx="12"></rect>' +
                    '<text class="demo-text" x="540" y="472" clip-path="url(#' + textClipId + ')">' + esc(typedWord) + '</text>' +
                    '<rect class="demo-text-caret" x="' + textCaretX + '" y="410" width="4" height="66" rx="2"></rect>';
            case 'laser':
                return ringMark +
                    '<path class="demo-laser-trail" d="M480 600c80-120 160 40 240-60s150 40 230-80"></path>' +
                    '<circle class="demo-laser-dot" cx="950" cy="460" r="10"></circle>';
            case 'select':
                // Рамка виділення протягується по об'єктах, потім їх об'єднує
                // спільна рамка: пунктир 4/4, квадратні ручки 12×12 і ручка
                // повороту — як drawGroupSelection() на дошці.
                return ringMark +
                    '<rect class="demo-object" x="560" y="400" width="180" height="120" rx="14"></rect>' +
                    '<rect class="demo-object" x="780" y="470" width="220" height="140" rx="14"></rect>' +
                    '<rect class="demo-select demo-select-marquee" x="530" y="370" width="510" height="280" rx="16"></rect>' +
                    selection({ x: 560, y: 400, w: 440, h: 210 }, 'demo-select-group');
            case 'toolpick': {
                const toolName = lang() === 'uk' ? 'Пензель' : (lang() === 'en' ? 'Brush' : 'Кисть');
                return ringMark +
                    '<g class="demo-tooltip"><rect x="62" y="188" width="140" height="34" rx="8"></rect>' +
                    '<text x="76" y="211">B · ' + esc(toolName) + '</text></g>';
            }
            case 'present':
                return ringMark +
                    '<rect class="demo-present-frame" x="70" y="155" width="1320" height="700" rx="18"></rect>' +
                    '<g class="demo-tooltip"><rect x="1050" y="96" width="132" height="30" rx="8"></rect><text x="1066" y="117">Shift + F</text></g>';
            case 'shapes': {
                const tile = ((panelAt('shapes') || {}).targets || {}).rectangle || { x: 67, y: 202, w: 60, h: 60 };
                const smiley = ((panelAt('emoji') || {}).targets || {}).smiley || { x: 65, y: 545, w: 37, h: 37 };
                const rail = (key, fallback) => demoCenter(boardSpots[key] || fallback);
                const shapesButton = rail('shapes', { x: 8, y: 449, w: 38, h: 38 });
                const emojiButton = rail('emoji', { x: 8, y: 489, w: 38, h: 38 });
                const selectButton = rail('select', { x: 8, y: 110, w: 38, h: 38 });
                // Объекты стоят в видимой части полотна: рамка выделения
                // рисуется по их настоящим экранным координатам.
                const shapeBox = { x: 600, y: 360, w: 180, h: 180 };
                const emojiBox = { x: 848, y: 430, w: 72, h: 72 };
                const emojiSrc = global.WBEmoji && typeof global.WBEmoji.url === 'function'
                    ? global.WBEmoji.url('😀') : '';
                const emojiArt = emojiSrc
                    ? '<image class="demo-emoji-art" href="' + esc(emojiSrc) + '" x="' + emojiBox.x +
                        '" y="' + emojiBox.y + '" width="' + emojiBox.w + '" height="' + emojiBox.h +
                        '" preserveAspectRatio="xMidYMid meet"></image>'
                    : '<text class="demo-emoji-glyph" x="' + (emojiBox.x + emojiBox.w / 2) + '" y="' +
                        (emojiBox.y + emojiBox.h / 2) + '" text-anchor="middle" dominant-baseline="middle">😀</text>';
                return '<g class="demo-tool-click demo-tool-click--shape">' +
                        demoClick(shapesButton.x, shapesButton.y) +
                    '</g>' +
                    '<g class="demo-tile-fade demo-tile-fade--shape">' +
                        '<rect class="demo-shape-tile-ring" x="' + tile.x + '" y="' + tile.y + '" width="' + tile.w +
                            '" height="' + tile.h + '" rx="11"></rect>' +
                    '</g>' +
                    '<g class="demo-catalog-click demo-catalog-click--shape">' +
                        demoClick(tile.x + tile.w / 2, tile.y + tile.h / 2) +
                    '</g>' +
                    '<g class="demo-canvas-click demo-canvas-click--shape">' +
                        demoClick(shapeBox.x, shapeBox.y) +
                    '</g>' +
                    '<g class="demo-shape-object">' +
                        '<rect class="demo-object demo-object--shape" x="' + shapeBox.x + '" y="' + shapeBox.y +
                            '" width="' + shapeBox.w + '" height="' + shapeBox.h + '"></rect>' +
                    '</g>' +
                    '<g class="demo-tooltip demo-shift-tip demo-shift-tip--shape">' +
                        '<rect x="' + (shapeBox.x + shapeBox.w + 34) + '" y="' + (shapeBox.y + 54) +
                            '" width="86" height="34" rx="8"></rect>' +
                        '<text x="' + (shapeBox.x + shapeBox.w + 50) + '" y="' + (shapeBox.y + 77) + '">Shift</text>' +
                    '</g>' +
                    '<g class="demo-select-click demo-select-click--shape">' +
                        demoClick(selectButton.x, selectButton.y) +
                    '</g>' +
                    '<g class="demo-object-click demo-object-click--shape">' +
                        demoClick(shapeBox.x + shapeBox.w / 2, shapeBox.y + shapeBox.h / 2) +
                    '</g>' +
                    selection(shapeBox, 'demo-shape-select') +
                    '<g class="demo-tool-click demo-tool-click--emoji">' +
                        demoClick(emojiButton.x, emojiButton.y) +
                    '</g>' +
                    '<g class="demo-tile-fade demo-tile-fade--emoji">' +
                        '<rect class="demo-emoji-tile-ring" x="' + smiley.x + '" y="' + smiley.y + '" width="' +
                            smiley.w + '" height="' + smiley.h + '" rx="9"></rect>' +
                    '</g>' +
                    '<g class="demo-catalog-click demo-catalog-click--emoji">' +
                        demoClick(smiley.x + smiley.w / 2, smiley.y + smiley.h / 2) +
                    '</g>' +
                    '<g class="demo-canvas-click demo-canvas-click--emoji">' +
                        demoClick(emojiBox.x + emojiBox.w / 2, emojiBox.y + emojiBox.h / 2) +
                    '</g>' +
                    '<g class="demo-emoji-object">' + emojiArt + '</g>' +
                    '<g class="demo-select-click demo-select-click--emoji">' +
                        demoClick(selectButton.x, selectButton.y) +
                    '</g>' +
                    '<g class="demo-object-click demo-object-click--emoji">' +
                        demoClick(emojiBox.x + emojiBox.w / 2, emojiBox.y + emojiBox.h / 2) +
                    '</g>' +
                    selection(emojiBox, 'demo-emoji-select');
            }
            case 'modes':
            case 'format':
            case 'grid':
                return ringMark;
            case 'theme':
                // Перемикач сонце/місяць: справжній цикл клік → світла тема →
                // пауза → клік → повернення. Самі знімки змінюються кросфейдом
                // (див. .help-demo--theme-swap), полотно при цьому не змінюється.
                return '<g class="demo-theme-click demo-theme-click--first">' + demoClick(ring.x, ring.y) + '</g>' +
                    '<g class="demo-theme-click demo-theme-click--second">' + demoClick(ring.x, ring.y) + '</g>';
            case 'canvas-theme': {
                const dark = ((panelAt('settings') || {}).targets || {}).canvasThemeDark ||
                    { x: 838, y: 392, w: 295, h: 66 };
                return ringMark +
                    '<rect class="demo-theme-choice-frame" x="' + dark.x + '" y="' + dark.y +
                        '" width="' + dark.w + '" height="' + dark.h + '" rx="12"></rect>';
            }
            case 'canvas-background': {
                const surface = ((panelAt('settings') || {}).targets || {});
                const swatch = surface.surfaceColor || { x: 533, y: 591, w: 69, h: 69 };
                const texture = surface.surfaceTexture || { x: 533, y: 696, w: 143, h: 84 };
                const picker = surface.surface || { x: 533, y: 503, w: 600, h: 371 };
                return ringMark +
                    '<rect class="demo-surface-frame" x="' + picker.x + '" y="' + picker.y + '" width="' +
                        picker.w + '" height="' + picker.h + '" rx="12"></rect>' +
                    '<rect class="demo-surface-focus" x="' + swatch.x + '" y="' + swatch.y + '" width="' +
                        swatch.w + '" height="' + swatch.h + '" rx="9"></rect>' +
                    '<rect class="demo-surface-texture" x="' + texture.x + '" y="' + texture.y + '" width="' +
                        texture.w + '" height="' + texture.h + '" rx="9"></rect>';
            }
            case 'pages':
                return ringMark;
            case 'zoom':
                return ringMark +
                    '<g class="demo-tooltip demo-tooltip--wide"><rect x="1090" y="740" width="130" height="42" rx="10"></rect>' +
                    '<text x="1114" y="768">150%</text></g>' +
                    '<rect class="demo-zoom-frame" x="120" y="210" width="1120" height="560" rx="14"></rect>';
            case 'image':
                return ringMark +
                    '<g class="demo-media"><rect class="demo-media-bg" x="500" y="380" width="380" height="250" rx="14"></rect>' +
                    '<circle class="demo-media-sun" cx="566" cy="434" r="18"></circle>' +
                    '<path class="demo-media-mountain" d="M520 610l96-116 62 70 50-54 72 100"></path>' +
                    '<rect class="demo-media-handle" x="500" y="380" width="380" height="250" rx="14"></rect></g>';
            case 'video':
                return ringMark +
                    '<g class="demo-media"><rect class="demo-media-bg" x="500" y="380" width="440" height="250" rx="14"></rect>' +
                    '<circle class="demo-play" cx="720" cy="505" r="46"></circle>' +
                    '<path class="demo-play-tri" d="M708 482l34 23-34 23z"></path>' +
                    '<rect class="demo-media-handle" x="500" y="380" width="440" height="250" rx="14"></rect></g>';
            case 'graph': {
                // Справжнє полотно графіка: 1 одиниця = 32 px, як у drawGraph(),
                // сітка по цілих значеннях, осі, числа, легенда функції зверху
                // зліва й крива кольору першої функції (#E11D48). Криві
                // рахуються з реальних формул, тому sin — синусоїда, а не зигзаг.
                const box = { x: 440, y: 250, w: 760, h: 400 };
                const unit = 32;
                const halfW = box.w / 2;
                const halfH = box.h / 2;
                const curveLimit = halfH + 80;
                const firstX = Math.ceil(-halfW / unit);
                const lastX = Math.floor(halfW / unit);
                const firstY = Math.ceil(-halfH / unit);
                const lastY = Math.floor(halfH / unit);
                const clipId = 'demo-graph-clip-' + id;
                const sampleCurve = (fn) => {
                    let d = '';
                    let open = false;
                    for (let px = 0; px <= box.w; px += 2) {
                        const value = fn((px - halfW) / unit);
                        if (!Number.isFinite(value)) { open = false; continue; }
                        // Точки за межами полотна підрізає clipPath, але для
                        // інтерполяції тримаємо їх у розумних координатах.
                        const offset = Math.max(-curveLimit, Math.min(curveLimit, value * unit));
                        d += (open ? 'L' : 'M') + (box.x + px) + ' ' + (box.y + halfH - offset).toFixed(1);
                        open = true;
                    }
                    return d;
                };
                const sine = sampleCurve(Math.sin);
                const parabola = sampleCurve((x) => x * x);
                // Легенда — та сама строка, що малює застосунок: 15px, смужка
                // кольору функції зліва, напівпрозоре тло рядка.
                const legendWidth = (text) => {
                    let width = text.length * 8;
                    try {
                        const probe = document.createElement('canvas').getContext('2d');
                        probe.font = '15px "KaTeX_Main", "Cambria Math", "Times New Roman", serif';
                        width = probe.measureText(text).width;
                    } catch (error) { /* без canvas лишається оцінка */ }
                    return Math.min(box.w - 10, Math.round(width) + 12);
                };
                const legend = (text, className) => {
                    const rowX = box.x + 5;
                    const rowY = box.y + 5;
                    return '<g class="' + className + '">' +
                        '<rect class="demo-graph-legend-bg" x="' + rowX + '" y="' + rowY + '" width="' +
                            legendWidth(text) + '" height="20" rx="2"></rect>' +
                        '<rect x="' + rowX + '" y="' + rowY + '" width="2" height="20" fill="#E11D48"></rect>' +
                        '<text class="demo-graph-legend-text" x="' + (rowX + 7) + '" y="' + (rowY + 10) +
                            '" dominant-baseline="middle">' + esc(text) + '</text>' +
                    '</g>';
                };
                const grid = [];
                for (let value = firstX; value <= lastX; value++) {
                    const gx = box.x + halfW + value * unit;
                    grid.push('M' + gx + ' ' + box.y + 'V' + (box.y + box.h));
                }
                for (let value = firstY; value <= lastY; value++) {
                    const gy = box.y + halfH + value * unit;
                    grid.push('M' + box.x + ' ' + gy + 'H' + (box.x + box.w));
                }
                const ticks = [];
                for (let value = firstX; value <= lastX; value++) {
                    if (value === 0) continue;
                    ticks.push('<text x="' + (box.x + halfW + value * unit) + '" y="' + (box.y + halfH + 4) +
                        '" text-anchor="middle" dominant-baseline="hanging">' + value + '</text>');
                }
                for (let value = firstY; value <= lastY; value++) {
                    if (value === 0) continue;
                    ticks.push('<text x="' + (box.x + halfW - 5) + '" y="' + (box.y + halfH + value * unit) +
                        '" text-anchor="end" dominant-baseline="middle">' + (-value) + '</text>');
                }
                const morph = reduced() ? '' :
                    '<animate attributeName="d" dur="7s" repeatCount="indefinite" calcMode="spline"' +
                        ' keyTimes="0;0.34;0.52;0.88;1"' +
                        ' values="' + sine + ';' + sine + ';' + parabola + ';' + parabola + ';' + sine + '"' +
                        ' keySplines="0 0 1 1;0.4 0 0.2 1;0 0 1 1;0.4 0 0.2 1"></animate>';
                return ringMark +
                    '<defs><clipPath id="' + clipId + '"><rect x="' + box.x + '" y="' + box.y +
                        '" width="' + box.w + '" height="' + box.h + '"></rect></clipPath></defs>' +
                    '<rect class="demo-graph-frame" x="' + box.x + '" y="' + box.y + '" width="' + box.w +
                        '" height="' + box.h + '"></rect>' +
                    '<g clip-path="url(#' + clipId + ')">' +
                        '<path class="demo-graph-grid" d="' + grid.join('') + '"></path>' +
                        '<path class="demo-graph-axis" d="M' + (box.x + halfW) + ' ' + box.y + 'V' +
                            (box.y + box.h) + 'M' + box.x + ' ' + (box.y + halfH) + 'H' + (box.x + box.w) + '"></path>' +
                        '<g class="demo-graph-ticks">' + ticks.join('') + '</g>' +
                        // Підписи осей — як у drawGraphImpl(): «y» над віссю,
                        // «x» на кінці горизонтальної осі.
                        '<text class="demo-graph-axis-label" x="' + (box.x + halfW + 12) + '" y="' +
                            (box.y + 10) + '" text-anchor="end" dominant-baseline="middle">y</text>' +
                        '<text class="demo-graph-axis-label" x="' + (box.x + box.w - 8) + '" y="' +
                            (box.y + halfH - 12) + '" text-anchor="end" dominant-baseline="middle">x</text>' +
                        '<path class="demo-graph-curve" d="' + sine + '">' + morph + '</path>' +
                        legend('y = sin(x)', 'demo-graph-label demo-graph-label--sine') +
                        legend('y = x²', 'demo-graph-label demo-graph-label--parabola') +
                    '</g>';
            }
            case 'circle': {
                // Полотно единичной окружности снято с живой доски: рамка
                // акцента и сам рисунок стоят точно по объекту.
                const box = boardSpots.unitCircle || { x: 489, y: 266, w: 482, h: 482 };
                const cx = box.x + box.w / 2;
                const cy = box.y + box.h / 2;
                const radius = window.UnitCircleLayout
                    ? window.UnitCircleLayout.radiusFor(box.w, box.h, {})
                    : Math.min(box.w, box.h) / 2 - 86;
                const extent = radius + (window.UnitCircleLayout
                    ? window.UnitCircleLayout.LABEL_RING + window.UnitCircleLayout.AXIS_EXTRA
                    : 58);
                const point = { x: cx + radius * Math.SQRT1_2, y: cy - radius * Math.SQRT1_2 };
                return ringMark +
                    '<g class="demo-circle"><circle class="demo-circle-line" cx="' + cx + '" cy="' + cy +
                        '" r="' + radius + '"></circle>' +
                    '<path class="demo-axis" d="M' + (cx - extent) + ' ' + cy + 'h' + (extent * 2) +
                        'M' + cx + ' ' + (cy - extent) + 'v' + (extent * 2) + '"></path>' +
                    '<path class="demo-radius" d="M' + cx + ' ' + cy + 'L' + point.x + ' ' + point.y + '"></path>' +
                    '<circle class="demo-point" cx="' + point.x + '" cy="' + point.y + '" r="10"></circle>' +
                    '<text class="demo-label" x="' + (point.x + 14) + '" y="' + (point.y - 12) + '">sin</text>' +
                    '<text class="demo-label" x="' + (cx + 30) + '" y="' + (cy - 10) + '">cos</text></g>';
            }
            case 'export':
            case 'settings':
            case 'layers':
            case 'history':
            case 'keys':
                return ringMark;
            case 'folders':
                return ringMark +
                    '<g class="demo-folder-mark"><path d="M70 236h54l12 14h70v56H70z"></path>' +
                    '<path class="demo-folder-tab" d="M70 236h54l12 14"></path></g>' +
                    '<g class="demo-tooltip"><rect x="220" y="244" width="150" height="34" rx="8"></rect><text x="236" y="267">Folders</text></g>';
            case 'search':
                return ringMark +
                    '<rect class="demo-focus" x="308" y="169" width="1104" height="38" rx="10"></rect>' +
                    '<text class="demo-type" x="330" y="195">Aa</text>' +
                    '<rect class="demo-caret" x="364" y="178" width="2" height="20"></rect>';
            case 'sync':
                return ringMark +
                    '<path class="demo-sync" d="M1130 92a54 54 0 0 1 84-6"></path>' +
                    '<path class="demo-sync-arrow" d="M1218 74v16h-16"></path>' +
                    '<path class="demo-sync demo-sync--late" d="M1298 118a54 54 0 0 1-84 6"></path>' +
                    '<path class="demo-sync-arrow" d="M1210 136v-16h16"></path>';
            case 'newboard':
                return ringMark;
            default:
                return ringMark;
        }
    }

    function demoImage(shot, theme) {
        return 'help/' + shot + '-' + theme + '-' + lang() + '.png';
    }

    function paddedRect(rect, padding) {
        const pad = padding || 0;
        const x = Math.max(0, rect.x - pad);
        const y = Math.max(0, rect.y - pad);
        return {
            x,
            y,
            w: Math.min(1440, rect.x + rect.w + pad) - x,
            h: Math.min(900, rect.y + rect.h + pad) - y
        };
    }

    function panelImages(name, rect, phase) {
        const style = 'left:' + (rect.x / 14.4).toFixed(4) + '%;top:' + (rect.y / 9).toFixed(4) +
            '%;width:' + (rect.w / 14.4).toFixed(4) + '%;height:' + (rect.h / 9).toFixed(4) + '%';
        const phaseClass = phase ? ' demo-panel--phase-' + phase : '';
        return ['dark', 'light'].map((theme) =>
            '<img class="help-ui-panel help-ui-panel--' + theme + phaseClass + '" style="' + style + '" ' +
            'src="' + demoImage('ui-' + name, theme) + '" alt="" width="' + Math.round(rect.w) +
            '" height="' + Math.round(rect.h) + '" loading="lazy" decoding="async">'
        ).join('');
    }

    /**
     * «Пігулка» підказки мусить бути ширшою за текст у будь-якій мові: ширина
     * рахалась за довжиною рядка (9,6 px на символ), і жирна кирилиця в неї
     * не вміщувалась — текст виходив за заливку. Вимірюємо реальний текст
     * getBBox і лише розширюємо прямокутник, якщо він вузький.
     */
    function fitTooltipRects(root) {
        if (!root || typeof root.querySelectorAll !== 'function') return;
        root.querySelectorAll('.demo-tooltip').forEach((tip) => {
            const rect = tip.querySelector('rect');
            const text = tip.querySelector('text');
            if (!rect || !text || typeof text.getBBox !== 'function') return;
            let box;
            try { box = text.getBBox(); } catch (error) { return; }
            if (!box || !box.width) return;
            const x = Number(rect.getAttribute('x')) || 0;
            const width = Number(rect.getAttribute('width')) || 0;
            const padRight = 14;
            const needed = box.x + box.width + padRight;
            if (needed > x + width) rect.setAttribute('width', String(Math.ceil(needed - x)));
        });
    }

    function renderDemo(name, topicId, topicTitle) {
        const cfg = DEMOS[name] || DEMOS.pen;
        const shot = cfg.shot || 'board';
        const spots = hotspots(shot);
        const panel = cfg.panel ? panelGeometry(cfg.panel) : null;
        const panelRect = panel && panel.rect;
        const targets = (panel && panel.targets) || {};
        // Настоящие вырезы панелей: основная и дополнительные (в карточке
        // «Фігури та емодзі» за одним циклом идут две панели).
        const panelEntries = [];
        if (panel) panelEntries.push({ name: cfg.panel, geom: panel, phase: cfg.panelPhase || null });
        (cfg.extraPanels || []).forEach((extra) => {
            const geom = panelGeometry(extra.name);
            if (geom) panelEntries.push({ name: extra.name, geom, phase: extra.phase || null });
        });
        const region = panelRect || spots[cfg.region] || cfg.regionRect || spots.work || spots.list || FRAME;
        const highlighted = targets[cfg.target] || region;
        const ringSpot = targets[cfg.ring] || spots[cfg.ring] || highlighted;
        const ring = demoCenter(ringSpot);
        const focus = demoCenter(region);
        const zoom = cfg.zoom || 1.5;
        const spot = paddedRect(highlighted, 8);
        // Акцентная рамка может переезжать с одной панели на другую: у каждой
        // фазы свой прямоугольник, снятый с настоящей плитки каталога.
        const spotEntries = [];
        (cfg.spotPhases || []).forEach((entry) => {
            const geom = panelGeometry(entry.panel);
            const rect = geom && geom.targets && geom.targets[entry.target];
            if (rect) spotEntries.push({ rect: paddedRect(rect, 8), phase: entry.phase });
        });
        if (!spotEntries.length) spotEntries.push({ rect: spot, phase: null });

        // Сцена приближает нужную область, но кнопка с курсором всегда остаётся
        // в кадре — даже когда она находится на противоположном краю окна.
        const viewW = 1440 / zoom;
        const viewH = 900 / zoom;
        const cameraMargin = 42;
        let left = focus.x - viewW / 2;
        let top = focus.y - viewH / 2;
        left = Math.max(Math.min(left, ring.x - cameraMargin), ring.x - viewW + cameraMargin);
        top = Math.max(Math.min(top, ring.y - cameraMargin), ring.y - viewH + cameraMargin);
        left = Math.min(Math.max(left, 0), 1440 - viewW);
        top = Math.min(Math.max(top, 0), 900 - viewH);
        const shiftX = (-left / 1440 * 100).toFixed(3);
        const shiftY = (-top / 900 * 100).toFixed(3);

        const style = '--demo-zoom:' + zoom + ';--demo-shift-x:' + shiftX + '%;--demo-shift-y:' + shiftY + '%';
        const overlay = demoOverlay(cfg.kind, ring, topicId, { board: spots, panelAt: panelGeometry });
        const dimPath = 'M0 0H1440V900H0Z M' + spot.x + ' ' + spot.y + 'H' + (spot.x + spot.w) +
            'V' + (spot.y + spot.h) + 'H' + spot.x + 'Z';
        // Модальный диалог затемняет всё полотно. Настоящий снимок панели
        // кладётся ПОВЕРХ затемнения, а рамка и курсор — ещё выше.
        const dim = panel
            ? '<rect class="demo-dim demo-dim--panel" x="0" y="0" width="1440" height="900"></rect>'
            : '<path class="demo-dim" fill-rule="evenodd" d="' + dimPath + '"></path>';
        const panelFrame = panel && targets[cfg.target]
            ? '<rect class="demo-panel-frame' + (cfg.panelPhase ? ' demo-panel-frame--phase-' + cfg.panelPhase : '') +
                '" x="' + panelRect.x + '" y="' + panelRect.y + '" width="' +
                panelRect.w + '" height="' + panelRect.h + '" rx="14"></rect>'
            : '';
        const spotMarkup = spotEntries.map((entry) =>
            '<rect class="demo-spot' + (entry.phase ? ' demo-spot--phase-' + entry.phase : '') +
            '" x="' + entry.rect.x + '" y="' + entry.rect.y + '" width="' + entry.rect.w +
            '" height="' + entry.rect.h + '" rx="14"></rect>'
        ).join('');

        const zoomLabel = tr(content().meta.enlarge) + (topicTitle ? ': ' + topicTitle : '');
        return '<div class="help-demo' + (panel ? ' help-demo--panel' : '') +
            (cfg.themeSwap ? ' help-demo--theme-swap' : '') + '" style="' + style + '">' +
            '<div class="help-demo-stage" aria-hidden="true">' +
                '<img class="help-shot help-shot--dark" src="' + demoImage(shot, 'dark') + '" alt="" width="1440" height="900" loading="lazy" decoding="async">' +
                '<img class="help-shot help-shot--light" src="' + demoImage(shot, 'light') + '" alt="" width="1440" height="900" loading="lazy" decoding="async">' +
                '<svg class="help-demo-shade" viewBox="0 0 1440 900" focusable="false">' + dim + '</svg>' +
                panelEntries.map((entry) => panelImages(entry.name, entry.geom.rect, entry.phase)).join('') +
                '<svg class="help-demo-overlay" viewBox="0 0 1440 900" focusable="false">' +
                    panelFrame +
                    spotMarkup +
                    overlay +
                '</svg>' +
            '</div>' +
            (topicId
                ? '<button type="button" class="help-demo-zoom" data-help-zoom="' + topicId + '" aria-label="' + zoomLabel + '" title="' + tr(content().meta.enlargeHint) + '">' +
                    '<span class="help-demo-zoom-chip">' + icon('expand') + '<span>' + tr(content().meta.enlarge) + '</span></span>' +
                '</button>'
                : '') +
        '</div>';
    }

    // ==================== Разметка ====================

    function icon(name) {
        const paths = {
            spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
            pen: '<path d="m14 4 6 6-9 9-6 1 1-6Z"/><path d="m12 6 6 6"/>',
            pages: '<path d="M8 3h8l4 4v14H8z"/><path d="M16 3v4h4"/><path d="M4 7v14h3"/>',
            media: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
            sliders: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="17" r="2"/>',
            folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
            keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="3"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"/>',
            close: '<path d="m6 6 12 12M18 6 6 18"/>',
            arrow: '<path d="M7 17 17 7"/><path d="M9 7h8v8"/>',
            check: '<path d="m5 12 4 4 10-10"/>',
            tour: '<path d="M4 12h10"/><path d="m10 8 4 4-4 4"/><circle cx="18" cy="12" r="2.5"/>',
            expand: '<path d="M9 4H4v5"/><path d="M15 4h5v5"/><path d="M20 15v5h-5"/><path d="M4 15v5h5"/>',
            pause: '<path d="M8 5v14M16 5v14"/>',
            play: '<path d="m8 5 11 7-11 7Z"/>',
            back: '<path d="M11 6l-6 6 6 6"/><path d="M5 12h14"/>'
        };
        return '<svg class="help-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (paths[name] || paths.spark) + '</svg>';
    }

    // Экранирование текста перед вставкой в innerHTML.
    const HTML_AMP = String.fromCharCode(38);

    function esc(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, HTML_AMP + 'amp;')
            .replace(/</g, HTML_AMP + 'lt;')
            .replace(/>/g, HTML_AMP + 'gt;')
            .replace(/"/g, HTML_AMP + 'quot;');
    }

    /**
     * Одна комбінація: Ctrl+Shift+Z показується як три окремі клавіші з
     * явним «+» між ними. Це важливо: сусідні клавіши без оператора можна
     * сплутати з двома незалежними діями.
     */
    function combinationMarkup(keys) {
        if (!keys || !keys.length) return '';
        const parts = keys.map((key) => String(key)).filter(Boolean);
        if (!parts.length) return '';
        const markup = [];
        parts.forEach((part, index) => {
            if (part === '+') {
                markup.push('<span class="help-key-join" aria-hidden="true">+</span>');
                return;
            }
            markup.push('<kbd>' + esc(part) + '</kbd>');
            const next = parts[index + 1];
            if (next && next !== '+') {
                markup.push('<span class="help-key-join" aria-hidden="true">+</span>');
            }
        });
        return '<span class="help-keys help-keys--combo">' + markup.join('') + '</span>';
    }

    function keycaps(keys) {
        return combinationMarkup(keys);
    }

    // ==================== Комбинации клавиш ====================
    /*
     * Справка показывает реальные комбинации пользователя, а не только
     * заводские: на доске источник истины — приложение, на рабочем столе
     * app.js не загружен, поэтому берём сохранённые слоты из localStorage
     * (хранилище общее для обеих страниц).
     */

    const SHORTCUT_STORAGE_KEY = 'whiteboard-tool-shortcuts';
    const SHORTCUT_PEN = 'Pen';
    const SHORTCUT_PEN_ERASER = 'PenEraser';

    function shortcutDefaultsMap() {
        const data = content();
        const defaults = new Map();
        ((data && data.shortcuts) || []).forEach((group) => {
            (group.items || []).forEach((item) => {
                if (!item.action) return;
                defaults.set(item.action, item.keys || []);
            });
        });
        return defaults;
    }

    function shortcutBindings() {
        const defaults = shortcutDefaultsMap();
        const api = global.WBShortcuts;
        if (api && typeof api.snapshot === 'function') {
            try {
                const snapshot = api.snapshot();
                const list = Array.isArray(snapshot) ? snapshot : (snapshot.actions || []);
                const map = new Map();
                list.forEach((entry) => {
                    map.set(entry.id, { slots: entry.slots || [], defaults: entry.defaults || [] });
                });
                if (map.size) return map;
            } catch (error) { /* читаем из localStorage */ }
        }

        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(SHORTCUT_STORAGE_KEY) || '{}') || {}; }
        catch (error) { saved = {}; }
        const map = new Map();
        defaults.forEach((keys, id) => {
            const raw = saved[id];
            const combo = (keys || []).join('+');
            let slots;
            if (Array.isArray(raw)) slots = raw.slice(0, 2);
            else if (typeof raw === 'string' && raw) slots = [raw];
            else slots = [combo];
            map.set(id, { slots, defaults: [combo, ''] });
        });
        return map;
    }

    function shortcutSlots(entry) {
        const slots = (entry && entry.slots) || [];
        return [slots[0] || '', slots[1] || ''];
    }

    /** 'стандарт' | 'ваша' | 'не призначено' — по слотам і заводським значенням. */
    function shortcutState(entry) {
        const slots = shortcutSlots(entry).filter(Boolean);
        if (!slots.length) return 'none';
        const defaults = ((entry && entry.defaults) || []).filter(Boolean);
        if (!defaults.length) return 'custom';
        const same = defaults.length === slots.length && defaults.every((key, index) => key === slots[index]);
        return same ? 'default' : 'custom';
    }

    function shortcutStateLabel(state) {
        const meta = content().meta;
        if (state === 'custom') return tr(meta.keysCustom);
        if (state === 'none') return tr(meta.keysNone);
        return tr(meta.keysDefault);
    }

    /** Одна комбинация: Ctrl+K — клавіші з «+», стилус — именована плашка. */
    function bindingChips(binding) {
        if (!binding) return '<span class="help-keys help-keys--combo"><kbd class="is-empty">—</kbd></span>';
        if (binding === SHORTCUT_PEN) {
            return '<span class="help-keys help-keys--combo"><kbd class="is-stylus">' +
                esc(tr(content().meta.keysPenButton)) + '</kbd></span>';
        }
        if (binding === SHORTCUT_PEN_ERASER) {
            return '<span class="help-keys help-keys--combo"><kbd class="is-stylus">' +
                esc(tr(content().meta.keysPenEraser)) + '</kbd></span>';
        }
        return combinationMarkup(String(binding).split('+').filter(Boolean));
    }

    /** Один слот: плашки одной комбинации без внешней обёртки. */
    function bindingSlot(binding) {
        return bindingChips(binding);
    }

    /**
     * Альтернативы одного действия — столбиком, с подписью «або» между ними.
     * Так видно, что это не одна длинная комбинация, а два равноценных способа.
     */
    function alternativesMarkup(list, render) {
        const items = (list || []).filter((entry) => entry !== null && entry !== undefined);
        if (!items.length) return '<span class="help-keys"><kbd class="is-empty">—</kbd></span>';
        if (items.length === 1) return render(items[0]);
        return '<span class="help-keys-variants">' +
            items.map((entry, index) => {
                return (index ? '<span class="help-keys-or">' + esc(tr(content().meta.keysOr)) + '</span>' : '') +
                    '<span class="help-shortcut-option">' + render(entry) + '</span>';
            }).join('') +
        '</span>';
    }

    /** Назначенные слоты действия: «B» або «Ctrl+K / Q». */
    function slotsMarkup(entry) {
        const slots = shortcutSlots(entry).filter(Boolean);
        if (!slots.length) return '<span class="help-keys"><kbd class="is-empty">—</kbd></span>';
        return alternativesMarkup(slots, bindingSlot);
    }

    /** Плашки на карточке темы: показываем актуальные комбинации. */
    function topicKeysMarkup(topic, bindings) {
        const ids = topic.shortcuts || (topic.shortcut ? [topic.shortcut] : []);
        if (!ids.length) return keycaps(topic.keys);
        const entries = ids.map((id) => bindings.get(id)).filter(Boolean);
        if (!entries.length) return keycaps(topic.keys);
        const states = entries.map((entry) => shortcutState(entry));
        const state = states.indexOf('custom') >= 0 ? 'custom' : (states.indexOf('none') >= 0 ? 'none' : 'default');
        const chips = ids.map((id) => {
            const entry = bindings.get(id);
            return entry ? slotsMarkup(entry) : keycaps(topic.keys);
        }).join('<span class="help-keys-sep">·</span>');
        const badge = state === 'default' ? '' :
            '<span class="help-shortcut-state" data-state="' + state + '">' + esc(shortcutStateLabel(state)) + '</span>';
        return '<span class="help-topic-keys">' + chips + badge + '</span>';
    }

    function shortcutItemMarkup(item, bindings) {
        const combo = (item.keys || []).join('+');
        const entry = bindings.get(item.action) || { slots: [combo], defaults: [combo] };
        const state = shortcutState(entry);
        const badge = state === 'default' ? '' :
            '<span class="help-shortcut-state" data-state="' + state + '">' + esc(shortcutStateLabel(state)) + '</span>';
        return '<tr class="help-shortcut" data-state="' + state + '">' +
            '<td class="help-shortcut-keys">' + slotsMarkup(entry) + '</td>' +
            '<th scope="row" class="help-shortcut-action"><span class="help-shortcut-label">' +
                esc(tr(item.label)) + '</span>' + badge + '</th></tr>';
    }

    function fixedItemMarkup(item) {
        const variants = (item.variants && item.variants.length ? item.variants : [item.keys || []]);
        const chips = alternativesMarkup(variants, keycaps);
        return '<tr class="help-shortcut is-fixed">' +
            '<td class="help-shortcut-keys">' + chips + '</td>' +
            '<th scope="row" class="help-shortcut-action"><span class="help-shortcut-label">' +
                esc(tr(item.label)) + '</span></th></tr>';
    }

    // Действие показываем только там, где ему есть куда нажать: на рабочем
    // столе нет инструментов доски, а на доске — карточек рабочего стола.
    // Иначе кнопка закрывает руководство и ничего не делает.
    function actionAvailable(action) {
        if (!action) return false;
        switch (action.type) {
            case 'tool':
                return !isManager();
            case 'presentation':
                return !isManager() && !!document.querySelector('#presentation-button');
            case 'open-manager':
                return !isManager();
            case 'open-board':
                return isManager();
            case 'click':
                return !!(action.value && document.querySelector(action.value));
            default:
                return false;
        }
    }

    function cardMarkup(topic) {
        const meta = content().meta;
        const learned = isLearned(topic.id);
        const bindings = shortcutBindings();
        // У картці лишається лише кнопка «Позначити як вивчене»: рамки карток
        // мають бути однаковими, тож рядок кнопок усюди один і той самий.
        return '<article class="help-card' + (learned ? ' is-learned' : '') + '" data-topic="' + topic.id + '">' +
            renderDemo(topic.demo, topic.id, tr(topic.title)) +
            '<div class="help-card-body">' +
                '<div class="help-card-head">' +
                    '<h3>' + tr(topic.title) + '</h3>' + topicKeysMarkup(topic, bindings) +
                '</div>' +
                '<p>' + tr(topic.text) + '</p>' +
                (topic.tip ? '<p class="help-tip"><strong>' + tr(meta.tip) + '.</strong> ' + tr(topic.tip) + '</p>' : '') +
                '<div class="help-card-actions">' +
                    '<button type="button" class="help-learn" data-help-learn="' + topic.id + '" aria-pressed="' + (learned ? 'true' : 'false') + '">' +
                        icon('check') + '<span>' + tr(learned ? meta.learned : meta.learn) + '</span>' +
                    '</button>' +
                '</div>' +
            '</div>' +
        '</article>';
    }

    function keysMarkup() {
        const data = content();
        const meta = data.meta;
        const bindings = shortcutBindings();
        const customize = actionAvailable({ type: 'click', value: '#shortcut-settings-button' })
            ? '<button type="button" class="help-try" data-help-action="click" data-help-value="#shortcut-settings-button">' +
                esc(tr(meta.customize)) + '</button>'
            : '';
        const legend = '<p class="help-keys-legend">' +
            '<span class="help-shortcut-state" data-state="default">' + esc(tr(meta.keysDefault)) + '</span>' +
            '<span class="help-shortcut-state" data-state="custom">' + esc(tr(meta.keysCustom)) + '</span>' +
            '<span class="help-shortcut-state" data-state="none">' + esc(tr(meta.keysNone)) + '</span>' +
            '<span class="help-keys-legend-text">' + esc(tr(meta.keysLegend)) + '</span>' +
        '</p>';
        const note = '<div class="help-keys-note">' +
            '<span class="help-keys-note-icon">' + icon('keyboard') + '</span>' +
            '<div class="help-keys-note-copy"><strong>' + esc(tr(meta.keysCurrent)) + '</strong>' +
                '<p>' + esc(tr(meta.keysHint)) + '</p>' +
                legend +
                '<p class="help-keys-stylus">' + esc(tr(meta.keysStylus)) + '</p></div>' +
            customize +
        '</div>';
        return note + '<div class="help-shortcuts">' +
            (data.shortcuts || []).map((group, groupIndex) => {
                const fixed = !!group.fixed;
                const groupId = 'help-shortcut-group-' + groupIndex;
                const badge = '<span class="help-shortcut-badge" data-kind="' + (fixed ? 'fixed' : 'remap') + '">' +
                    esc(tr(fixed ? meta.keysFixed : meta.keysRemap)) + '</span>';
                const items = (group.items || []).map((item) => {
                    return fixed ? fixedItemMarkup(item) : shortcutItemMarkup(item, bindings);
                }).join('');
                return '<section class="help-shortcut-group' + (fixed ? ' is-fixed' : '') + '" aria-labelledby="' + groupId + '">' +
                    '<div class="help-shortcut-group-head"><h3 id="' + groupId + '">' +
                        esc(tr(group.group)) + '</h3>' + badge + '</div>' +
                    '<div class="help-shortcut-table-wrap" role="region" aria-labelledby="' + groupId + '" tabindex="0">' +
                        '<table class="help-shortcut-table">' +
                            '<caption class="help-visually-hidden">' + esc(tr(group.group)) + '</caption>' +
                            '<thead><tr>' +
                                '<th scope="col">' + esc(tr(meta.keysColumnKeys)) + '</th>' +
                                '<th scope="col">' + esc(tr(meta.keysColumnAction)) + '</th>' +
                            '</tr></thead>' +
                            '<tbody>' + items + '</tbody>' +
                        '</table>' +
                    '</div></section>';
            }).join('') +
            '</div>';
    }

    function sectionMarkup(section, index) {
        if (section.kind === 'keys') {
            return '<div class="help-section-head">' +
                '<span class="help-section-number">' + String(index + 1).padStart(2, '0') + '</span>' +
                '<div><h2 id="help-section-title">' + tr(section.title) + '</h2>' +
                '<p>' + tr(section.note) + '</p></div></div>' + keysMarkup();
        }
        const topics = section.topics || [];
        return '<div class="help-section-head">' +
            '<span class="help-section-number">' + String(index + 1).padStart(2, '0') + '</span>' +
            '<div><h2 id="help-section-title">' + tr(section.title) + '</h2>' +
            '<p>' + tr(section.note) + '</p></div></div>' +
            (topics.length
                ? '<div class="help-cards">' + topics.map(cardMarkup).join('') + '</div>'
                : '<p class="help-empty">' + tr(content().meta.empty) + '</p>');
    }

    function progressMarkup() {
        const data = content();
        const value = progress();
        return '<div class="help-progress">' +
            '<div class="help-progress-top"><span>' + tr(data.meta.progress) + '</span>' +
            '<strong>' + value.learned + ' / ' + value.total + '</strong></div>' +
            '<div class="help-progress-track"><span style="width:' + value.percent + '%"></span></div>' +
            (value.total && value.learned >= value.total ? '<p class="help-progress-done">' + tr(data.meta.allDone) + '</p>' : '') +
        '</div>';
    }

    function navMarkup(active) {
        return sections().map((section, index) => {
            const topics = (section.topics || []).filter((topic) => isLearned(topic.id)).length;
            return '<button type="button" class="help-nav-item' + (section.id === active ? ' is-active' : '') + '"' +
                ' data-help-section="' + section.id + '"' + (section.id === active ? ' aria-current="page"' : '') + '>' +
                icon(section.icon) +
                '<span class="help-nav-copy"><span class="help-nav-title">' + tr(section.title) + '</span>' +
                '<span class="help-nav-note">' + tr(section.note) + '</span></span>' +
                (topics ? '<span class="help-nav-count">' + topics + '</span>' : '') +
            '</button>';
        }).join('');
    }

    function shellMarkup() {
        const data = content();
        return '<div class="help-shell">' +
            '<aside class="help-side">' +
                '<div class="help-brand">' +
                    '<svg class="help-brand-mark" viewBox="0 0 500 314" aria-hidden="true" focusable="false">' +
                        '<path fill="currentColor" d="M83 0 L0 314 H18 L65 284 L122 66 L249 232 L378 66 L441 314 H500 L417 0 H353 L278 103 V140 L251 171 L222 140 V103 L147 0 Z"></path>' +
                    '</svg>' +
                    '<span><strong>Mirvella</strong><span class="help-brand-sub">' + tr(data.meta.title) + '</span></span>' +
                '</div>' +
                progressMarkup() +
                '<nav class="help-nav" aria-label="' + tr(data.meta.title) + '"></nav>' +
                '<div class="help-side-foot">' +
                    '<button type="button" class="help-tour-button" data-help-tour>' + icon('tour') + tr(metaTour(data)) + '</button>' +
                    '<button type="button" class="help-about-link" data-help-about>' + icon('arrow') + tr(data.meta.about) + '</button>' +
                '</div>' +
            '</aside>' +
            '<section class="help-main">' +
                '<header class="help-main-head">' +
                    '<div class="help-main-copy"><h2 class="help-title" id="help-title">' + tr(data.meta.title) + '</h2>' +
                    '<p class="help-subtitle">' + tr(metaSubtitle(data)) + '</p>' +
                    '<p class="help-zoom-hint">' + icon('expand') + '<span>' + tr(data.meta.enlargeHint) + '</span></p></div>' +
                    '<button type="button" class="help-motion-toggle" data-help-motion-toggle></button>' +
                    '<button type="button" class="help-close" data-help-close aria-label="' + tr(data.meta.close) + '" title="' + tr(data.meta.close) + '">' + icon('close') + '</button>' +
                '</header>' +
                '<div class="help-body" id="help-body"></div>' +
            '</section>' +
        '</div>';
    }

    // ==================== Диалог ====================

    let activeSection = '';

    function build() {
        let dialog = document.getElementById('help-dialog');
        if (dialog) return dialog;
        dialog = document.createElement('dialog');
        dialog.id = 'help-dialog';
        dialog.className = 'help-dialog';
        dialog.setAttribute('data-i18n-skip', '');
        dialog.setAttribute('aria-labelledby', 'help-title');
        dialog.innerHTML = shellMarkup();
        document.body.appendChild(dialog);

        dialog.querySelectorAll('[data-help-close]').forEach((button) => {
            button.addEventListener('click', close);
        });
        dialog.querySelectorAll('[data-help-motion-toggle]').forEach((button) => {
            button.addEventListener('click', toggleMotion);
        });
        const tourButton = dialog.querySelector('[data-help-tour]');
        if (tourButton) tourButton.addEventListener('click', () => { close(); startTour(); });
        const aboutButton = dialog.querySelector('[data-help-about]');
        if (aboutButton) aboutButton.addEventListener('click', () => {
            close();
            if (global.WBAbout) global.WBAbout.open();
        });

        dialog.addEventListener('click', (event) => {
            if (event.target !== dialog) return;
            const rect = dialog.getBoundingClientRect();
            const inside = event.clientX >= rect.left && event.clientX <= rect.right
                && event.clientY >= rect.top && event.clientY <= rect.bottom;
            if (!inside) close();
        });

        return dialog;
    }

    function paint() {
        const dialog = document.getElementById('help-dialog');
        if (!dialog) return;
        const data = content();
        if (!data) return;
        const list = sections();
        if (!list.length) return;
        if (!activeSection || !list.some((section) => section.id === activeSection)) {
            activeSection = list[0].id;
        }

        const nav = dialog.querySelector('.help-nav');
        if (nav) nav.innerHTML = navMarkup(activeSection);

        const index = list.findIndex((section) => section.id === activeSection);
        const body = dialog.querySelector('#help-body');
        if (body) {
            body.innerHTML = sectionMarkup(list[index], index);
            body.scrollTop = 0;
            // Заливку підказок міряємо по справжньому тексту на наступному
            // кадрі: до того моменту open() викличе showModal і діалог
            // буде відрендерений — getBBox спрацює.
            requestAnimationFrame(() => fitTooltipRects(body));
        }
        // Нові SVG-сцени з’являються вже всередині розділу. Якщо користувач
        // поставив анімації на паузу, нові сцени теж мають зупинитися.
        setMotionPaused(motionPaused);

        const progressHost = dialog.querySelector('.help-progress');
        if (progressHost) progressHost.outerHTML = progressMarkup();

        const title = dialog.querySelector('#help-title');
        if (title) title.textContent = tr(data.meta.title);
        const brandSub = dialog.querySelector('.help-brand-sub');
        if (brandSub) brandSub.textContent = tr(data.meta.title);
        const subtitle = dialog.querySelector('.help-subtitle');
        if (subtitle) subtitle.textContent = tr(metaSubtitle(data));
        const zoomHint = dialog.querySelector('.help-zoom-hint span');
        if (zoomHint) zoomHint.textContent = tr(data.meta.enlargeHint);
        const closeButton = dialog.querySelector('[data-help-close]');
        if (closeButton) {
            closeButton.setAttribute('aria-label', tr(data.meta.close));
            closeButton.title = tr(data.meta.close);
        }
        const tourButton = dialog.querySelector('[data-help-tour]');
        if (tourButton) tourButton.innerHTML = icon('tour') + tr(metaTour(data));
        const aboutButton = dialog.querySelector('[data-help-about]');
        if (aboutButton) aboutButton.innerHTML = icon('arrow') + tr(data.meta.about);
        syncMotionControls();
    }

    function open(sectionId) {
        const dialog = build();
        dismissHint();
        removeReturn();
        closeLightbox();
        loadState();
        if (sectionId) activeSection = sectionId;
        if (!activeSection) {
            const stored = loadState().lastSection;
            activeSection = stored || 'start';
        }
        paint();
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        const closeButton = dialog.querySelector('[data-help-close]');
        if (closeButton) closeButton.focus({ preventScroll: true });
    }

    function close() {
        closeLightbox();
        const dialog = document.getElementById('help-dialog');
        if (!dialog) return;
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    }

    // ==================== Действия ====================

    // Демонстрация открывается на весь экран отдельным диалогом: при малом
    // масштабе интерфейса детали карточки не разглядеть. Копируем уже
    // отрисованную сцену — камера, подсветка и анимации сохраняются.
    let lightboxTrigger = null;

    function buildLightbox() {
        let dialog = document.getElementById('help-lightbox');
        if (dialog) return dialog;
        const meta = content().meta;
        dialog = document.createElement('dialog');
        dialog.id = 'help-lightbox';
        dialog.className = 'help-lightbox';
        dialog.setAttribute('data-i18n-skip', '');
        dialog.innerHTML =
            '<figure class="help-lightbox-panel">' +
                '<div class="help-lightbox-head">' +
                    '<div class="help-lightbox-copy">' +
                        '<p class="help-lightbox-kicker">Mirvella · ' + tr(meta.title) + '</p>' +
                        '<h3 id="help-lightbox-title"></h3>' +
                    '</div>' +
                    '<button type="button" class="help-lightbox-motion help-motion-toggle" data-help-motion-toggle></button>' +
                    '<button type="button" class="help-lightbox-close" data-lightbox-close aria-label="' + tr(meta.close) + '" title="' + tr(meta.close) + '">' + icon('close') + '</button>' +
                '</div>' +
                '<div class="help-lightbox-stage" data-lightbox-stage></div>' +
                '<p class="help-lightbox-hint">' + tr(meta.lightboxClose) + '</p>' +
            '</figure>';
        document.body.appendChild(dialog);

        dialog.querySelectorAll('[data-lightbox-close]').forEach((button) => {
            button.addEventListener('click', closeLightbox);
        });
        dialog.querySelectorAll('[data-help-motion-toggle]').forEach((button) => {
            button.addEventListener('click', toggleMotion);
        });
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog) closeLightbox();
        });
        dialog.addEventListener('close', () => {
            const stage = dialog.querySelector('[data-lightbox-stage]');
            if (stage) stage.innerHTML = '';
            lightboxTrigger = null;
        });
        return dialog;
    }

    /**
     * Копия сцены получает собственные id масок и обрезок: иначе в документе
     * оказываются два одинаковых id и `url(#…)` может взять чужую маску.
     */
    function uniquifySvgIds(root) {
        const nodes = root.querySelectorAll('[id]');
        if (!nodes.length) return;
        const suffix = '-lb-' + Math.random().toString(36).slice(2, 7);
        const map = new Map();
        nodes.forEach((node) => {
            const oldId = node.id;
            const nextId = oldId + suffix;
            map.set(oldId, nextId);
            node.id = nextId;
        });
        root.querySelectorAll('*').forEach((node) => {
            Array.from(node.attributes).forEach((attribute) => {
                let value = attribute.value;
                map.forEach((nextId, oldId) => {
                    value = value.split('url(#' + oldId + ')').join('url(#' + nextId + ')');
                    if (value === '#' + oldId) value = '#' + nextId;
                });
                if (value !== attribute.value) node.setAttribute(attribute.name, value);
            });
        });
    }

    function openLightbox(topicId, trigger) {
        const card = document.querySelector('.help-card[data-topic="' + topicId + '"]');
        const demo = card && card.querySelector('.help-demo');
        if (!demo) return;
        const dialog = buildLightbox();
        const title = card.querySelector('.help-card-head h3');
        const titleHost = dialog.querySelector('#help-lightbox-title');
        if (titleHost) titleHost.textContent = title ? title.textContent : '';
        const stage = dialog.querySelector('[data-lightbox-stage]');
        const clone = demo.cloneNode(true);
        uniquifySvgIds(clone);
        const zoom = clone.querySelector('[data-help-zoom]');
        if (zoom) zoom.remove();
        clone.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; });
        stage.innerHTML = '';
        stage.appendChild(clone);
        setMotionPaused(motionPaused);
        lightboxTrigger = trigger || null;
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        const closeButton = dialog.querySelector('[data-lightbox-close]');
        if (closeButton) closeButton.focus({ preventScroll: true });
    }

    function closeLightbox() {
        const dialog = document.getElementById('help-lightbox');
        if (!dialog) return;
        if (typeof dialog.close === 'function') {
            if (dialog.open) dialog.close();
        } else {
            dialog.removeAttribute('open');
        }
        const stage = dialog.querySelector('[data-lightbox-stage]');
        if (stage) stage.innerHTML = '';
        if (lightboxTrigger && document.contains(lightboxTrigger)) {
            try { lightboxTrigger.focus({ preventScroll: true }); } catch (error) { /* старые движки */ }
        }
        lightboxTrigger = null;
    }

    // После «Спробувати» руководство закрывается, чтобы не мешать доске.
    // Плавающая кнопка возвращает ровно в тот раздел, откуда ушли.
    let returnTimer = 0;

    function removeReturn() {
        if (returnTimer) { clearTimeout(returnTimer); returnTimer = 0; }
        const button = document.querySelector('.help-return');
        if (button) button.remove();
    }

    function showReturn(sectionId) {
        removeReturn();
        const meta = content() && content().meta;
        if (!meta) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'help-return';
        button.setAttribute('data-i18n-skip', '');
        button.innerHTML = icon('back') + '<span>' + tr(meta.back) + '</span><kbd>F1</kbd>';
        button.addEventListener('click', () => {
            removeReturn();
            open(sectionId || activeSection || 'start');
        });
        document.body.appendChild(button);
        returnTimer = setTimeout(removeReturn, 30000);
    }

    function clickLater(selector) {
        setTimeout(() => {
            const target = document.querySelector(selector);
            if (!target) return;
            if (typeof target.focus === 'function') {
                try { target.focus({ preventScroll: true }); } catch (error) { target.focus(); }
            }
            target.click();
        }, 90);
    }

    function runAction(type, value) {
        const sectionId = activeSection;
        close();
        switch (type) {
            case 'tool':
                if (isManager()) {
                    try { sessionStorage.setItem(PENDING_TOOL, value); } catch (error) { /* приватный режим */ }
                    window.location.href = 'index.html';
                    return;
                }
                setTimeout(() => {
                    if (typeof global.setTool === 'function') global.setTool(value);
                }, 90);
                showReturn(sectionId);
                return;
            case 'presentation':
                clickLater('#presentation-button');
                showReturn(sectionId);
                return;
            case 'open-manager':
                window.location.href = 'manager.html';
                return;
            case 'open-board':
                window.location.href = 'index.html';
                return;
            case 'click':
                clickLater(value);
                showReturn(sectionId);
                return;
            default:
                return;
        }
    }

    function bindDialog(dialog) {
        dialog.addEventListener('click', (event) => {
            const nav = event.target.closest('[data-help-section]');
            if (nav) {
                activeSection = nav.dataset.helpSection;
                saveState({ lastSection: activeSection });
                paint();
                const body = dialog.querySelector('#help-body');
                if (body) body.scrollTop = 0;
                return;
            }

            const zoom = event.target.closest('[data-help-zoom]');
            if (zoom) {
                openLightbox(zoom.dataset.helpZoom, zoom);
                return;
            }

            const learn = event.target.closest('[data-help-learn]');
            if (learn) {
                const id = learn.dataset.helpLearn;
                const value = learn.getAttribute('aria-pressed') !== 'true';
                toggleLearned(id, value);
                const card = learn.closest('.help-card');
                if (card) card.classList.toggle('is-learned', value);
                learn.setAttribute('aria-pressed', value ? 'true' : 'false');
                const label = learn.querySelector('span');
                if (label) label.textContent = tr(value ? content().meta.learned : content().meta.learn);
                const progressHost = dialog.querySelector('.help-progress');
                if (progressHost) progressHost.outerHTML = progressMarkup();
                const navHost = dialog.querySelector('.help-nav');
                if (navHost) navHost.innerHTML = navMarkup(activeSection);
                return;
            }

            const action = event.target.closest('[data-help-action]');
            if (action) {
                runAction(action.dataset.helpAction, action.dataset.helpValue);
            }
        });
    }

    // ==================== Экскурс ====================

    let tour = null;
    let tourFrame = 0;

    function tourSteps() {
        const data = content();
        if (!data || !data.tour) return [];
        const list = isManager() ? data.tour.manager : data.tour.board;
        return (list || []).filter((step) => {
            return document.querySelector(step.target) || (step.fallback && document.querySelector(step.fallback));
        });
    }

    function tourMarkup() {
        return '<div class="help-tour-spot" aria-hidden="true"></div>' +
            '<div class="help-tour-card" role="dialog" aria-modal="true" aria-labelledby="help-tour-title">' +
                '<div class="help-tour-top">' +
                    '<span class="help-tour-step" role="status" aria-live="polite"></span>' +
                    '<button type="button" class="help-tour-close" data-tour-close aria-label="' + tr(content().meta.close) + '">' + icon('close') + '</button>' +
                '</div>' +
                '<h3 id="help-tour-title"></h3>' +
                '<p></p>' +
                '<div class="help-tour-actions">' +
                    '<button type="button" class="help-tour-skip" data-tour-skip>' + tr(content().meta.skip) + '</button>' +
                    '<span class="help-tour-spacer"></span>' +
                    '<button type="button" class="help-tour-prev" data-tour-prev>' + tr(content().meta.prev) + '</button>' +
                    '<button type="button" class="help-tour-next" data-tour-next>' + tr(content().meta.next) + '</button>' +
                '</div>' +
            '</div>';
    }

    function placeTour() {
        if (!tour) return;
        const step = tour.steps[tour.index];
        if (!step) return;
        const target = document.querySelector(step.target) || (step.fallback && document.querySelector(step.fallback));
        if (!target) return;

        const rect = target.getBoundingClientRect();
        const spot = tour.el.querySelector('.help-tour-spot');
        const card = tour.el.querySelector('.help-tour-card');
        const pad = 6;
        spot.style.left = (rect.left - pad) + 'px';
        spot.style.top = (rect.top - pad) + 'px';
        spot.style.width = (rect.width + pad * 2) + 'px';
        spot.style.height = (rect.height + pad * 2) + 'px';

        const cw = card.offsetWidth;
        const ch = card.offsetHeight;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const gap = 16;
        const margin = 12;
        let left = rect.right + gap;
        let top = rect.top + rect.height / 2 - ch / 2;
        let placement = step.placement || 'right';

        if (placement === 'left') left = rect.left - gap - cw;
        else if (placement === 'top') { left = rect.left + rect.width / 2 - cw / 2; top = rect.top - gap - ch; }
        else if (placement === 'bottom') { left = rect.left + rect.width / 2 - cw / 2; top = rect.bottom + gap; }

        if (placement === 'right' && left + cw > vw - margin) left = rect.left - gap - cw;
        if (placement === 'left' && left < margin) left = rect.right + gap;
        if (placement === 'top' && top < margin) top = rect.bottom + gap;
        if (placement === 'bottom' && top + ch > vh - margin) top = rect.top - gap - ch;

        left = Math.max(margin, Math.min(left, vw - cw - margin));
        top = Math.max(margin, Math.min(top, vh - ch - margin));

        card.style.left = left + 'px';
        card.style.top = top + 'px';
    }

    function renderTour() {
        if (!tour) return;
        const step = tour.steps[tour.index];
        if (!step) return closeTour();

        const target = document.querySelector(step.target) || (step.fallback && document.querySelector(step.fallback));
        if (!target) {
            if (tour.index >= tour.steps.length - 1) return closeTour();
            tour.index += 1;
            return renderTour();
        }

        try { target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' }); } catch (error) { /* старые движки */ }

        const card = tour.el.querySelector('.help-tour-card');
        card.querySelector('.help-tour-step').textContent = (tour.index + 1) + ' / ' + tour.steps.length;
        card.querySelector('h3').textContent = tr(step.title);
        card.querySelector('p').textContent = tr(step.text);
        card.querySelector('[data-tour-prev]').disabled = tour.index === 0;
        card.querySelector('[data-tour-next]').textContent = tour.index >= tour.steps.length - 1
            ? tr(content().meta.finish)
            : tr(content().meta.next);
        card.querySelector('.help-tour-skip').textContent = tr(content().meta.skip);
        card.querySelector('.help-tour-close').setAttribute('aria-label', tr(content().meta.close));

        if (tourFrame) cancelAnimationFrame(tourFrame);
        tourFrame = requestAnimationFrame(() => {
            tourFrame = requestAnimationFrame(() => {
                placeTour();
                const next = card.querySelector('[data-tour-next]');
                if (next) next.focus({ preventScroll: true });
            });
        });
    }

    function startTour() {
        closeTour();
        dismissHint();
        const steps = tourSteps();
        if (!steps.length) return;
        const el = document.createElement('div');
        el.className = 'help-tour';
        el.setAttribute('data-i18n-skip', '');
        el.innerHTML = tourMarkup();
        document.body.appendChild(el);
        tour = { el, steps, index: 0 };

        el.addEventListener('click', (event) => {
            if (event.target.closest('[data-tour-close]')) return closeTour();
            if (event.target.closest('[data-tour-skip]')) return closeTour();
            if (event.target.closest('[data-tour-prev]')) {
                tour.index = Math.max(0, tour.index - 1);
                return renderTour();
            }
            if (event.target.closest('[data-tour-next]')) {
                if (tour.index >= tour.steps.length - 1) return closeTour();
                tour.index += 1;
                return renderTour();
            }
        });

        renderTour();
    }

    function closeTour() {
        if (tourFrame) { cancelAnimationFrame(tourFrame); tourFrame = 0; }
        if (tour) {
            tour.el.remove();
            tour = null;
        }
    }

    function onTourResize() {
        if (!tour) return;
        if (tourFrame) cancelAnimationFrame(tourFrame);
        tourFrame = requestAnimationFrame(placeTour);
    }

    // ==================== Первый запуск и клавиши ====================

    /** Убирает подсказку первого запуска: пользователь уже открыл руководство. */
    function dismissHint() {
        const hint = document.querySelector('.help-hint');
        if (hint) hint.remove();
        saveState({ firstRun: true });
    }

    function maybeFirstRunHint() {
        if (isManager()) return;
        if (loadState().firstRun) return;
        setTimeout(() => {
            if (document.querySelector('.help-hint')) return;
            const meta = content().meta;
            const hint = document.createElement('div');
            hint.className = 'help-hint';
            hint.setAttribute('data-i18n-skip', '');
            hint.innerHTML = '<span>' + tr(meta.firstRun) + '</span>' +
                '<button type="button" class="help-hint-open">' + tr(meta.firstRunOpen) + '</button>' +
                '<button type="button" class="help-hint-close" aria-label="' + tr(meta.close) + '">' + icon('close') + '</button>';
            document.body.appendChild(hint);
            hint.querySelector('.help-hint-open').addEventListener('click', () => {
                saveState({ firstRun: true });
                hint.remove();
                open();
            });
            hint.querySelector('.help-hint-close').addEventListener('click', () => {
                saveState({ firstRun: true });
                hint.remove();
            });
        }, 2200);
    }

    function applyPendingTool() {
        if (isManager()) return;
        let value = '';
        try { value = sessionStorage.getItem(PENDING_TOOL) || ''; } catch (error) { value = ''; }
        if (!value) return;
        try { sessionStorage.removeItem(PENDING_TOOL); } catch (error) { /* тихо */ }
        setTimeout(() => {
            if (typeof global.setTool === 'function') global.setTool(value);
        }, 140);
    }

    function bindGlobal() {
        document.addEventListener('keydown', (event) => {
            if (event.key === 'F1') {
                event.preventDefault();
                const dialog = document.getElementById('help-dialog');
                if (dialog && dialog.open) close();
                else open();
                return;
            }
            if (!tour) return;
            if (event.key === 'Escape') { event.preventDefault(); closeTour(); return; }
            if (event.key === 'ArrowRight') { event.preventDefault(); if (tour.index < tour.steps.length - 1) { tour.index += 1; renderTour(); } return; }
            if (event.key === 'ArrowLeft') { event.preventDefault(); if (tour.index > 0) { tour.index -= 1; renderTour(); } return; }
        }, true);

        window.addEventListener('resize', onTourResize);
        window.addEventListener('scroll', onTourResize, true);

        window.addEventListener('wb:languagechange', () => {
            closeLightbox();
            const dialog = document.getElementById('help-dialog');
            if (dialog && dialog.open) paint();
            if (tour) renderTour();
        });
    }

    function init() {
        if (!content()) return;
        loadState();
        const dialog = build();
        bindDialog(dialog);
        bindGlobal();
        applyPendingTool();
        maybeFirstRunHint();
    }

    global.WBHelp = { open, close, startTour };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);
