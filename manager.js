// manager.js — рабочий стол: общий список досок, папки, превью и переименование.

(function () {
    'use strict';

    const STORAGE_KEYS = {
        PROJECTS: 'whiteboard-projects',
        ACTIVE_FOLDER: 'whiteboard-active-folder',
        SELECTED_BOARD: 'whiteboard-selected-board-id',
        // Папка (или '', если з загальної сторінки «Все доски»), звідки користувач
        // відкрив дошку. Кнопка «← Назад до дошок» на холсті повертає туди.
        BACK_FOLDER: 'whiteboard-back-folder',
        FOLDER_SORT: 'whiteboard-folder-sort',
        BOARD_SORT: 'whiteboard-board-sort'
    };

    // Превью доски рисуем в offscreen-canvas и показываем как картинку.
    const PREVIEW_WIDTH = 640;
    const PREVIEW_HEIGHT = 400;
    // Превью показывает последний вид доски: её камеру и масштаб.
    // Для старых досок без камеры — единый масштаб и центр содержимого.
    const PREVIEW_SCALE = 0.95;
    const PREVIEW_CURVE_TENSION = 0.82;
    const PREVIEW_EDGE_PADDING = 16;
    const PREVIEW_DEFAULT_VIEWPORT = { width: 1280, height: 800 };
    const PREVIEW_CACHE_LIMIT = 120;
    const PREVIEW_CONCURRENCY = 2;
    const MEDIA_DB_NAME = 'whiteboard-media';
    const MEDIA_DB_VERSION = 1;
    const MEDIA_STORE = 'media';
    const DAY_MS = 24 * 60 * 60 * 1000;

    // Формати документа збігаються з редактором (96 dpi).
    // A5 — зошитовий аркуш 170 × 205 мм: рівно 34 × 41 клітинка по 5 мм.
    const PX_PER_MM = 96 / 25.4;
    const PAGE_SIZES = {
        A5: { width: 170, height: 205 },
        A4: { width: 210, height: 297 },
        A3: { width: 297, height: 420 }
    };
    const PAGE_MIN_COUNT = 1;
    const PAGE_MAX_COUNT = 60;
    const PAGE_GAP = 48;
    const PAGE_GRID_MM = 5;
    const PAGE_GRID_SIZE = PAGE_GRID_MM * PX_PER_MM;
    const PAGE_MARGIN_LEFT_CELLS = 5;
    const PAGE_MARGINS_MM = { left: PAGE_GRID_MM * PAGE_MARGIN_LEFT_CELLS, right: 0, top: 0, bottom: 0 };
    const PAGE_OBLIQUE_STEP_MM = 28;
    const PAGE_OBLIQUE_STEP = PAGE_OBLIQUE_STEP_MM * PX_PER_MM;
    // «Лінійка»: 2 подвійні поля + 24 проміжки + 2 подвійні поля на A5.
    const PAGE_LINE_GAPS = 24;
    const PAGE_LINE_UNITS = PAGE_LINE_GAPS + 4;
    const PAGE_LINE_GAP_MM = PAGE_SIZES.A5.height / PAGE_LINE_UNITS;
    const PAGE_LINE_GAP = PAGE_LINE_GAP_MM * PX_PER_MM;
    const DOCUMENT_PALETTES = {
        dark: {
            backdrop: '#E7E9EE',
            paper: '#FFFFFF',
            border: '#D3D9E2',
            stack: '#F7F8FB',
            stackBorder: '#DCE1E9',
            gridLine: 'rgba(74, 144, 217, 0.55)',
            gridOblique: 'rgba(74, 144, 217, 0.45)',
            margin: 'rgba(220, 38, 38, 0.58)',
            graphGrid: '#E3E6E1',
            graphAxis: '#58615E',
            graphLegend: 'rgba(255, 255, 255, 0.88)',
            graphUcSin: '#2563EB',
            graphUcCos: '#DC2626',
            graphUcTangent: '#7C3AED',
            graphUcCotangent: '#0D9488',
            graphUcPoint: '#E11D48',
            graphUcGrid: 'rgba(15, 23, 42, 0.13)',
            graphUcGridMajor: 'rgba(15, 23, 42, 0.28)'
        },
        light: {
            backdrop: '#090B0E',
            paper: '#101317',
            border: '#3A424E',
            stack: '#171B21',
            stackBorder: '#2A3039',
            gridLine: 'rgba(255, 255, 255, 0.13)',
            gridOblique: 'rgba(255, 255, 255, 0.11)',
            margin: 'rgba(248, 113, 113, 0.62)',
            graphGrid: 'rgba(255, 255, 255, 0.13)',
            graphAxis: '#D8DEE9',
            graphLegend: 'rgba(9, 11, 14, 0.90)',
            graphUcSin: '#60A5FA',
            graphUcCos: '#F87171',
            graphUcTangent: '#A78BFA',
            graphUcCotangent: '#2DD4BF',
            graphUcPoint: '#FB7185',
            graphUcGrid: 'rgba(255, 255, 255, 0.15)',
            graphUcGridMajor: 'rgba(255, 255, 255, 0.32)'
        }
    };

    function currentPreviewTheme() {
        const theme = document.documentElement && document.documentElement.dataset.theme;
        return theme === 'light' ? 'light' : 'dark';
    }

    function currentDocumentPalette() {
        return DOCUMENT_PALETTES[currentPreviewTheme()];
    }

    /** Старый дефолт графика считался цветом темы, а не пользовательской заливкой. */
    const LEGACY_GRAPH_BACKGROUND = '#fffefa';

    /** Фон полотна графика в превью повторяет поверхность доски. */
    function previewGraphBackground(graph) {
        const paper = window.WBSurface
            ? WBSurface.baseColor(previewSurface, previewBoardTheme)
            : currentDocumentPalette().paper;
        if (!graph || graph.fillEnabled === false) return paper;
        const fill = String(graph.fillColor || '').trim();
        const normalized = fill.toLowerCase();
        if (!fill || normalized === 'transparent' || normalized === LEGACY_GRAPH_BACKGROUND) {
            return paper;
        }
        return fill;
    }

    // Тема, под которую намальовані кольори штрихів дошки: 'dark' — біле
    // полотно (чорні штрихи), 'light' — темне полотно (білі штрихи).
    // Старі дошки не мають цього поля — визначаємо за кольором штрихів.
    function inferInkTheme(data) {
        if (!data || !Array.isArray(data.layers)) return 'dark';
        let dark = 0;
        let light = 0;
        for (const layer of data.layers) {
            if (!layer || layer.visible === false || !Array.isArray(layer.objects)) continue;
            for (const object of layer.objects) {
                if (!object) continue;
                const color = String(object.color || '').trim().toLowerCase();
                if (DARK_NEUTRAL_COLORS.has(color)) dark++;
                else if (LIGHT_NEUTRAL_COLORS.has(color)) light++;
            }
        }
        return light > dark ? 'light' : 'dark';
    }

    /**
     * Тема полотна дошки для прев'ю.
     * 'light' — світла поверхня (білий фон, темні штрихи), 'dark' — темна.
     */
    function boardThemeFor(data, board) {
        if (data && (data.boardTheme === 'light' || data.boardTheme === 'dark')) return data.boardTheme;
        if (board && (board.boardTheme === 'light' || board.boardTheme === 'dark')) return board.boardTheme;
        // Стара дошка без теми полотна: світлі штрихи означали темний холст.
        return inferInkTheme(data) === 'light' ? 'dark' : 'light';
    }

    /** Поверхня дошки для прев'ю: звичайний фон, колір або текстура. */
    function boardSurfaceFor(data, board) {
        const value = (data && data.surface) || (board && board.surface);
        return window.WBSurface ? WBSurface.normalize(value) : { type: 'plain' };
    }

    /** Палітра прев'ю: тло й сітка — за темою полотна дошки. */
    function previewPalette(boardTheme) {
        const palette = Object.assign({}, currentDocumentPalette());
        if (!window.WBSurface) return palette;
        const theme = boardTheme === 'dark' ? 'dark' : 'light';
        const chrome = WBSurface.documentChrome(theme);
        const grid = WBSurface.gridPalette(theme);
        palette.backdrop = chrome.backdrop;
        palette.paper = WBSurface.PLAIN_BACKGROUNDS[theme];
        palette.gridLine = grid.line;
        palette.gridOblique = grid.oblique;
        return palette;
    }

    // Нейтральні кольори, які зливаються з протилежним фоном. Кольорові
    // штрихи (червоний, синій тощо) лишаємо без змін.
    const DARK_NEUTRAL_COLORS = new Set(['#000', '#000000', 'black', '#111827', '#1e293b']);
    const LIGHT_NEUTRAL_COLORS = new Set(['#fff', '#ffffff', 'white', '#f8fafc']);

    // Прев'ю тепер показує справжній фон дошки, тому реверс штрихів не потрібен.
    function previewInkColor(value, fallback) {
        return value || fallback;
    }

    const previewCache = new Map();      // boardId → { key, source }
    const previewQueue = [];
    const mediaImageCache = new Map();   // mediaId → ImageBitmap | HTMLImageElement
    let previewRunning = 0;
    let previewObserver = null;
    let mediaDbPromise = null;

    const GROUP_ORDER = ['today', 'yesterday', 'week', 'month', 'earlier'];
    const GROUP_LABELS = {
        today: 'Сегодня',
        yesterday: 'Вчера',
        week: 'На этой неделе',
        month: 'В этом месяце',
        earlier: 'Ранее'
    };

    const FOLDER_ICON = `
        <svg class="folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5Z"></path>
        </svg>`;

    const PENCIL_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 20h9"></path>
            <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
        </svg>`;

    const COPY_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="11" height="11" rx="2"></rect>
            <path d="M5 15V6a2 2 0 0 1 2-2h9"></path>
        </svg>`;

    const TRASH_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 7h16"></path>
            <path d="M9 7V5h6v2"></path>
            <path d="m6 7 1 13h10l1-13"></path>
            <path d="M10 11v5M14 11v5"></path>
        </svg>`;

    const MOVE_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5Z"></path>
            <path d="M12 12v5M9.8 14.8 12 17l2.2-2.2"></path>
        </svg>`;

    const CHECK_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m5 12.5 4.5 4.5L19 7"></path>
        </svg>`;

    const ARROW_UP_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 19V5M6 11l6-6 6 6"></path>
        </svg>`;

    const ARROW_DOWN_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 5v14M6 13l6 6 6-6"></path>
        </svg>`;

    const FOLDER_SORT_OPTIONS = [
        { value: 'manual', label: 'Вручную' },
        { value: 'name-asc', label: 'По названию (А → Я)' },
        { value: 'name-desc', label: 'По названию (Я → А)' },
        { value: 'boards-desc', label: 'Сначала с большим числом досок' },
        { value: 'boards-asc', label: 'Сначала с меньшим числом досок' },
        { value: 'updated-desc', label: 'Сначала недавно изменённые' },
        { value: 'updated-asc', label: 'Сначала давно изменённые' }
    ];

    const BOARD_SORT_OPTIONS = [
        { value: 'manual', label: 'Вручную' },
        { value: 'name-asc', label: 'По названию (А → Я)' },
        { value: 'name-desc', label: 'По названию (Я → А)' },
        { value: 'updated-desc', label: 'Сначала недавно изменённые' },
        { value: 'updated-asc', label: 'Сначала давно изменённые' },
        { value: 'used-desc', label: 'Сначала недавно открытые' },
        { value: 'used-asc', label: 'Сначала давно открытые' },
        { value: 'format-asc', label: 'Сначала документы' },
        { value: 'format-desc', label: 'Сначала бесконечные' }
    ];

    const OPEN_ICON = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 4h6v6"></path>
            <path d="M20 4 10 14"></path>
            <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"></path>
        </svg>`;

    const CONTEXT_CHEVRON = `
        <svg class="context-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6"></path>
        </svg>`;

    const CLOSE_ICON = `
        <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6 6 18"></path>
        </svg>`;

    const CHEVRON_RIGHT_ICON = `
        <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="m9 6 6 6-6 6"></path>
        </svg>`;

    const INFINITE_ICON = `
        <svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M7 9c-2 0-3.5 1.5-3.5 3s1.5 3 3.5 3c4 0 6-6 10-6 2 0 3.5 1.5 3.5 3s-1.5 3-3.5 3c-4 0-6-6-10-6Z"></path>
        </svg>`;

    function dialogBackdropClick(dialog, event) {
        if (event.target !== dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return event.clientX < rect.left
            || event.clientX > rect.right
            || event.clientY < rect.top
            || event.clientY > rect.bottom;
    }

    function customConfirm(options = {}) {
        const dialog = document.querySelector('#confirm-dialog');
        const message = options.message || '';
        if (!dialog || typeof dialog.showModal !== 'function') {
            return Promise.resolve(window.confirm(message));
        }
        if (dialog.open) return Promise.resolve(false);

        const titleEl = dialog.querySelector('#confirm-title');
        const messageEl = dialog.querySelector('#confirm-message');
        const cancelBtn = dialog.querySelector('#confirm-cancel');
        const confirmBtn = dialog.querySelector('#confirm-action');
        if (!titleEl || !messageEl || !cancelBtn || !confirmBtn) {
            return Promise.resolve(window.confirm(message));
        }

        titleEl.textContent = options.title || t('Подтверждение');
        messageEl.textContent = message || t('Вы уверены?');
        cancelBtn.textContent = options.cancelLabel || t('Отмена');
        confirmBtn.textContent = options.confirmLabel || t('Подтвердить');
        confirmBtn.className = options.danger === false ? 'primary-button' : 'danger-button';

        return new Promise(resolve => {
            let settled = false;

            const cleanup = () => {
                dialog.removeEventListener('cancel', onCancel);
                dialog.removeEventListener('close', onClose);
                dialog.removeEventListener('click', onBackdrop);
                cancelBtn.removeEventListener('click', onCancelClick);
                confirmBtn.removeEventListener('click', onConfirmClick);
            };

            const finish = value => {
                if (settled) return;
                settled = true;
                cleanup();
                if (dialog.open) dialog.close();
                resolve(value);
            };

            const onCancel = event => {
                event.preventDefault();
                finish(false);
            };
            const onClose = () => finish(false);
            const onBackdrop = event => {
                if (dialogBackdropClick(dialog, event)) finish(false);
            };
            const onCancelClick = () => finish(false);
            const onConfirmClick = () => finish(true);

            dialog.addEventListener('cancel', onCancel);
            dialog.addEventListener('close', onClose);
            dialog.addEventListener('click', onBackdrop);
            cancelBtn.addEventListener('click', onCancelClick);
            confirmBtn.addEventListener('click', onConfirmClick);

            try {
                dialog.showModal();
                confirmBtn.focus({ preventScroll: true });
            } catch (error) {
                console.warn('Не удалось открыть диалог подтверждения', error);
                cleanup();
                if (dialog.open) dialog.close();
                resolve(window.confirm(message));
            }
        });
    }

    function customPrompt(options = {}) {
        const dialog = document.querySelector('#prompt-dialog');
        const fallback = () => window.prompt(options.message || options.title || '', options.value || '');
        if (!dialog || typeof dialog.showModal !== 'function') {
            return Promise.resolve(fallback());
        }
        if (dialog.open) return Promise.resolve(null);

        const form = dialog.querySelector('#prompt-form');
        const titleEl = dialog.querySelector('#prompt-title');
        const messageEl = dialog.querySelector('#prompt-message');
        const labelEl = dialog.querySelector('#prompt-label');
        const input = dialog.querySelector('#prompt-input');
        const cancelBtn = dialog.querySelector('#prompt-cancel');
        const saveBtn = dialog.querySelector('#prompt-save');
        if (!form || !titleEl || !messageEl || !labelEl || !input || !cancelBtn || !saveBtn) {
            return Promise.resolve(fallback());
        }

        titleEl.textContent = options.title || t('Переименовать');
        messageEl.textContent = options.message || '';
        messageEl.hidden = !options.message;
        labelEl.textContent = options.label || t('Название');
        cancelBtn.textContent = options.cancelLabel || t('Отмена');
        saveBtn.textContent = options.confirmLabel || t('Сохранить');
        input.value = options.value || '';
        input.maxLength = Number(options.maxLength) || 120;
        input.removeAttribute('aria-invalid');

        return new Promise(resolve => {
            let settled = false;

            const cleanup = () => {
                dialog.removeEventListener('cancel', onCancel);
                dialog.removeEventListener('close', onClose);
                dialog.removeEventListener('click', onBackdrop);
                form.removeEventListener('submit', onSubmit);
                cancelBtn.removeEventListener('click', onCancelClick);
                input.removeEventListener('input', onInput);
            };

            const finish = value => {
                if (settled) return;
                settled = true;
                cleanup();
                if (dialog.open) dialog.close();
                resolve(value);
            };

            const onCancel = event => {
                event.preventDefault();
                finish(null);
            };
            const onClose = () => finish(null);
            const onBackdrop = event => {
                if (dialogBackdropClick(dialog, event)) finish(null);
            };
            const onCancelClick = () => finish(null);
            const onInput = () => input.removeAttribute('aria-invalid');
            const onSubmit = event => {
                event.preventDefault();
                const value = input.value.trim();
                if (!value) {
                    input.setAttribute('aria-invalid', 'true');
                    input.focus({ preventScroll: true });
                    return;
                }
                finish(value);
            };

            dialog.addEventListener('cancel', onCancel);
            dialog.addEventListener('close', onClose);
            dialog.addEventListener('click', onBackdrop);
            form.addEventListener('submit', onSubmit);
            cancelBtn.addEventListener('click', onCancelClick);
            input.addEventListener('input', onInput);

            try {
                dialog.showModal();
                input.focus({ preventScroll: true });
                input.select();
            } catch (error) {
                console.warn('Не удалось открыть диалог ввода', error);
                cleanup();
                if (dialog.open) dialog.close();
                resolve(fallback());
            }
        });
    }

    function makeId(prefix = '') {
        const timestamp = Date.now().toString(36).toUpperCase();
        const random = Math.random().toString(36).substring(2, 5);
        return `${timestamp}-${random}${prefix ? '_' + prefix : ''}`;
    }

    function boardLastUsed(board) {
        return Math.max(Number(board && board.lastUsedAt) || 0, Number(board && board.updatedAt) || 0);
    }

    /** Есть ли у доски содержимое в IndexedDB (для дозаполнения из папки). */
    async function localBoardDataExists(boardId) {
        if (!window.WBStorage || !window.WBStorage.available) return false;
        try {
            const record = await window.WBStorage.readBoard(boardId);
            return Boolean(record && record.found && record.data);
        } catch (error) {
            // Ошибка чтения: не трогаем доску, чтобы не затереть возможные данные.
            return true;
        }
    }

    function groupKeyForTimestamp(timestamp, now = new Date()) {
        const value = Number(timestamp) || 0;
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        if (value >= startToday) return 'today';
        if (value >= startToday - DAY_MS) return 'yesterday';
        if (value >= startToday - 6 * DAY_MS) return 'week';
        const startMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
        if (value >= startMonth) return 'month';
        return 'earlier';
    }

    function boardCountLabel(count) {
        return plural('boards.count', count);
    }

    function clampPageValue(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    /** Настройки листа из содержимого доски с запасным вариантом из метаданных. */
    function pageSettingsForPreview(data, board) {
        const raw = data && data.page && typeof data.page === 'object' ? data.page : {};
        const rawMode = raw.mode || raw.format || (board && board.format);
        const mode = rawMode === 'document' ? 'document' : 'infinite';
        const rawSize = String(raw.size || raw.pageSize || (board && board.pageSize) || 'A4').toUpperCase();
        const size = PAGE_SIZES[rawSize] ? rawSize : 'A4';
        const rawCount = Number(raw.count ?? raw.pageCount ?? (board && board.pageCount));
        const count = clampPageValue(Number.isFinite(rawCount) ? Math.round(rawCount) : 1, PAGE_MIN_COUNT, PAGE_MAX_COUNT);
        const rawIndex = Number(raw.index);
        const index = clampPageValue(Number.isFinite(rawIndex) ? Math.round(rawIndex) : 0, 0, count - 1);
        const rawMargins = raw.margins ?? (board && board.pageMargins);
        return { mode, size, count, index, margins: rawMargins !== false };
    }

    function pageRectForPreview(settings, index = settings.index) {
        const size = PAGE_SIZES[settings.size] || PAGE_SIZES.A4;
        const width = size.width * PX_PER_MM;
        const height = size.height * PX_PER_MM;
        const safeIndex = clampPageValue(Math.round(Number(index) || 0), 0, settings.count - 1);
        return {
            index: safeIndex,
            x: -width / 2,
            y: -height / 2 + safeIndex * (height + PAGE_GAP),
            width,
            height
        };
    }

    /** Геометрія «Лінійки» для прев'ю: ціла кількість рівних смуг на висоту аркуша. */
    function pageLineGridMetrics(height) {
        const pageHeight = Number(height) > 0 ? Number(height) : PAGE_SIZES.A5.height * PX_PER_MM;
        const units = Math.max(PAGE_LINE_UNITS, Math.round(pageHeight / PAGE_LINE_GAP));
        return { gap: pageHeight / units, units, gaps: units - 4 };
    }

    function boardFormatLabel(board, pageSettings) {
        const settings = pageSettings || pageSettingsForPreview(null, board);
        return settings.mode === 'document'
            ? t('Документ {format}', { format: settings.size })
            : t('Нескінченне полотно');
    }

    function normalizeSearchText(value) {
        return String(value || '')
            .toLocaleLowerCase(WBI18N.locale())
            .replace(/ё/g, 'е')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function compareTitles(a, b) {
        return String(a || '').localeCompare(String(b || ''), WBI18N.locale(), {
            numeric: true,
            sensitivity: 'base'
        });
    }

    // ==================== ПРЕВЬЮ: ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ====================

    function previewTextFont(object) {
        if (!object.handwriting) return `"${object.font || 'Times New Roman'}", serif`;
        const forced = window.__MIRVELLA_HANDWRITING_FONT__;
        if (forced === 'marck') return '"Marck Script", "Segoe Script", cursive';
        if (forced === 'propysy') return 'Propysy';
        return 'Propysy, "Marck Script", "Segoe Script", cursive';
    }

    // ==================== КАЛІБРУВАННЯ РУКОПИСНОГО ШРИФТА В ПРЕВ'Ю ====================
    // Прев'ю має виглядати як дошка. На ПК без Propysy рукописні гліфи малює
    // Marck Script, у якого x-height ≈0.39 em проти ≈0.72 em у Propysy, тому
    // без поправки текст у мініатюрах був би вдвічі дрібнішим. Коефіцієнт той
    // самий, що в app.js: кегль × (0.72 / фактичний x-height).
    const PREVIEW_HANDWRITING_X_HEIGHT = 0.72;
    let previewHandwritingScale = null;

    function previewHandwritingScaleFactor() {
        if (previewHandwritingScale != null) return previewHandwritingScale;
        if (!(document.fonts
            && document.fonts.check('16px Propysy')
            && document.fonts.check('16px "Marck Script"'))) {
            return 1; // до завантаження не кешуємо і не міряємо
        }
        let scale = 1;
        try {
            const probe = document.createElement('canvas');
            probe.width = 8;
            probe.height = 8;
            const ctx = probe.getContext('2d');
            const xHeightOf = (family) => {
                ctx.font = '100px ' + family;
                return Number(ctx.measureText('ш').actualBoundingBoxAscent) / 100;
            };
            const measured = xHeightOf(previewTextFont({ handwriting: true }));
            if (Number.isFinite(measured) && measured > 0.05) {
                scale = PREVIEW_HANDWRITING_X_HEIGHT / measured;
            }
        } catch (error) {
            scale = 1;
        }
        if (!Number.isFinite(scale)) scale = 1;
        previewHandwritingScale = Math.min(3, Math.max(1, scale));
        return previewHandwritingScale;
    }

    /** Реальний кегль рукописного тексту в прев'ю (у «кеглях Propysy»). */
    function previewTextSize(object) {
        const size = Math.max(1, Number(object.size) || 32);
        return object.handwriting ? size * previewHandwritingScaleFactor() : size;
    }

    // Сітка поточної дошки, для якої будується прев'ю (встановлюється в buildBoardPreview)
    let previewGrid = 'cell';
    let previewCurrentObjects = [];
    let previewLineGridGap = PAGE_LINE_GAP;
    // Поверхня й тема полотна поточної дошки — фон прев'ю має бути справжнім.
    let previewSurface = { type: 'plain' };
    let previewBoardTheme = 'light';

    function previewTextLineHeight(object) {
        const size = Number(object.size) || 32;
        // Рукописний текст на «Косій» іде цілими рядками зошита (період 18 + 28,5 + 28,5 = 75 px)
        if (previewGrid === 'oblique' && object.handwriting && object.snapLines !== false && Number(object.lineRows) >= 1) {
            return Math.max(1, Math.min(3, Math.round(Number(object.lineRows)))) * 75;
        }
        // На «Лінійці» крок — проміжок між лініями (на A5 ≈ 27,7 px, на A4/A3 — свій)
        if (previewGrid === 'line' && object.handwriting && object.snapLines !== false && Number(object.lineRows) >= 1) {
            const gap = previewLineGridGap > 0 ? previewLineGridGap : PAGE_LINE_GAP;
            return Math.max(1, Math.min(3, Math.round(Number(object.lineRows)))) * gap;
        }
        const factor = object.handwriting ? 1.65 : 1.3;
        const extra = object.handwriting ? 40 : 0;
        const multiplier = Number(object.lineHeight) > 0 ? Number(object.lineHeight) : 1;
        return (size * factor + extra) * multiplier;
    }

    function previewTextTopPadding(object) {
        return object.handwriting ? Math.round((Number(object.size) || 32) * 0.18) : 0;
    }

    // Эмодзи в тексте: картинка занимает em-квадрат, ячейка чуть шире.
    // Пропорции совпадают с app.js, чтобы перенос строк выглядел одинаково.
    function previewTextEmojiMetrics(object) {
        const size = previewTextSize(object);
        return { side: size, advance: size * 1.14 };
    }

    // Приблизная доля кегля от «top»-якоря до базовой линии (для картинок-эмодзи).
    function previewTextBaselineRatio(object) {
        return object.handwriting ? 0.8 : 0.72;
    }

    function previewRichSegments(line) {
        const text = String(line || '');
        if (!text) return [];
        if (!window.WBEmoji) return [{ text, emoji: false }];

        const segments = [];
        let buffer = '';
        for (const cluster of WBEmoji.splitGraphemes(text)) {
            if (WBEmoji.isEmoji(cluster)) {
                if (buffer) { segments.push({ text: buffer, emoji: false }); buffer = ''; }
                segments.push({ text: cluster, emoji: true });
            } else {
                buffer += cluster;
            }
        }
        if (buffer) segments.push({ text: buffer, emoji: false });
        return segments;
    }

    function measurePreviewRichLine(ctx, line, object, metrics) {
        const cell = metrics || previewTextEmojiMetrics(object);
        let width = 0;
        for (const segment of previewRichSegments(line)) {
            width += segment.emoji ? cell.advance : ctx.measureText(segment.text).width;
        }
        return width;
    }

    function drawPreviewRichLine(ctx, line, x, y, object, media, metrics) {
        const cell = metrics || previewTextEmojiMetrics(object);
        const width = measurePreviewRichLine(ctx, line, object, cell);
        const align = object.align || 'left';
        let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
        const imageTop = y + cell.side * previewTextBaselineRatio(object) - cell.side * 0.9;

        for (const segment of previewRichSegments(line)) {
            if (segment.emoji) {
                const image = media && media.get(`emoji:${segment.text}`);
                if (image) {
                    ctx.drawImage(image, cursor + (cell.advance - cell.side) / 2, imageTop, cell.side, cell.side);
                } else {
                    const glyphSize = Math.max(1, previewTextSize(object) * 0.9);
                    ctx.save();
                    ctx.font = `${glyphSize}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif`;
                    const glyphWidth = ctx.measureText(segment.text).width;
                    ctx.fillText(segment.text, cursor + (cell.advance - glyphWidth) / 2, y);
                    ctx.restore();
                }
                cursor += cell.advance;
            } else {
                ctx.fillText(segment.text, cursor, y);
                cursor += ctx.measureText(segment.text).width;
            }
        }
    }

    function wrapPreviewText(ctx, object) {
        const maxWidth = Number(object.width) || 240;
        const cell = previewTextEmojiMetrics(object);
        const result = [];
        for (const paragraph of String(object.text || '').split('\n')) {
            if (!paragraph) { result.push(''); continue; }
            const words = paragraph.split(' ');
            let line = '';
            for (const word of words) {
                const candidate = line ? `${line} ${word}` : word;
                if (!line || measurePreviewRichLine(ctx, candidate, object, cell) <= maxWidth) line = candidate;
                else { result.push(line); line = word; }
            }
            result.push(line);
        }
        return result;
    }

    function previewGeometryVertices(object) {
        // Деформована на дошці фігура має явний полігон — прев'ю має показати саме його.
        if (Array.isArray(object.vertices) && object.vertices.length > 2) return object.vertices;
        const [start, end] = object.points || [];
        if (!start || !end) return Array.isArray(object.points) ? object.points : [];
        const left = Math.min(start.x, end.x);
        const right = Math.max(start.x, end.x);
        const top = Math.min(start.y, end.y);
        const bottom = Math.max(start.y, end.y);
        const middleX = (left + right) / 2;
        const middleY = (top + bottom) / 2;
        const shape = object.shape;

        if (shape === 'rectangle') return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'square') {
            const side = Math.max(right - left, bottom - top);
            const x = start.x <= end.x ? start.x : start.x - side;
            const y = start.y <= end.y ? start.y : start.y - side;
            return [{ x, y }, { x: x + side, y }, { x: x + side, y: y + side }, { x, y: y + side }];
        }
        if (shape === 'triangle') return [{ x: left + (right - left) * .68, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'rightTriangle' || shape === 'right-triangle') return [{ x: left, y: top }, { x: left, y: bottom }, { x: right, y: bottom }];
        if (shape === 'trapezoid') return [{ x: left + (right - left) * .25, y: top }, { x: left + (right - left) * .75, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'rhombus') return [{ x: middleX, y: top }, { x: right, y: middleY }, { x: middleX, y: bottom }, { x: left, y: middleY }];
        if (shape === 'parallelogram') {
            const offset = (right - left) * .22;
            return [{ x: left + offset, y: top }, { x: right, y: top }, { x: right - offset, y: bottom }, { x: left, y: bottom }];
        }
        // Прямой угол слева, как на иконке превью: левая сторона вертикальная,
        // правая — наклонная. Геометрия должна совпадать с app.js.
        if (shape === 'rightTrapezoid' || shape === 'right-trapezoid') return [{ x: left, y: top }, { x: left + (right - left) * .8, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'isoscelesTrapezoid' || shape === 'isosceles-trapezoid') return [{ x: left + (right - left) * .22, y: top }, { x: right - (right - left) * .22, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'kite') return [{ x: middleX, y: top }, { x: right, y: top + (bottom - top) * .38 }, { x: middleX, y: bottom }, { x: left, y: top + (bottom - top) * .38 }];
        if (shape === 'equilateralTriangle' || shape === 'equilateral-triangle') {
            const triangleHeight = Math.min(bottom - top, (right - left) * Math.sqrt(3) / 2);
            return [{ x: middleX, y: middleY - triangleHeight / 2 }, { x: middleX + triangleHeight / Math.sqrt(3), y: middleY + triangleHeight / 2 }, { x: middleX - triangleHeight / Math.sqrt(3), y: middleY + triangleHeight / 2 }];
        }
        if (shape === 'isoscelesTriangle' || shape === 'isosceles-triangle') return [{ x: middleX, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (shape === 'obtuse-triangle') return [{ x: right, y: top }, { x: left + (right - left) * .55, y: bottom }, { x: left, y: bottom }];
        if (shape === 'pentagon' || shape === 'polygon5') {
            const rx = (right - left) / 2, ry = (bottom - top) / 2;
            return Array.from({ length: 5 }, (_, index) => {
                const angle = -Math.PI / 2 + index * Math.PI * 2 / 5;
                return { x: middleX + Math.cos(angle) * rx, y: middleY + Math.sin(angle) * ry };
            });
        }
        if (shape === 'hexagon' || shape === 'polygon6') {
            const rx = (right - left) / 2, ry = (bottom - top) / 2;
            return Array.from({ length: 6 }, (_, index) => {
                const angle = -Math.PI / 2 + index * Math.PI * 2 / 6;
                return { x: middleX + Math.cos(angle) * rx, y: middleY + Math.sin(angle) * ry };
            });
        }
        if (shape === 'star') {
            const rx = (right - left) / 2, ry = (bottom - top) / 2;
            const innerRx = rx * 0.4, innerRy = ry * 0.4;
            const points = [];
            for (let index = 0; index < 10; index++) {
                const angle = -Math.PI / 2 + index * Math.PI / 5;
                points.push({
                    x: middleX + Math.cos(angle) * (index % 2 === 0 ? rx : innerRx),
                    y: middleY + Math.sin(angle) * (index % 2 === 0 ? ry : innerRy)
                });
            }
            return points;
        }
        return Array.isArray(object.points) ? object.points : [];
    }

    function previewArcStart(object) {
        const start = Number(object && object.arcStart);
        return Number.isFinite(start) ? start : 0;
    }

    function previewArcBounds(object) {
        const [center, edge] = object.points || [];
        if (!center || !edge) return null;
        const radius = Math.hypot(edge.x - center.x, edge.y - center.y);
        const sweep = Math.max(0, Math.min(360, Number(object.arcAngle) || 0)) * Math.PI / 180;
        const start = previewArcStart(object);
        const angles = [start, start + sweep];
        for (const quarter of [Math.PI / 2, Math.PI, Math.PI * 1.5, Math.PI * 2]) {
            const delta = ((quarter - start) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
            if (delta > 0 && delta < sweep) angles.push(quarter);
        }
        const xs = angles.map(angle => center.x + Math.cos(angle) * radius);
        const ys = angles.map(angle => center.y + Math.sin(angle) * radius);
        const left = Math.min(...xs), top = Math.min(...ys);
        return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
    }

    function previewObjectOutline(object) {
        if (!object) return { points: [], closed: false };
        if (object.type === 'shape') {
            if (['circle', 'ellipse', 'arc'].includes(object.shape)) {
                const [center, edge] = object.points || [];
                if (!center || !edge) return { points: [], closed: false };
                const rx = object.shape === 'ellipse'
                    ? Math.abs(edge.x - center.x) / 2
                    : (object.shape === 'circle' ? Math.abs(edge.x - center.x) : Math.hypot(edge.x - center.x, edge.y - center.y));
                const ry = object.shape === 'ellipse' ? Math.abs(edge.y - center.y) / 2 : rx;
                const cx = object.shape === 'ellipse' ? (center.x + edge.x) / 2 : center.x;
                const cy = object.shape === 'ellipse' ? (center.y + edge.y) / 2 : center.y;
                const extent = object.shape === 'arc' ? Math.max(0, Math.min(360, Number(object.arcAngle) || 0)) : 360;
                const startAngle = object.shape === 'arc' ? previewArcStart(object) : 0;
                const steps = Math.max(18, Math.ceil(extent / 8));
                const points = [];
                for (let index = 0; index <= steps; index++) {
                    const angle = startAngle + extent * Math.PI / 180 * (index / steps);
                    points.push({ x: cx + Math.max(0.01, rx) * Math.cos(angle), y: cy + Math.max(0.01, ry) * Math.sin(angle) });
                }
                return { points, closed: extent >= 360 };
            }
            return { points: previewGeometryVertices(object), closed: true };
        }
        if (object.type === 'line') return { points: (object.points || []).slice(0, 2), closed: false };
        if (object.type === 'polyline') return { points: (object.points || []).slice(), closed: Boolean(object.closed) };
        let bounds = null;
        if (['graph', 'image', 'video', 'text', 'emoji'].includes(object.type)) {
            const width = Math.max(1, Number(object.width) || 1);
            const height = Math.max(1, Number(object.height) || (object.type === 'text' ? Number(object.size) || 32 : 1));
            bounds = { x: Number(object.x) || 0, y: Number(object.y) || 0, width, height };
        } else if (Array.isArray(object.points) && object.points.length) {
            const xs = object.points.map(point => Number(point.x) || 0);
            const ys = object.points.map(point => Number(point.y) || 0);
            bounds = {
                x: Math.min(...xs),
                y: Math.min(...ys),
                width: Math.max(1, Math.max(...xs) - Math.min(...xs)),
                height: Math.max(1, Math.max(...ys) - Math.min(...ys))
            };
        }
        if (!bounds) return { points: [], closed: true };
        return {
            points: [
                { x: bounds.x, y: bounds.y },
                { x: bounds.x + bounds.width, y: bounds.y },
                { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
                { x: bounds.x, y: bounds.y + bounds.height }
            ],
            closed: true
        };
    }

    function previewOutlineMetrics(outline) {
        let points = outline?.points || [];
        if (outline?.closed && points.length > 2) {
            const first = points[0], last = points[points.length - 1];
            if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) points = points.slice(0, -1);
        }
        if (points.length < 2) return null;
        const count = outline.closed ? points.length : points.length - 1;
        const segments = [];
        let total = 0;
        for (let index = 0; index < count; index++) {
            const start = points[index];
            const end = points[(index + 1) % points.length];
            const length = Math.hypot(end.x - start.x, end.y - start.y);
            segments.push({ start, end, length, from: total, index });
            total += length;
        }
        return { points, closed: outline.closed, segments, total };
    }

    function previewPointAtT(metrics, t) {
        if (!metrics || metrics.total <= 1e-6) return null;
        const target = Math.max(0, Math.min(1, Number(t) || 0)) * metrics.total;
        for (let index = 0; index < metrics.segments.length; index++) {
            const segment = metrics.segments[index];
            if (target <= segment.from + segment.length || index === metrics.segments.length - 1) {
                const local = segment.length > 1e-6 ? (target - segment.from) / segment.length : 0;
                return {
                    x: segment.start.x + (segment.end.x - segment.start.x) * local,
                    y: segment.start.y + (segment.end.y - segment.start.y) * local
                };
            }
        }
        return null;
    }

    function previewRotatePoint(point, center, angle) {
        if (!angle) return { x: point.x, y: point.y };
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const dx = point.x - center.x, dy = point.y - center.y;
        return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
    }

    function previewConnectorEndpoint(objects, endpoint) {
        if (!endpoint) return null;
        const host = endpoint.objectId ? objects.find(item => item.id === endpoint.objectId) : null;
        if (host) {
            const outline = previewObjectOutline(host);
            const metrics = previewOutlineMetrics(outline);
            let local = null;
            const anchor = endpoint.anchor;
            if (anchor?.kind === 'solid-vertex' && Number.isInteger(anchor.index)) {
                const vertex = host.solidMesh?.vertices?.[anchor.index];
                if (vertex) local = { x: Number(vertex.x) || 0, y: Number(vertex.y) || 0 };
            } else if (anchor?.kind === 'solid-edge' && Number.isInteger(anchor.edgeIndex)) {
                const edge = host.solidMesh?.edges?.[anchor.edgeIndex];
                const first = edge ? host.solidMesh?.vertices?.[edge.a] : null;
                const second = edge ? host.solidMesh?.vertices?.[edge.b] : null;
                if (first && second) {
                    const fraction = Math.max(0, Math.min(1, Number(anchor.fraction) || 0));
                    local = {
                        x: Number(first.x) + (Number(second.x) - Number(first.x)) * fraction,
                        y: Number(first.y) + (Number(second.y) - Number(first.y)) * fraction
                    };
                }
            } else if (anchor?.kind === 'vertex' && Number.isInteger(anchor.index) && outline.points[anchor.index]) {
                local = outline.points[anchor.index];
            } else if (anchor?.kind === 'edge' && Number.isInteger(anchor.edgeIndex) && metrics) {
                const segment = metrics.segments[anchor.edgeIndex];
                if (segment) {
                    const fraction = Math.max(0, Math.min(1, Number(anchor.fraction) || 0));
                    local = {
                        x: segment.start.x + (segment.end.x - segment.start.x) * fraction,
                        y: segment.start.y + (segment.end.y - segment.start.y) * fraction
                    };
                }
            } else if (metrics) {
                local = previewPointAtT(metrics, endpoint.t);
            }
            if (local) {
                const bounds = previewObjectBounds(host, { save() {}, restore() {}, measureText: () => ({ width: 0 }), font: '' });
                const center = bounds ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : { x: 0, y: 0 };
                return previewRotatePoint(local, center, Number(host.rotation) || 0);
            }
        }
        if (Number.isFinite(endpoint.x) && Number.isFinite(endpoint.y)) return { x: endpoint.x, y: endpoint.y };
        return null;
    }

    /** Зовнішня нормаль до контуру хоста — щоб стрілка в прев'ю теж була перпендикулярна. */
    function previewEndpointNormal(objects, endpoint) {
        if (!endpoint?.objectId) return null;
        const host = objects.find(item => item.id === endpoint.objectId);
        if (!host) return null;
        const outline = previewObjectOutline(host);
        const metrics = previewOutlineMetrics(outline);
        if (!metrics || metrics.total <= 1e-6) return null;
        let segment = null;
        const anchor = endpoint.anchor;
        if (anchor?.kind === 'edge' && Number.isInteger(anchor.edgeIndex)) {
            segment = metrics.segments[anchor.edgeIndex] || null;
        } else if (anchor?.kind === 'vertex' && Number.isInteger(anchor.index)) {
            segment = metrics.segments[Math.min(anchor.index, metrics.segments.length - 1)] || null;
        }
        if (!segment) {
            let local = null;
            if (anchor?.kind === 'solid-vertex' && host.solidMesh?.vertices?.[anchor.index]) {
                const vertex = host.solidMesh.vertices[anchor.index];
                local = { x: Number(vertex.x) || 0, y: Number(vertex.y) || 0 };
            } else if (anchor?.kind === 'solid-edge' && host.solidMesh?.edges?.[anchor.edgeIndex]) {
                const edge = host.solidMesh.edges[anchor.edgeIndex];
                const first = host.solidMesh.vertices?.[edge.a];
                const second = host.solidMesh.vertices?.[edge.b];
                if (first && second) local = { x: (Number(first.x) + Number(second.x)) / 2, y: (Number(first.y) + Number(second.y)) / 2 };
            } else if (anchor && Number.isFinite(anchor.t)) {
                local = previewPointAtT(metrics, anchor.t);
            } else {
                local = previewConnectorEndpoint(objects, endpoint);
            }
            if (!local) return null;
            for (const candidate of metrics.segments) {
                const distance = Math.hypot(
                    (candidate.start.x + candidate.end.x) / 2 - local.x,
                    (candidate.start.y + candidate.end.y) / 2 - local.y
                );
                if (!segment || distance < segment.distance) segment = { ...candidate, distance };
            }
        }
        if (!segment) return null;
        const dx = segment.end.x - segment.start.x;
        const dy = segment.end.y - segment.start.y;
        const length = Math.hypot(dx, dy);
        if (length <= 1e-6) return null;
        let normal = { x: dy / length, y: -dx / length };
        const points = metrics.points;
        const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }), { x: 0, y: 0 });
        const middle = { x: (segment.start.x + segment.end.x) / 2, y: (segment.start.y + segment.end.y) / 2 };
        if ((middle.x - center.x) * normal.x + (middle.y - center.y) * normal.y < 0) {
            normal = { x: -normal.x, y: -normal.y };
        }
        const rotation = Number(host.rotation) || 0;
        if (rotation) normal = previewRotatePoint(normal, { x: 0, y: 0 }, rotation);
        return normal;
    }

    function previewConnectorSamples(connector, objects) {
        const from = previewConnectorEndpoint(objects, connector.from);
        const to = previewConnectorEndpoint(objects, connector.to);
        if (!from || !to) return [];
        const width = Math.max(1, Number(connector.width) || Number(connector._previewWidth) || 2);
        const gap = Math.max(2, width * 1.5);
        const normalFrom = previewEndpointNormal(objects, connector.from);
        const normalTo = previewEndpointNormal(objects, connector.to);
        const start = normalFrom ? { x: from.x + normalFrom.x * gap, y: from.y + normalFrom.y * gap } : from;
        const end = normalTo ? { x: to.x + normalTo.x * gap, y: to.y + normalTo.y * gap } : to;
        const center = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const stored = Array.isArray(connector.waypoints) ? connector.waypoints.map(item => ({
            x: center.x + (Number(item.u) || 0),
            y: center.y + (Number(item.v) || 0)
        })) : [];
        const waypoints = stored.map(point => previewRotatePoint(point, center, angle));
        const body = waypoints.map(point => ({ x: point.x, y: point.y }));
        const ensureStub = (anchor, normal, atStart) => {
            const stubDistance = Math.max(24, gap + 16);
            const current = atStart ? body[0] : body[body.length - 1];
            if (current) {
                const dx = current.x - anchor.x, dy = current.y - anchor.y;
                const length = Math.hypot(dx, dy);
                if (length > 1e-6 && (dx * normal.x + dy * normal.y) / length > 0.98 && length >= gap + 2) return;
            }
            const stub = { x: anchor.x + normal.x * stubDistance, y: anchor.y + normal.y * stubDistance };
            if (atStart) body.unshift(stub); else body.push(stub);
        };
        if (normalFrom) ensureStub(from, normalFrom, true);
        if (normalTo) ensureStub(to, normalTo, false);
        const control = [start, ...body, end];
        if ((connector.route || 'smooth') === 'smooth' && control.length > 2) {
            const samples = [control[0]];
            for (let index = 0; index < control.length - 1; index++) {
                const p0 = control[index - 1] || control[index];
                const p1 = control[index];
                const p2 = control[index + 1];
                const p3 = control[index + 2] || p2;
                for (let step = 1; step <= 14; step++) {
                    const t = step / 14;
                    const mt = 1 - t;
                    const c1 = {
                        x: p1.x + PREVIEW_CURVE_TENSION * (p2.x - p0.x) / 6,
                        y: p1.y + PREVIEW_CURVE_TENSION * (p2.y - p0.y) / 6
                    };
                    const c2 = {
                        x: p2.x - PREVIEW_CURVE_TENSION * (p3.x - p1.x) / 6,
                        y: p2.y - PREVIEW_CURVE_TENSION * (p3.y - p1.y) / 6
                    };
                    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
                    samples.push({
                        x: a * p1.x + b * c1.x + c * c2.x + d * p2.x,
                        y: a * p1.y + b * c1.y + c * c2.y + d * p2.y
                    });
                }
            }
            return samples;
        }
        if ((connector.route || 'smooth') === 'elbow') {
            const result = [control[0]];
            for (let index = 1; index < control.length; index++) {
                const previous = control[index - 1], next = control[index];
                if (Math.abs(next.x - previous.x) > 1e-6 && Math.abs(next.y - previous.y) > 1e-6) {
                    if (Math.abs(next.x - previous.x) >= Math.abs(next.y - previous.y)) result.push({ x: next.x, y: previous.y });
                    else result.push({ x: previous.x, y: next.y });
                }
                result.push(next);
            }
            return result;
        }
        return control;
    }

    function previewConnectorBounds(object, objects) {
        const samples = previewConnectorSamples(object, objects);
        if (!samples.length) return null;
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const point of samples) {
            left = Math.min(left, point.x); right = Math.max(right, point.x);
            top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
        }
        const pad = Math.max(4, Number(object.width) || 2, object.labelEnabled && String(object.label || '').trim() ? 50 : 0);
        return { x: left - pad, y: top - pad, width: right - left + pad * 2, height: bottom - top + pad * 2 };
    }

    function previewObjectBounds(object, ctx) {
        if (!object || typeof object !== 'object') return null;

        if (object.type === 'connector') {
            const objects = previewCurrentObjects || [];
            return previewConnectorBounds(object, objects);
        }

        if (object.type === 'text') {
            const text = String(object.text || '');
            if (!text.trim()) return null;
            ctx.save();
            ctx.font = `${previewTextSize(object)}px ${previewTextFont(object)}`;
            const lines = wrapPreviewText(ctx, object);
            const height = previewTextTopPadding(object) + lines.length * previewTextLineHeight(object);
            ctx.restore();
            return {
                x: Number(object.x) || 0,
                y: Number(object.y) || 0,
                width: Math.max(1, Number(object.width) || 240),
                height: Math.max(1, height)
            };
        }

        if (object.type === 'graph' || object.type === 'image' || object.type === 'video') {
            const width = Number(object.width) || 0;
            const height = Number(object.height) || 0;
            if (!width || !height) return null;
            return { x: Number(object.x) || 0, y: Number(object.y) || 0, width, height };
        }

        if (object.type === 'emoji') {
            const side = Math.max(1, Number(object.width) || 72);
            return {
                x: Number(object.x) || 0,
                y: Number(object.y) || 0,
                width: side,
                height: Math.max(1, Number(object.height) || side)
            };
        }

        if (object.type === 'shape' && object.shape === 'circle' && Array.isArray(object.points) && object.points.length > 1) {
            const radius = Math.abs(object.points[1].x - object.points[0].x);
            return { x: object.points[0].x - radius, y: object.points[0].y - radius, width: radius * 2, height: radius * 2 };
        }

        if (object.type === 'shape' && object.shape === 'ellipse' && Array.isArray(object.points) && object.points.length > 1) {
            const [first, second] = object.points;
            return {
                x: Math.min(first.x, second.x),
                y: Math.min(first.y, second.y),
                width: Math.abs(second.x - first.x),
                height: Math.abs(second.y - first.y)
            };
        }

        if (object.type === 'shape' && object.shape === 'arc' && Array.isArray(object.points) && object.points.length > 1) {
            return previewArcBounds(object);
        }

        const points = object.type === 'shape' ? previewGeometryVertices(object) : (Array.isArray(object.points) ? object.points : []);
        if (points.length) {
            const xs = points.map(point => Number(point.x) || 0);
            const ys = points.map(point => Number(point.y) || 0);
            const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
            return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
        }

        const width = Number(object.width) || 0;
        const height = Number(object.height) || 0;
        if (width && height) return { x: Number(object.x) || 0, y: Number(object.y) || 0, width, height };
        return null;
    }

    function previewContentBounds(objects, ctx) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const object of objects) {
            const bounds = previewObjectBounds(object, ctx);
            if (!bounds) continue;
            let left = bounds.x;
            let top = bounds.y;
            let right = bounds.x + bounds.width;
            let bottom = bounds.y + bounds.height;
            const rotation = Number(object.rotation) || 0;
            if (rotation) {
                const centerX = (left + right) / 2;
                const centerY = (top + bottom) / 2;
                const radius = Math.hypot(right - left, bottom - top) / 2;
                left = centerX - radius;
                right = centerX + radius;
                top = centerY - radius;
                bottom = centerY + radius;
            }
            minX = Math.min(minX, left);
            minY = Math.min(minY, top);
            maxX = Math.max(maxX, right);
            maxY = Math.max(maxY, bottom);
        }
        if (!Number.isFinite(minX)) return null;
        return {
            x: minX,
            y: minY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY)
        };
    }

    function previewIntersects(bounds, view) {
        return bounds.x + bounds.width >= view.x
            && bounds.x <= view.x + view.width
            && bounds.y + bounds.height >= view.y
            && bounds.y <= view.y + view.height;
    }

    // ==================== ПРЕВЬЮ: РИСОВАНИЕ ====================

    function applyPreviewStyle(ctx, object, scale) {
        ctx.strokeStyle = previewInkColor(object.color, '#111827');
        ctx.fillStyle = previewInkColor(object.fillColor, '#111827');
        const baseWidth = Number(object.width) || 2;
        // Толщина в мини-карте: не тоньше 0.8 px и не толще 3 px на экране.
        const lineWidth = Math.min(Math.max(baseWidth * scale, 0.8), 3) / scale;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const style = object.style || 'solid';
        if (style === 'dashed') ctx.setLineDash([lineWidth * 3.5, lineWidth * 2]);
        else if (style === 'dotted') ctx.setLineDash([0.1, lineWidth * 2.2]);
        else if (style === 'dashdot') ctx.setLineDash([lineWidth * 3.5, lineWidth * 1.8, 0.1, lineWidth * 1.8]);
        else ctx.setLineDash([]);
    }

    function tracePreviewSmoothPath(ctx, points) {
        if (!points.length) return;
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        if (points.length === 2) {
            ctx.lineTo(points[1].x, points[1].y);
            return;
        }
        for (let index = 0; index < points.length - 1; index++) {
            const p0 = points[index - 1] || points[index];
            const p1 = points[index];
            const p2 = points[index + 1];
            const p3 = points[index + 2] || p2;
            ctx.bezierCurveTo(
                p1.x + (p2.x - p0.x) / 6,
                p1.y + (p2.y - p0.y) / 6,
                p2.x - (p3.x - p1.x) / 6,
                p2.y - (p3.y - p1.y) / 6,
                p2.x,
                p2.y
            );
        }
    }

    function drawPreviewText(ctx, object, media) {
        const text = String(object.text || '');
        if (!text.trim()) return;
        ctx.save();
        ctx.setLineDash([]);
        ctx.font = `${previewTextSize(object)}px ${previewTextFont(object)}`;
        ctx.fillStyle = previewInkColor(object.color, '#111827');
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left'; // выравнивание считаем сами: в строке могут быть картинки-эмодзи
        const width = Number(object.width) || 240;
        const lines = wrapPreviewText(ctx, object);
        const lineHeight = previewTextLineHeight(object);
        const topPadding = previewTextTopPadding(object);
        const x = object.align === 'center' ? object.x + width / 2 : object.align === 'right' ? object.x + width : object.x;
        const cell = previewTextEmojiMetrics(object);
        lines.forEach((line, index) => {
            drawPreviewRichLine(ctx, line, x, object.y + topPadding + index * lineHeight, object, media, cell);
        });
        ctx.restore();
    }

    function drawPreviewEmoji(ctx, object, media) {
        const width = Math.max(1, Number(object.width) || 72);
        const height = Math.max(1, Number(object.height) || width);
        const size = Math.min(width, height);
        const emoji = object.emoji || '😀';
        const image = media && media.get(`emoji:${emoji}`);

        ctx.save();
        ctx.setLineDash([]);
        if (image) {
            ctx.drawImage(image, object.x, object.y, width, height);
        } else {
            ctx.font = `${Math.max(1, size * 0.88)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#000000';
            ctx.fillText(emoji, object.x + width / 2, object.y + height / 2);
        }
        ctx.restore();
    }

    function drawPreviewImage(ctx, object, scale, media) {
        const image = media.get(object.id);
        if (image) {
            ctx.drawImage(image, object.x, object.y, object.width, object.height);
            return;
        }
        const x = object.x, y = object.y, width = object.width, height = object.height;
        const line = 0.8 / scale;
        ctx.save();
        ctx.fillStyle = 'rgba(148, 163, 184, .14)';
        ctx.strokeStyle = 'rgba(100, 116, 139, .45)';
        ctx.lineWidth = line;
        ctx.setLineDash([4 / scale, 4 / scale]);
        ctx.fillRect(x, y, width, height);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(71, 85, 105, .55)';
        const size = Math.min(width, height) * 0.2;
        const centerX = x + width / 2;
        const centerY = y + height / 2;
        ctx.strokeRect(centerX - size, centerY - size * 0.8, size * 2, size * 1.6);
        ctx.beginPath();
        ctx.moveTo(centerX - size * 0.7, centerY + size * 0.5);
        ctx.lineTo(centerX - size * 0.15, centerY - size * 0.1);
        ctx.lineTo(centerX + size * 0.2, centerY + size * 0.25);
        ctx.lineTo(centerX + size * 0.6, centerY - size * 0.35);
        ctx.lineTo(centerX + size * 0.8, centerY + size * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(centerX + size * 0.45, centerY - size * 0.4, size * 0.18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    function drawPreviewVideo(ctx, object, scale, media) {
        const x = object.x, y = object.y, width = object.width, height = object.height;
        const poster = media.get(object.id);
        ctx.save();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, width, height, Math.min(14, width * 0.04, height * 0.08));
        else ctx.rect(x, y, width, height);
        ctx.clip();
        if (poster) {
            ctx.drawImage(poster, x, y, width, height);
            ctx.fillStyle = 'rgba(2, 6, 23, 0.22)';
            ctx.fillRect(x, y, width, height);
        } else {
            const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
            gradient.addColorStop(0, '#0b1220');
            gradient.addColorStop(1, '#1f2b44');
            ctx.fillStyle = gradient;
            ctx.fillRect(x, y, width, height);
        }
        const radius = Math.min(width, height) * 0.14;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.beginPath();
        ctx.arc(x + width / 2, y + height / 2, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#111827';
        ctx.beginPath();
        ctx.moveTo(x + width / 2 - radius * 0.28, y + height / 2 - radius * 0.42);
        ctx.lineTo(x + width / 2 + radius * 0.5, y + height / 2);
        ctx.lineTo(x + width / 2 - radius * 0.28, y + height / 2 + radius * 0.42);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    function previewEvaluateAst(node, x, y) {
        if (!node || typeof node !== 'object') return NaN;
        if (node.type === 'number') return node.value;
        if (node.type === 'variable') return node.name === 'y' ? y : x;
        if (node.type === 'unary') return node.op === '-' ? -previewEvaluateAst(node.value, x, y) : previewEvaluateAst(node.value, x, y);
        if (node.type === 'function') {
            if (node.name === 'nthroot') {
                const args = node.arguments || [];
                if (args.length !== 2) return NaN;
                const n = Number(previewEvaluateAst(args[0], x, y));
                const value = Number(previewEvaluateAst(args[1], x, y));
                if (!Number.isFinite(n) || n === 0 || !Number.isFinite(value)) return NaN;
                if (value < 0) {
                    if (!Number.isInteger(n) || Math.abs(n % 2) !== 1) return NaN;
                    return -Math.pow(-value, 1 / n);
                }
                return Math.pow(value, 1 / n);
            }
            const value = previewEvaluateAst(node.argument, x, y);
            const functions = { sin: Math.sin, cos: Math.cos, tan: Math.tan, cot: x => Math.cos(x) / Math.sin(x), sec: x => 1 / Math.cos(x), csc: x => 1 / Math.sin(x), arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, sqrt: Math.sqrt, abs: Math.abs, log: Math.log, ln: Math.log, lg: Math.log10, exp: Math.exp };
            return functions[node.name] ? functions[node.name](value) : NaN;
        }
        const left = previewEvaluateAst(node.left, x, y);
        const right = previewEvaluateAst(node.right, x, y);
        if (node.op === '+') return left + right;
        if (node.op === '-') return left - right;
        if (node.op === '*') return left * right;
        if (node.op === '/') return left / right;
        return left ** right;
    }

    /** Мини-версия marching squares для неявных уравнений в превью доски. */
    function previewDrawImplicitFunction(ctx, graph, fn, scale, centerX, centerY, unit) {
        const halfWidth = graph.width / 2 / unit;
        const halfHeight = graph.height / 2 / unit;
        const columns = Math.max(24, Math.min(96, Math.round(graph.width / 12)));
        const rows = Math.max(24, Math.min(96, Math.round(graph.height / 12)));
        const stepX = (halfWidth * 2) / columns;
        const stepY = (halfHeight * 2) / rows;
        const rowSize = columns + 1;
        const values = new Float64Array(rowSize * (rows + 1));
        const relation = (x, y) => previewEvaluateAst(fn.left, x, y) - previewEvaluateAst(fn.right, x, y);
        for (let row = 0; row <= rows; row++) {
            const y = halfHeight - row * stepY;
            for (let column = 0; column <= columns; column++) {
                const value = relation(-halfWidth + column * stepX, y);
                values[row * rowSize + column] = Number.isFinite(value) ? value : NaN;
            }
        }
        const mix = (from, to, amount) => from + (to - from) * amount;
        const screenX = column => centerX + (-halfWidth + column * stepX) * unit;
        const screenY = row => centerY - (halfHeight - row * stepY) * unit;
        ctx.strokeStyle = fn.color || graph.color || '#E11D48';
        ctx.lineWidth = Math.max(0.8 / scale, (Number(fn.strokeWidth) || 2) / scale);
        ctx.beginPath();
        for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
                const topLeft = values[row * rowSize + column];
                const topRight = values[row * rowSize + column + 1];
                const bottomRight = values[(row + 1) * rowSize + column + 1];
                const bottomLeft = values[(row + 1) * rowSize + column];
                if (![topLeft, topRight, bottomRight, bottomLeft].every(Number.isFinite)) continue;
                const leftX = screenX(column);
                const rightX = screenX(column + 1);
                const topY = screenY(row);
                const bottomY = screenY(row + 1);
                const crossings = [];
                const cross = (firstValue, secondValue) => (firstValue < 0) !== (secondValue < 0);
                const amount = (firstValue, secondValue) => firstValue / (firstValue - secondValue);
                if (cross(topLeft, topRight)) {
                    const t = amount(topLeft, topRight);
                    crossings.push({ x: mix(leftX, rightX, t), y: topY });
                }
                if (cross(topRight, bottomRight)) {
                    const t = amount(topRight, bottomRight);
                    crossings.push({ x: rightX, y: mix(topY, bottomY, t) });
                }
                if (cross(bottomLeft, bottomRight)) {
                    const t = amount(bottomLeft, bottomRight);
                    crossings.push({ x: mix(leftX, rightX, t), y: bottomY });
                }
                if (cross(topLeft, bottomLeft)) {
                    const t = amount(topLeft, bottomLeft);
                    crossings.push({ x: leftX, y: mix(topY, bottomY, t) });
                }
                for (let index = 0; index + 1 < crossings.length; index += 2) {
                    ctx.moveTo(crossings[index].x, crossings[index].y);
                    ctx.lineTo(crossings[index + 1].x, crossings[index + 1].y);
                }
            }
        }
        ctx.stroke();
    }

    function drawPreviewGraph(ctx, graph, scale) {
        const x = graph.x, y = graph.y, width = graph.width, height = graph.height;
        if (!width || !height) return;
        const palette = currentDocumentPalette();
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
        ctx.fillStyle = previewGraphBackground(graph);
        ctx.fillRect(x, y, width, height);

        const unit = Number(graph.unit) || 32;
        const centerX = x + width / 2;
        const centerY = y + height / 2;
        const step = Math.max(unit, width / 120);
        const line = 0.7 / scale;

        // Единичная окружность: узнаваемый круг с радиусом и точкой.
        if (graph.mode === 'unit-circle') {
            const settings = graph.unitCircle && typeof graph.unitCircle === 'object' ? graph.unitCircle : {};
            const angle = Number.isFinite(Number(settings.angle)) ? Number(settings.angle) : Math.PI / 6;
            // Радиус считает тот же модуль, что и холст (unit-circle-layout.js):
            // круг занимает полотно целиком, иначе превью врало бы о доске.
            const radius = window.UnitCircleLayout
                ? Math.max(8, UnitCircleLayout.radiusFor(width, height, {
                    showTangent: settings.showTangent === true,
                    showCotangent: settings.showCotangent === true
                }))
                : Math.max(8, Math.min(unit, Math.min(width, height) * 0.42));
            const pointX = centerX + radius * Math.cos(angle);
            const pointY = centerY - radius * Math.sin(angle);
            const axisColor = graph.stroke || palette.graphAxis;

            ctx.strokeStyle = palette.graphUcGrid;
            ctx.lineWidth = line;
            ctx.beginPath();
            for (let value = Math.ceil(-width / 2 / (radius / 10)); value <= Math.floor(width / 2 / (radius / 10)); value++) {
                ctx.moveTo(centerX + value * radius / 10, y);
                ctx.lineTo(centerX + value * radius / 10, y + height);
            }
            for (let value = Math.ceil(-height / 2 / (radius / 10)); value <= Math.floor(height / 2 / (radius / 10)); value++) {
                ctx.moveTo(x, centerY + value * radius / 10);
                ctx.lineTo(x + width, centerY + value * radius / 10);
            }
            ctx.stroke();

            ctx.strokeStyle = palette.graphUcGridMajor;
            ctx.lineWidth = Math.max(line, 1 / scale);
            ctx.beginPath();
            ctx.moveTo(centerX + radius, y);
            ctx.lineTo(centerX + radius, y + height);
            ctx.moveTo(centerX - radius, y);
            ctx.lineTo(centerX - radius, y + height);
            ctx.moveTo(x, centerY + radius);
            ctx.lineTo(x + width, centerY + radius);
            ctx.moveTo(x, centerY - radius);
            ctx.lineTo(x + width, centerY - radius);
            ctx.stroke();

            ctx.strokeStyle = axisColor;
            ctx.lineWidth = Math.max(line, 1 / scale);
            ctx.beginPath();
            ctx.moveTo(centerX, centerY - radius * 1.15);
            ctx.lineTo(centerX, centerY + radius * 1.15);
            ctx.moveTo(centerX - radius * 1.15, centerY);
            ctx.lineTo(centerX + radius * 1.15, centerY);
            ctx.stroke();

            ctx.strokeStyle = graph.ucColor || axisColor;
            ctx.lineWidth = Math.max(line, 1.4 / scale);
            ctx.beginPath();
            ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
            ctx.moveTo(centerX, centerY);
            ctx.lineTo(pointX, pointY);
            ctx.stroke();

            if (settings.showSin) {
                ctx.strokeStyle = palette.graphUcSin;
                ctx.lineWidth = Math.max(line, 1.2 / scale);
                ctx.beginPath();
                ctx.moveTo(pointX, pointY);
                ctx.lineTo(centerX, pointY);
                ctx.stroke();
            }
            if (settings.showCos) {
                ctx.strokeStyle = palette.graphUcCos;
                ctx.lineWidth = Math.max(line, 1.2 / scale);
                ctx.beginPath();
                ctx.moveTo(pointX, pointY);
                ctx.lineTo(pointX, centerY);
                ctx.stroke();
            }

            ctx.fillStyle = palette.graphUcPoint;
            ctx.beginPath();
            ctx.arc(pointX, pointY, Math.max(1.6 / scale, radius * 0.055), 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = graph.stroke || palette.graphAxis;
            ctx.lineWidth = Math.max(line, 1 / scale);
            ctx.setLineDash([]);
            ctx.strokeRect(x, y, width, height);
            ctx.restore();
            return;
        }

        ctx.strokeStyle = palette.graphGrid;
        ctx.lineWidth = line;
        ctx.beginPath();
        for (let value = Math.ceil(-width / 2 / step); value <= Math.floor(width / 2 / step); value++) {
            ctx.moveTo(centerX + value * step, y);
            ctx.lineTo(centerX + value * step, y + height);
        }
        for (let value = Math.ceil(-height / 2 / step); value <= Math.floor(height / 2 / step); value++) {
            ctx.moveTo(x, centerY + value * step);
            ctx.lineTo(x + width, centerY + value * step);
        }
        ctx.stroke();

        ctx.strokeStyle = graph.stroke || palette.graphAxis;
        ctx.lineWidth = Math.max(line, 1 / scale);
        ctx.beginPath();
        ctx.moveTo(centerX, y);
        ctx.lineTo(centerX, y + height);
        ctx.moveTo(x, centerY);
        ctx.lineTo(x + width, centerY);
        ctx.stroke();

        const functions = Array.isArray(graph.functions)
            ? graph.functions
            : (graph.ast ? [{ ast: graph.ast, color: graph.color, expression: graph.expression }] : []);
        for (const fn of functions) {
            if (fn?.implicit && fn.left && fn.right) {
                previewDrawImplicitFunction(ctx, graph, fn, scale, centerX, centerY, unit);
                continue;
            }
            if (!fn || !fn.ast) continue;
            const count = Math.min(1200, Math.max(240, Math.round(width * 1.2)));
            const left = -width / 2 / unit;
            const right = width / 2 / unit;
            ctx.strokeStyle = fn.color || graph.color || '#E11D48';
            ctx.lineWidth = Math.max(0.8 / scale, (Number(fn.strokeWidth) || 2) / scale);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.setLineDash([]);
            ctx.beginPath();
            let previous = null;
            for (let index = 0; index <= count; index++) {
                const valueX = left + (right - left) * index / count;
                const valueY = previewEvaluateAst(fn.ast, valueX);
                if (!Number.isFinite(valueY) || Math.abs(valueY) > height * 10 / unit) {
                    previous = null;
                    continue;
                }
                const pointX = centerX + valueX * unit;
                const pointY = centerY - valueY * unit;
                if (!previous) ctx.moveTo(pointX, pointY);
                else ctx.lineTo(pointX, pointY);
                previous = { x: pointX, y: pointY };
            }
            ctx.stroke();
        }

        const firstExpression = functions.find(fn => fn && fn.expression && fn.expression.trim());
        if (firstExpression) {
            const expressionText = String(firstExpression.expression).replace(/^\s*(?:y|f\(x\))\s*=\s*/i, '');
            const text = firstExpression.implicit ? expressionText : `y = ${expressionText}`;
            const fontSize = 11 / scale;
            ctx.font = `${fontSize}px sans-serif`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const metrics = ctx.measureText(text);
            ctx.fillStyle = palette.graphLegend;
            ctx.fillRect(x + 4 / scale, y + 4 / scale, metrics.width + 6 / scale, fontSize * 1.5);
            ctx.fillStyle = firstExpression.color || '#E11D48';
            ctx.fillText(text, x + 7 / scale, y + 6 / scale);
        }

        ctx.strokeStyle = graph.stroke || palette.graphAxis;
        ctx.lineWidth = Math.max(line, 1 / scale);
        ctx.setLineDash([]);
        ctx.strokeRect(x, y, width, height);
        ctx.restore();
    }

    // Упрощённые 3D-фигуры: для мини-карты достаточно узнаваемого силуэта.
    function drawPreviewSolid(ctx, object, scale) {
        const [first, second] = object.points || [];
        if (!first || !second) return;
        const x = Math.min(first.x, second.x);
        const y = Math.min(first.y, second.y);
        const width = Math.abs(second.x - first.x);
        const height = Math.abs(second.y - first.y);
        if (!width || !height) return;
        const type = object.solidVariant || 'cube';
        const baseWidth = Number(object.width) || 2;
        const line = Math.min(Math.max(baseWidth * scale, 0.8), 3) / scale;
        ctx.save();
        ctx.strokeStyle = previewInkColor(object.color, '#111827');
        ctx.fillStyle = previewInkColor(object.fillColor, '#111827');
        ctx.lineWidth = line;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([]);

        const fill = (points) => {
            if (!object.fill || !points || points.length < 3) return;
            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);
            for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
            ctx.closePath();
            ctx.fill();
        };
        const edge = (a, b, hidden = false) => {
            ctx.save();
            ctx.setLineDash(hidden ? [6 / scale, 6 / scale] : []);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
            ctx.restore();
        };

        // Після правки вершини 3D-фігура має явний mesh: превʼю має
        // повторити його, інакше міні-карта покаже стару форму.
        const mesh = object.solidMesh;
        if (mesh && Array.isArray(mesh.faces) && mesh.faces.length) {
            const faceOrder = Array.isArray(mesh.faceOrder) && mesh.faceOrder.length === mesh.faces.length
                ? mesh.faceOrder
                : mesh.faces.map((_, index) => index);
            for (const faceIndex of faceOrder) {
                const face = mesh.faces[faceIndex];
                const points = (face?.vertices || []).map(index => mesh.vertices?.[index]).filter(Boolean);
                fill(points);
            }
            for (const item of mesh.edges || []) {
                const a = mesh.vertices?.[item.a];
                const b = mesh.vertices?.[item.b];
                if (a && b) edge(a, b, item.hidden);
            }
            ctx.restore();
            return;
        }

        if (type === 'sphere') {
            const radius = Math.min(width, height) / 2;
            const centerX = x + width / 2;
            const centerY = y + height / 2;
            if (object.fill) {
                ctx.beginPath();
                ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.ellipse(centerX, centerY, radius, radius * 0.35, 0, 0, Math.PI);
            ctx.stroke();
            ctx.restore();
            return;
        }

        if (type === 'cone' || type === 'truncated_cone' || type === 'cylinder') {
            const rx = width / 2;
            const ry = Math.min(height * 0.14, width * 0.2);
            const topCenter = { x: x + width / 2, y: y + ry };
            const bottomCenter = { x: x + width / 2, y: y + height - ry };
            if (type === 'cone') {
                edge({ x: x + width / 2, y }, { x, y: bottomCenter.y });
                edge({ x: x + width / 2, y }, { x: x + width, y: bottomCenter.y });
                ctx.beginPath();
                ctx.ellipse(bottomCenter.x, bottomCenter.y, rx, ry, 0, 0, Math.PI);
                ctx.stroke();
            } else if (type === 'truncated_cone') {
                const topRx = width * 0.3;
                edge({ x: topCenter.x - topRx, y: topCenter.y }, { x: bottomCenter.x - rx, y: bottomCenter.y });
                edge({ x: topCenter.x + topRx, y: topCenter.y }, { x: bottomCenter.x + rx, y: bottomCenter.y });
                ctx.beginPath();
                ctx.ellipse(topCenter.x, topCenter.y, topRx, ry * 0.6, 0, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.ellipse(bottomCenter.x, bottomCenter.y, rx, ry, 0, 0, Math.PI);
                ctx.stroke();
            } else {
                edge({ x, y: topCenter.y }, { x, y: bottomCenter.y });
                edge({ x: x + width, y: topCenter.y }, { x: x + width, y: bottomCenter.y });
                ctx.beginPath();
                ctx.ellipse(topCenter.x, topCenter.y, rx, ry, 0, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.ellipse(bottomCenter.x, bottomCenter.y, rx, ry, 0, 0, Math.PI);
                ctx.stroke();
            }
            ctx.restore();
            return;
        }

        if (type === 'pyramid' || type === 'triangular_pyramid' || type === 'truncated_pyramid') {
            const apex = { x: x + width * 0.5, y };
            const frontLeft = { x, y: y + height };
            const frontRight = { x: x + width, y: y + height };
            const backLeft = { x: x + width * 0.28, y: y + height * 0.78 };
            const backRight = { x: x + width * 0.78, y: y + height * 0.78 };
            fill([frontLeft, frontRight, backRight, backLeft]);
            edge(apex, frontLeft);
            edge(apex, frontRight);
            edge(apex, backLeft, true);
            edge(apex, backRight, true);
            edge(frontLeft, frontRight);
            edge(frontLeft, backLeft, true);
            edge(frontRight, backRight, true);
            edge(backLeft, backRight, true);
            ctx.restore();
            return;
        }

        // Параллелепипед/призма/куб — общий узнаваемый каркас.
        const depth = Math.min(width, height) * 0.28;
        const frontTopLeft = { x, y: y + depth };
        const frontTopRight = { x: x + width - depth, y: y + depth };
        const frontBottomRight = { x: x + width - depth, y: y + height };
        const frontBottomLeft = { x, y: y + height };
        const backTopLeft = { x: x + depth, y };
        const backTopRight = { x: x + width, y };
        const backBottomRight = { x: x + width, y: y + height - depth };
        const backBottomLeft = { x: x + depth, y: y + height - depth };
        fill([backTopLeft, backTopRight, backBottomRight, backBottomLeft]);
        fill([frontBottomLeft, frontBottomRight, backBottomRight, backBottomLeft]);
        fill([frontTopLeft, backTopLeft, backBottomLeft, frontBottomLeft]);
        fill([frontTopRight, backTopRight, backBottomRight, frontBottomRight]);
        fill([backTopLeft, backTopRight, frontTopRight, frontTopLeft]);
        fill([frontTopLeft, frontTopRight, frontBottomRight, frontBottomLeft]);
        edge(frontTopLeft, frontTopRight);
        edge(frontTopRight, frontBottomRight);
        edge(frontBottomRight, frontBottomLeft);
        edge(frontBottomLeft, frontTopLeft);
        edge(backTopLeft, backTopRight);
        edge(backTopRight, backBottomRight);
        edge(frontTopRight, backTopRight);
        edge(frontTopLeft, backTopLeft);
        edge(frontBottomRight, backBottomRight);
        edge(backBottomLeft, backBottomRight, true);
        edge(backTopLeft, backBottomLeft, true);
        edge(frontBottomLeft, backBottomLeft, true);
        ctx.restore();
    }

    function drawPreviewVector(ctx, object, scale) {
        const points = Array.isArray(object.points) ? object.points : [];
        if (!points.length) return;
        ctx.save();
        applyPreviewStyle(ctx, object, scale);

        if (object.type === 'stroke' || object.type === 'curve') {
            if (points.length === 1) {
                ctx.fillStyle = previewInkColor(object.color, '#111827');
                ctx.beginPath();
                ctx.arc(points[0].x, points[0].y, Math.max(1, (Number(object.width) || 2) / 2), 0, Math.PI * 2);
                ctx.fill();
            } else {
                tracePreviewSmoothPath(ctx, points);
                ctx.stroke();
            }
        } else if (object.type === 'line') {
            if (points.length > 1) {
                ctx.beginPath();
                ctx.moveTo(points[0].x, points[0].y);
                ctx.lineTo(points[1].x, points[1].y);
                ctx.stroke();
            }
        } else if (object.type === 'polyline') {
            ctx.beginPath();
            ctx.moveTo(points[0].x, points[0].y);
            for (let index = 1; index < points.length; index++) ctx.lineTo(points[index].x, points[index].y);
            if (object.closed) ctx.closePath();
            if (object.closed && object.fill) ctx.fill();
            ctx.stroke();
        } else if (object.type === 'shape' && points.length > 1) {
            if (object.shape === 'circle' || object.shape === 'ellipse' || object.shape === 'arc') {
                const radiusX = Math.abs(points[1].x - points[0].x);
                const radiusY = Math.abs(points[1].y - points[0].y);
                ctx.beginPath();
                if (object.shape === 'circle') {
                    ctx.ellipse(points[0].x, points[0].y, radiusX, radiusX, 0, 0, Math.PI * 2);
                } else if (object.shape === 'ellipse') {
                    const centerX = (points[0].x + points[1].x) / 2;
                    const centerY = (points[0].y + points[1].y) / 2;
                    ctx.ellipse(centerX, centerY, radiusX / 2, radiusY / 2, 0, 0, Math.PI * 2);
                } else {
                    const arcStart = previewArcStart(object);
                    ctx.arc(points[0].x, points[0].y, Math.hypot(radiusX, radiusY), arcStart, arcStart + (Number(object.arcAngle) || 0) * Math.PI / 180);
                }
                if (object.shape !== 'arc' && object.fill) ctx.fill();
                ctx.stroke();
                if (object.shape === 'circle' && object.showCenter) {
                    ctx.setLineDash([]);
                    ctx.fillStyle = previewInkColor(object.color, '#111827');
                    ctx.beginPath();
                    ctx.arc(points[0].x, points[0].y, Math.max(1.6, (Number(object.width) || 2) * 0.75), 0, Math.PI * 2);
                    ctx.fill();
                }
            } else {
                const vertices = previewGeometryVertices(object);
                if (!vertices.length) { ctx.restore(); return; }
                ctx.beginPath();
                ctx.moveTo(vertices[0].x, vertices[0].y);
                for (let index = 1; index < vertices.length; index++) ctx.lineTo(vertices[index].x, vertices[index].y);
                ctx.closePath();
                if (object.fill) ctx.fill();
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    function drawPreviewConnector(ctx, object, scale) {
        const samples = previewConnectorSamples(object, previewCurrentObjects);
        if (samples.length < 2) return;
        ctx.save();
        applyPreviewStyle(ctx, object, scale);
        ctx.beginPath();
        ctx.moveTo(samples[0].x, samples[0].y);
        for (let index = 1; index < samples.length; index++) ctx.lineTo(samples[index].x, samples[index].y);
        ctx.stroke();
        ctx.setLineDash([]);

        const width = Math.max(1, Number(object.width) || 2);
        const capSize = Math.max(8, Math.min(42, width * 3.2));
        const color = previewInkColor(object.color, '#111827');
        const capPoint = (point, angle, cap) => {
            if (!cap || cap === 'none') return;
            ctx.save();
            ctx.setLineDash([]);
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = Math.max(1, width * 0.85);
            if (cap === 'arrow') {
                const cos = Math.cos(angle), sin = Math.sin(angle);
                const baseX = point.x - cos * capSize, baseY = point.y - sin * capSize;
                const half = capSize * 0.44;
                ctx.beginPath();
                ctx.moveTo(point.x, point.y);
                ctx.lineTo(baseX - sin * half, baseY + cos * half);
                ctx.lineTo(baseX + sin * half, baseY - cos * half);
                ctx.closePath();
                ctx.fill();
            } else if (cap === 'circle') {
                ctx.beginPath(); ctx.arc(point.x, point.y, capSize * 0.34, 0, Math.PI * 2); ctx.fill();
            } else if (cap === 'ring') {
                ctx.beginPath(); ctx.arc(point.x, point.y, capSize * 0.34, 0, Math.PI * 2); ctx.stroke();
            } else if (cap === 'square') {
                const side = capSize * 0.66;
                ctx.save(); ctx.translate(point.x, point.y); ctx.rotate(angle); ctx.fillRect(-side / 2, -side / 2, side, side); ctx.restore();
            } else if (cap === 'diamond') {
                const cos = Math.cos(angle), sin = Math.sin(angle);
                ctx.beginPath();
                ctx.moveTo(point.x + cos * capSize * 0.48, point.y + sin * capSize * 0.48);
                ctx.lineTo(point.x - sin * capSize * 0.34, point.y + cos * capSize * 0.34);
                ctx.lineTo(point.x - cos * capSize * 0.48, point.y - sin * capSize * 0.48);
                ctx.lineTo(point.x + sin * capSize * 0.34, point.y - cos * capSize * 0.34);
                ctx.closePath(); ctx.fill();
            }
            ctx.restore();
        };
        const last = samples[samples.length - 1];
        const previous = samples[samples.length - 2];
        capPoint(last, Math.atan2(last.y - previous.y, last.x - previous.x), object.endCap || 'arrow');
        capPoint(samples[0], Math.atan2(samples[0].y - samples[1].y, samples[0].x - samples[1].x), object.startCap || 'none');

        if (object.labelEnabled && String(object.label || '').trim()) {
            let total = 0;
            const lengths = [];
            for (let index = 1; index < samples.length; index++) {
                const length = Math.hypot(samples[index].x - samples[index - 1].x, samples[index].y - samples[index - 1].y);
                lengths.push(length); total += length;
            }
            let target = total / 2, accumulated = 0, point = samples[0], angle = 0;
            for (let index = 0; index < lengths.length; index++) {
                if (target <= accumulated + lengths[index] || index === lengths.length - 1) {
                    const local = lengths[index] ? (target - accumulated) / lengths[index] : 0;
                    point = {
                        x: samples[index].x + (samples[index + 1].x - samples[index].x) * local,
                        y: samples[index].y + (samples[index + 1].y - samples[index].y) * local
                    };
                    angle = Math.atan2(samples[index + 1].y - samples[index].y, samples[index + 1].x - samples[index].x);
                    break;
                }
                accumulated += lengths[index];
            }
            while (angle > Math.PI / 2) angle -= Math.PI;
            while (angle < -Math.PI / 2) angle += Math.PI;
            const size = Math.max(9, Number(object.labelSize) || 14);
            ctx.save();
            ctx.translate(point.x, point.y);
            ctx.rotate(angle);
            ctx.font = `${size}px ${object.font ? `"${object.font}"` : '"e-Ukraine", "Golos Text"'}, sans-serif`;
            const text = String(object.label);
            const textWidth = ctx.measureText(text).width;
            const padX = size * 0.55, padY = size * 0.32;
            const boxWidth = textWidth + padX * 2, boxHeight = size + padY * 2;
            ctx.fillStyle = previewInkColor(object.labelBackground, '#FFFFFF');
            ctx.fillRect(-boxWidth / 2, -boxHeight / 2, boxWidth, boxHeight);
            ctx.strokeStyle = color;
            ctx.globalAlpha = 0.4;
            ctx.strokeRect(-boxWidth / 2, -boxHeight / 2, boxWidth, boxHeight);
            ctx.globalAlpha = 1;
            ctx.fillStyle = previewInkColor(object.labelColor, '#1E293B');
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, 0, 0.5);
            ctx.restore();
        }
        ctx.restore();
    }

    function drawPreviewObjectContent(ctx, object, scale, media) {
        if (object.type === 'connector') return drawPreviewConnector(ctx, object, scale);
        if (object.type === 'graph') return drawPreviewGraph(ctx, object, scale);
        if (object.type === 'image') return drawPreviewImage(ctx, object, scale, media);
        if (object.type === 'video') return drawPreviewVideo(ctx, object, scale, media);
        if (object.type === 'text') return drawPreviewText(ctx, object, media);
        if (object.type === 'emoji') return drawPreviewEmoji(ctx, object, media);
        if (object.type === 'solid') return drawPreviewSolid(ctx, object, scale);
        return drawPreviewVector(ctx, object, scale);
    }

    function drawPreviewObject(ctx, object, scale, media) {
        const rotation = Number(object.rotation) || 0;
        if (!rotation) return drawPreviewObjectContent(ctx, object, scale, media);
        const bounds = previewObjectBounds(object, ctx);
        if (!bounds) return drawPreviewObjectContent(ctx, object, scale, media);
        const centerX = bounds.x + bounds.width / 2;
        const centerY = bounds.y + bounds.height / 2;
        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(rotation);
        ctx.translate(-centerX, -centerY);
        drawPreviewObjectContent(ctx, object, scale, media);
        ctx.restore();
    }

    // ==================== ПРЕВЬЮ: ЗАГРУЗКА ДАННЫХ ====================

    function openMediaDb() {
        if (mediaDbPromise) return mediaDbPromise;
        mediaDbPromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
            } catch (error) {
                reject(error);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB media'));
        });
        return mediaDbPromise;
    }

    function readMediaRecord(mediaId) {
        return openMediaDb().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction(MEDIA_STORE, 'readonly');
            const request = tx.objectStore(MEDIA_STORE).get(mediaId);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        }));
    }

    function loadPreviewImage(src) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = reject;
            image.src = src;
        });
    }

    async function getMediaImage(mediaId) {
        if (mediaImageCache.has(mediaId)) return mediaImageCache.get(mediaId);
        let image = null;
        try {
            const record = await readMediaRecord(mediaId);
            if (record && record.blob) {
                if (typeof createImageBitmap === 'function') {
                    try { image = await createImageBitmap(record.blob); } catch (error) { image = null; }
                }
                if (!image) {
                    const objectUrl = URL.createObjectURL(record.blob);
                    try { image = await loadPreviewImage(objectUrl); } catch (error) { image = null; }
                    URL.revokeObjectURL(objectUrl);
                }
            }
        } catch (error) {
            image = null;
        }
        if (image) {
            if (mediaImageCache.size >= 40) {
                const oldestKey = mediaImageCache.keys().next().value;
                const oldest = mediaImageCache.get(oldestKey);
                mediaImageCache.delete(oldestKey);
                if (oldest && typeof oldest.close === 'function') oldest.close();
            }
            mediaImageCache.set(mediaId, image);
        }
        return image;
    }

    async function loadPreviewMedia(objects) {
        const media = new Map();
        const tasks = [];
        const emojiSeen = new Set();
        let count = 0;
        // Эмодзи в превью нужны и как отдельные объекты, и внутри текста:
        // собираем их до лимита на картинки/видео, чтобы текст не оставался без картинок.
        const enqueueEmoji = emoji => {
            if (!window.WBEmoji || !emoji) return;
            if (emojiSeen.size >= 24 || emojiSeen.has(emoji)) return;
            emojiSeen.add(emoji);
            tasks.push(WBEmoji.load(emoji)
                .then(image => { if (image) media.set(`emoji:${emoji}`, image); })
                .catch(() => {}));
        };
        for (const object of objects) {
            if (object.type === 'emoji') {
                enqueueEmoji(object.emoji || '😀');
                continue;
            }
            if (object.type === 'text' && window.WBEmoji) {
                for (const cluster of WBEmoji.splitGraphemes(String(object.text || ''))) {
                    if (WBEmoji.isEmoji(cluster)) enqueueEmoji(cluster);
                }
                continue;
            }
            if (count >= 12) break;
            if (object.type === 'image') {
                if (object.mediaId) {
                    count++;
                    tasks.push(getMediaImage(object.mediaId).then(image => { if (image) media.set(object.id, image); }).catch(() => {}));
                } else if (typeof object.src === 'string' && object.src.startsWith('data:')) {
                    count++;
                    tasks.push(loadPreviewImage(object.src).then(image => media.set(object.id, image)).catch(() => {}));
                }
            } else if (object.type === 'video' && typeof object.poster === 'string' && object.poster.startsWith('data:')) {
                count++;
                tasks.push(loadPreviewImage(object.poster).then(image => media.set(object.id, image)).catch(() => {}));
            }
        }
        if (!tasks.length) return media;
        await Promise.race([
            Promise.allSettled(tasks),
            new Promise(resolve => setTimeout(resolve, 2500))
        ]);
        return media;
    }

    function drawPreviewGridPattern(ctx, rect, scale, options = {}) {
        if (!previewGrid || previewGrid === 'none') return;
        if (!window.WBSurface || !WBSurface.allowsGrid(previewSurface)) return;
        const size = Number.isFinite(options.cellSize) && options.cellSize > 0 ? options.cellSize : 32;
        const obliqueStep = Number.isFinite(options.obliqueStep) && options.obliqueStep > 0 ? options.obliqueStep : 115;
        const lineWidth = 1 / Math.max(scale, 0.001);
        const left = rect.x;
        const top = rect.y;
        const right = rect.x + rect.width;
        const bottom = rect.y + rect.height;
        const originX = Number.isFinite(options.originX) ? options.originX : rect.x;
        const originY = Number.isFinite(options.originY) ? options.originY : rect.y;
        const palette = options.palette || currentDocumentPalette();
        const colors = {
            line: palette.gridLine,
            oblique: palette.gridOblique
        };

        ctx.save();
        ctx.lineWidth = lineWidth;

        if (previewGrid === 'oblique') {
            const period = 18 + 28.5 + 28.5;
            const firstPeriod = Math.floor((top - originY) / period);
            const lastPeriod = Math.ceil((bottom - originY) / period);
            ctx.strokeStyle = colors.line;
            ctx.beginPath();
            for (let index = firstPeriod; index <= lastPeriod; index++) {
                const y0 = originY + index * period;
                for (const offset of [0, 18, 18 + 28.5]) {
                    const y = Math.round(y0 + offset);
                    ctx.moveTo(left, y);
                    ctx.lineTo(right, y);
                }
            }
            ctx.stroke();

            const shift = (bottom - top) * Math.tan(25 * Math.PI / 180);
            const startIndex = Math.floor((left - shift - originX) / obliqueStep);
            const endIndex = Math.ceil((right + shift - originX) / obliqueStep);
            ctx.strokeStyle = colors.oblique;
            ctx.beginPath();
            for (let index = startIndex; index <= endIndex; index++) {
                const x = originX + index * obliqueStep;
                ctx.moveTo(x, top);
                ctx.lineTo(x - shift, bottom);
            }
            ctx.stroke();
            ctx.restore();
            return;
        }

        if (previewGrid === 'line') {
            if (options.mode === 'infinite') {
                // На нескінченному полотні «Лінійка» — рівні лінії з кроком A5.
                const gap = PAGE_LINE_GAP;
                const firstIndex = Math.ceil((top - originY) / gap);
                const lastIndex = Math.floor((bottom - originY) / gap);
                ctx.strokeStyle = colors.line;
                ctx.beginPath();
                for (let index = firstIndex; index <= lastIndex; index++) {
                    const y = originY + index * gap;
                    ctx.moveTo(left, y);
                    ctx.lineTo(right, y);
                }
                ctx.stroke();
                ctx.restore();
                return;
            }
            const metrics = pageLineGridMetrics(rect.height);
            previewLineGridGap = metrics.gap;
            ctx.strokeStyle = colors.line;
            ctx.beginPath();
            for (let index = 0; index <= metrics.gaps; index++) {
                const y = rect.y + metrics.gap * (2 + index);
                ctx.moveTo(left, y);
                ctx.lineTo(right, y);
            }
            ctx.stroke();
            ctx.restore();
            return;
        }

        const startY = originY + Math.floor((top - originY) / size) * size;
        const startX = originX + Math.floor((left - originX) / size) * size;
        ctx.strokeStyle = colors.line;
        ctx.beginPath();
        for (let y = startY; y <= bottom; y += size) {
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
        }
        if (previewGrid === 'cell') {
            for (let x = startX; x <= right; x += size) {
                ctx.moveTo(x, top);
                ctx.lineTo(x, bottom);
            }
        }
        ctx.stroke();
        ctx.restore();
    }

    /** Заливає прев'ю поверхнею дошки: кольором або текстурою. */
    function paintPreviewSurface(ctx, surface, boardTheme, rect) {
        if (!ctx || !rect) return;
        if (window.WBSurface) {
            WBSurface.paint(ctx, surface, boardTheme, rect);
            return;
        }
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
        ctx.restore();
    }

    // Превью каталога: WebP кодируется асинхронно (toBlob), PNG остаётся фолбэком.
    function canvasDataUrl(canvas) {
        try { return canvas.toDataURL('image/png'); } catch (error) { return null; }
    }

    function canvasPreviewSource(canvas) {
        return new Promise(resolve => {
            if (typeof canvas.toBlob !== 'function') {
                resolve(canvasDataUrl(canvas));
                return;
            }
            try {
                canvas.toBlob(blob => resolve(blob || canvasDataUrl(canvas)), 'image/webp', 0.82);
            } catch (error) {
                resolve(canvasDataUrl(canvas));
            }
        });
    }

    async function buildDocumentPreview(data, board, settings) {
        const boardTheme = boardThemeFor(data, board);
        const surface = boardSurfaceFor(data, board);
        const palette = previewPalette(boardTheme);
        const objects = [];
        if (data && Array.isArray(data.layers)) {
            for (const layer of data.layers) {
                if (!layer || layer.visible === false || !Array.isArray(layer.objects)) continue;
                for (const object of layer.objects) {
                    if (object && typeof object === 'object') objects.push(object);
                }
            }
        }

        const canvas = document.createElement('canvas');
        canvas.width = PREVIEW_WIDTH;
        canvas.height = PREVIEW_HEIGHT;
        const ctx = canvas.getContext('2d');
        const media = await loadPreviewMedia(objects);
        previewGrid = (data && data.grid) || 'cell';
        previewCurrentObjects = objects;
        previewSurface = surface;
        previewBoardTheme = boardTheme;

        const page = pageRectForPreview(settings);
        const padding = 24;
        const scale = Math.min(
            (PREVIEW_WIDTH - padding * 2) / page.width,
            (PREVIEW_HEIGHT - padding * 2) / page.height
        );
        const pageWidth = page.width * scale;
        const pageHeight = page.height * scale;
        const pageX = (PREVIEW_WIDTH - pageWidth) / 2;
        const pageY = (PREVIEW_HEIGHT - pageHeight) / 2;

        ctx.fillStyle = palette.backdrop;
        ctx.fillRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);

        // Стопка листов: карточка сразу читается как документ, а не как холст.
        if (settings.count > 1) {
            for (let layer = Math.min(2, settings.count - 1); layer >= 1; layer--) {
                const dx = layer * 5;
                const dy = layer * 6;
                ctx.fillStyle = palette.stack;
                ctx.fillRect(pageX + dx, pageY + dy, pageWidth, pageHeight);
                ctx.strokeStyle = palette.stackBorder;
                ctx.lineWidth = 1;
                ctx.strokeRect(pageX + dx + .5, pageY + dy + .5, pageWidth - 1, pageHeight - 1);
            }
        }

        const offsetX = pageX - page.x * scale;
        const offsetY = pageY - page.y * scale;

        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);

        ctx.fillStyle = palette.paper;
        ctx.fillRect(page.x, page.y, page.width, page.height);

        // Сетка и содержимое — только в пределах выбранного листа.
        ctx.save();
        ctx.beginPath();
        ctx.rect(page.x, page.y, page.width, page.height);
        ctx.clip();
        // Лист документа несёт ту ж поверхню, що й дошка.
        paintPreviewSurface(ctx, surface, boardTheme, page);
        drawPreviewGridPattern(ctx, page, scale, {
            cellSize: PAGE_GRID_SIZE,
            obliqueStep: PAGE_OBLIQUE_STEP,
            palette,
            originX: page.x,
            originY: page.y,
            mode: 'document'
        });
        for (const object of objects) {
            try {
                drawPreviewObject(ctx, object, scale, media);
            } catch (error) {
                // Битый объект не должен ломать превью всей доски.
            }
        }
        ctx.restore();

        if (settings.margins) {
            const leftMargin = page.x + PAGE_MARGINS_MM.left * PX_PER_MM;
            ctx.strokeStyle = palette.margin;
            ctx.lineWidth = 1.15 / scale;
            ctx.beginPath();
            ctx.moveTo(leftMargin, page.y);
            ctx.lineTo(leftMargin, page.y + page.height);
            ctx.stroke();
        }

        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1 / scale;
        ctx.strokeRect(page.x, page.y, page.width, page.height);
        ctx.restore();

        return canvasPreviewSource(canvas);
    }

    async function buildBoardPreview(data, board) {
        const pageSettings = pageSettingsForPreview(data, board);
        if (pageSettings.mode === 'document') {
            return buildDocumentPreview(data, board, pageSettings);
        }
        const boardTheme = boardThemeFor(data, board);
        const surface = boardSurfaceFor(data, board);
        if (!data || !Array.isArray(data.layers)) return null;
        const objects = [];
        for (const layer of data.layers) {
            if (!layer || layer.visible === false || !Array.isArray(layer.objects)) continue;
            for (const object of layer.objects) {
                if (object && typeof object === 'object') objects.push(object);
            }
        }
        if (!objects.length) return null;

        const canvas = document.createElement('canvas');
        canvas.width = PREVIEW_WIDTH;
        canvas.height = PREVIEW_HEIGHT;
        const ctx = canvas.getContext('2d');
        const media = await loadPreviewMedia(objects);
        // Після await увесь рендер синхронний, тому спільний прапорець безпечний
        previewGrid = data.grid || 'cell';
        previewLineGridGap = PAGE_LINE_GAP;
        previewCurrentObjects = objects;
        previewSurface = surface;
        previewBoardTheme = boardTheme;
        const bounds = previewContentBounds(objects, ctx);
        if (!bounds) return null;
        const objectBounds = objects.map(object => previewObjectBounds(object, ctx));

        const camera = data.camera && typeof data.camera === 'object' ? data.camera : null;
        const zoom = camera ? Math.min(20, Math.max(0.05, Number(camera.zoom) || 1)) : 1;
        const cameraX = camera ? Number(camera.x) || 0 : 0;
        const cameraY = camera ? Number(camera.y) || 0 : 0;
        const hasCamera = !!camera && (cameraX !== 0 || cameraY !== 0 || zoom !== 1);

        const cameraFrame = () => {
            const rawViewport = data.viewport;
            const viewport = rawViewport
                && Number(rawViewport.width) >= 100
                && Number(rawViewport.height) >= 100
                ? { width: Number(rawViewport.width), height: Number(rawViewport.height) }
                : PREVIEW_DEFAULT_VIEWPORT;
            const viewWidth = viewport.width / zoom;
            const viewHeight = viewport.height / zoom;
            const left = -cameraX / zoom;
            const top = -cameraY / zoom;
            const scale = Math.min(PREVIEW_WIDTH / viewWidth, PREVIEW_HEIGHT / viewHeight);
            return {
                scale,
                offsetX: (PREVIEW_WIDTH - viewWidth * scale) / 2 - left * scale,
                offsetY: (PREVIEW_HEIGHT - viewHeight * scale) / 2 - top * scale,
                viewBounds: { x: left, y: top, width: viewWidth, height: viewHeight }
            };
        };

        const centeredFrame = () => {
            const scale = PREVIEW_SCALE;
            const viewWidth = (PREVIEW_WIDTH - PREVIEW_EDGE_PADDING * 2) / scale;
            const viewHeight = (PREVIEW_HEIGHT - PREVIEW_EDGE_PADDING * 2) / scale;
            const left = bounds.x + bounds.width / 2 - viewWidth / 2;
            const top = bounds.y + bounds.height / 2 - viewHeight / 2;
            return {
                scale,
                offsetX: PREVIEW_EDGE_PADDING - left * scale,
                offsetY: PREVIEW_EDGE_PADDING - top * scale,
                viewBounds: { x: left, y: top, width: viewWidth, height: viewHeight }
            };
        };

        let frame = hasCamera ? cameraFrame() : centeredFrame();
        if (hasCamera && !objectBounds.some(item => item && previewIntersects(item, frame.viewBounds))) {
            // Камера смотрит в пустоту — лучше показать содержимое по центру.
            frame = centeredFrame();
        }
        const { scale, offsetX, offsetY, viewBounds } = frame;

        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);
        // Фон прев'ю — справжня поверхня дошки: колір або текстура.
        // Сітка є лише на звичайному фоні.
        const worldRect = {
            x: -offsetX / scale,
            y: -offsetY / scale,
            width: PREVIEW_WIDTH / scale,
            height: PREVIEW_HEIGHT / scale
        };
        paintPreviewSurface(ctx, surface, boardTheme, worldRect);
        drawPreviewGridPattern(ctx, worldRect, scale, {
            palette: previewPalette(boardTheme),
            originX: 0,
            originY: 0,
            mode: 'infinite'
        });
        for (let index = 0; index < objects.length; index++) {
            const object = objects[index];
            const itemBounds = objectBounds[index];
            // Повёрнутые объекты не отсекаем: их габариты считаются без учёта поворота.
            if (itemBounds && !Number(object.rotation) && !previewIntersects(itemBounds, viewBounds)) continue;
            try {
                drawPreviewObject(ctx, object, scale, media);
            } catch (error) {
                // один битый объект не должен ломать всю мини-карту
            }
        }
        ctx.restore();

        return canvasPreviewSource(canvas);
    }

    function cachePreview(boardId, key, source) {
        if (previewCache.size >= PREVIEW_CACHE_LIMIT) {
            const oldestKey = previewCache.keys().next().value;
            previewCache.delete(oldestKey);
        }
        previewCache.set(boardId, { key, source });
    }

    function applyCardPreview(card, source) {
        card.classList.remove('is-loading');
        const image = card.querySelector('.board-preview-image');
        if (source && image) {
            if (typeof source === 'string') {
                image.src = source;
            } else {
                // Blob → объектный URL живёт до загрузки картинки, дальше освобождаем.
                const objectUrl = URL.createObjectURL(source);
                const release = () => URL.revokeObjectURL(objectUrl);
                image.addEventListener('load', release, { once: true });
                image.addEventListener('error', release, { once: true });
                image.src = objectUrl;
            }
            image.classList.add('is-ready');
            card.classList.add('has-preview');
        } else {
            card.classList.add('is-empty');
        }
        card.dataset.previewState = 'done';
    }

    function applyCardFormat(card, settings) {
        if (!card || !settings) return;
        const documentMode = settings.mode === 'document';
        card.classList.toggle('is-document', documentMode);
        const badge = card.querySelector('.board-format-badge');
        if (badge) {
            if (documentMode) badge.textContent = settings.size;
            else badge.innerHTML = INFINITE_ICON;
            badge.classList.toggle('is-document', documentMode);
            badge.title = documentMode
                ? t('Документ {format} · {count} стор.', { format: settings.size, count: settings.count })
                : t('Нескінченне полотно');
        }
    }

    /**
     * Підкладає колір поверхні та сітку дошки під картку.
     * Це запасний варіант для порожніх дощок, де прев'ю ще не намальовано.
     *
     * На кольорі й текстурі сітки немає — інакше вона видавала б клітинку
     * замість справжньої поверхні дошки. Текстуру показуємо картинкою.
     */
    function applyCardSurface(card, surface, boardTheme, gridMode) {
        if (!card || !window.WBSurface) return;
        const preview = card.querySelector('.board-preview');
        if (!preview) return;
        const gridAllowed = WBSurface.allowsGrid(surface);
        preview.style.setProperty('--preview-canvas', WBSurface.baseColor(surface, boardTheme));
        const grid = WBSurface.gridPalette(boardTheme);
        const showGrid = gridAllowed && gridMode && gridMode !== 'none';
        preview.style.setProperty('--preview-grid', showGrid ? grid.line : 'transparent');
        // Текстуру не передати кольором — підкладаємо її картинкою.
        const textureUrl = surface.type === 'texture' ? WBSurface.textureUrl(surface.texture) : '';
        if (textureUrl) {
            preview.style.backgroundImage = `url("${textureUrl}")`;
            preview.style.backgroundSize = 'auto';
            preview.style.backgroundPosition = 'center';
        } else {
            preview.style.backgroundImage = '';
            preview.style.backgroundSize = '';
            preview.style.backgroundPosition = '';
        }
    }

    async function renderCardPreview(card) {
        if (!card || !card.isConnected) return;
        const boardId = card.dataset.boardId;
        const found = projectManager.findBoardAndFolder(boardId);
        if (!found) return;

        const board = found.board;
        let record = null;
        if (window.WBStorage && window.WBStorage.available) {
            try { record = await window.WBStorage.readBoard(boardId); } catch (error) { record = null; }
        }
        const data = record && record.found ? record.data : (board.data || null);
        applyCardFormat(card, pageSettingsForPreview(data, board));
        const boardTheme = boardThemeFor(data, board);
        const surface = boardSurfaceFor(data, board);
        const gridMode = data && data.grid ? data.grid : 'cell';
        applyCardSurface(card, surface, boardTheme, gridMode);
        // Поверхня й тема полотна — частина вигляду дошки, тому входять у ключ кеша.
        const metadataKey = [
            currentPreviewTheme(),
            boardTheme,
            window.WBSurface ? WBSurface.surfaceKey(surface, boardTheme) : 'plain',
            board.format || '',
            board.pageSize || '',
            board.pageCount || '',
            board.pageMargins === false ? 0 : 1
        ].join(':');
        const key = record && record.found
            ? `${Number(record.rev) || 0}:${Number(record.updatedAt) || 0}:${metadataKey}`
            : `legacy:${Number(board.rev) || 0}:${Number(board.updatedAt) || 0}:${metadataKey}`;

        const cached = previewCache.get(boardId);
        if (cached && cached.key === key) {
            if (card.isConnected) applyCardPreview(card, cached.source);
            return;
        }

        let source = null;
        try { source = await buildBoardPreview(data, board); } catch (error) { source = null; }
        cachePreview(boardId, key, source);
        if (card.isConnected) applyCardPreview(card, source);
    }

    function pumpPreviewQueue() {
        while (previewRunning < PREVIEW_CONCURRENCY && previewQueue.length) {
            const card = previewQueue.shift();
            if (!card || !card.isConnected) continue;
            previewRunning++;
            renderCardPreview(card)
                .catch(error => console.warn('Не удалось построить превью доски', error))
                .finally(() => {
                    previewRunning--;
                    pumpPreviewQueue();
                });
        }
    }

    function queueCardPreview(card) {
        if (!card || card.dataset.previewState) return;
        card.dataset.previewState = 'queued';
        card.classList.add('is-loading');
        previewQueue.push(card);
        pumpPreviewQueue();
    }

    function observeCardPreview(card) {
        if (!('IntersectionObserver' in window)) {
            queueCardPreview(card);
            return;
        }
        if (!previewObserver) {
            previewObserver = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue;
                    previewObserver.unobserve(entry.target);
                    queueCardPreview(entry.target);
                }
            }, {
                root: document.querySelector('.boards-view'),
                rootMargin: '300px 0px',
                threshold: 0.01
            });
        }
        previewObserver.observe(card);
    }

    // ==================== МЕНЕДЖЕР ====================

    const projectManager = {
        projects: null,
        activeFolderId: null, // null — общая страница «Все доски»
        lastFolderId: null,
        selectedItem: null, // { type: 'folder' | 'board', id, folderId?, title }
        selection: new Set(), // отмеченные галочками доски
        selectionAnchorId: null,
        busy: false,
        toastTimer: null,
        contextMenuEl: null,
        searchQuery: '',
        folderSort: 'manual',
        boardSort: 'manual',
        draggedFolderId: null,
        dragFolderTarget: null,
        newBoardFolderId: null,
        newBoardFormat: 'infinite',
        newBoardPageSize: 'A4',

        init() {
            this.projects = this.loadFromStorage();
            const firstFolder = this.projects.projects[0];
            const storedFolder = localStorage.getItem(STORAGE_KEYS.ACTIVE_FOLDER);
            this.lastFolderId = storedFolder && this.getFolder(storedFolder)
                ? storedFolder
                : (firstFolder ? firstFolder.id : null);

            // При запуске всегда открываем общий список, а не последнюю папку.
            this.activeFolderId = null;
            this.selectedItem = null;
            this.loadSortPreferences();
            this.restoreSelectedBoard();
            this.initUI();
            this.render();
            // Если вернулись з дошки («← Назад до дошок») з конкретної папки —
            // відкриваємо саме її. Параметр ?folder= одноразовий сигнал переходу.
            const params = new URLSearchParams(window.location.search);
            const returnFolder = params.get('folder');
            if (returnFolder && this.getFolder(returnFolder)) this.openFolder(returnFolder);
            // Приход со страницы холста по пункту «Новая доска» (?new-board=1):
            // список досок на холсте недоступен, поэтому сразу открываем диалог.
            if (params.get('new-board') === '1') {
                const target = this.getAddBoardFolder();
                if (target) this.openNewBoardDialog(target);
                try {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('new-board');
                    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
                } catch (error) { /* параметр останется — не критично */ }
            }
        },

        loadFromStorage() {
            const stored = localStorage.getItem(STORAGE_KEYS.PROJECTS);
            if (!stored) return this.createEmptyProjects();
            try {
                const normalized = this.normalizeProjects(JSON.parse(stored));
                return normalized || this.createEmptyProjects();
            } catch (error) {
                console.error('Ошибка чтения оглавления проекта', error);
                return this.createEmptyProjects();
            }
        },

        normalizeProjects(raw) {
            let doc = raw;
            if (Array.isArray(doc)) doc = { version: '1.0', created: Date.now(), projects: doc };
            if (!doc || !Array.isArray(doc.projects)) return null;
            doc.projects = doc.projects
                .filter(folder => folder && typeof folder === 'object')
                .map(folder => {
                    if (!folder.id) folder.id = makeId('folder');
                    if (typeof folder.name !== 'string' || !folder.name.trim()) folder.name = t('Папка');
                    if (!Array.isArray(folder.boards)) folder.boards = [];
                    folder.boards = folder.boards
                        .filter(board => board && typeof board === 'object')
                        .map(board => {
                            if (!board.id) board.id = makeId('board');
                            if (typeof board.title !== 'string' || !board.title.trim()) board.title = t('Доска без названия');
                            board.updatedAt = Number(board.updatedAt) || 0;
                            board.rev = Number(board.rev) || board.updatedAt;
                            if (board.lastUsedAt != null) board.lastUsedAt = Number(board.lastUsedAt) || 0;
                            board.format = board.format === 'document' ? 'document' : 'infinite';
                            const storedSize = String(board.pageSize || 'A4').toUpperCase();
                            board.pageSize = PAGE_SIZES[storedSize] ? storedSize : 'A4';
                            board.pageCount = clampPageValue(
                                Math.round(Number(board.pageCount) || 1),
                                PAGE_MIN_COUNT,
                                PAGE_MAX_COUNT
                            );
                            board.pageMargins = board.pageMargins !== false;
                            return board;
                        });
                    return folder;
                });
            if (!doc.projects.length) {
                doc.projects.push({ id: makeId('folder'), name: t('Мои заметки'), boards: [], updatedAt: Date.now() });
            }
            return doc;
        },

        createEmptyProjects() {
            return {
                version: '1.0',
                created: Date.now(),
                projects: [{
                    id: makeId('folder'),
                    name: t('Мои заметки'),
                    boards: [],
                    updatedAt: Date.now()
                }]
            };
        },

        saveToStorage() {
            try {
                localStorage.setItem(STORAGE_KEYS.PROJECTS, JSON.stringify(this.projects));
            } catch (error) {
                console.error('Ошибка сохранения метаданных проекта', error);
                if (error && error.name === 'QuotaExceededError') {
                    this.showToast(t('Не хватает места в localStorage для оглавления проекта. Освободите место в браузере или подключите папку Folders.'));
                }
            }
        },

        getFolder(folderId) {
            if (!this.projects) return null;
            return this.projects.projects.find(folder => folder.id === folderId) || null;
        },

        getAllFolders() {
            return this.projects.projects.map(folder => ({
                id: folder.id,
                name: folder.name,
                boardCount: folder.boards.length,
                updatedAt: folder.updatedAt
            }));
        },

        loadSortPreferences() {
            const read = (key, options) => {
                try {
                    const stored = localStorage.getItem(key);
                    if (stored && options.some(option => option.value === stored)) return stored;
                } catch (error) { /* не критично */ }
                return 'manual';
            };
            this.folderSort = read(STORAGE_KEYS.FOLDER_SORT, FOLDER_SORT_OPTIONS);
            this.boardSort = read(STORAGE_KEYS.BOARD_SORT, BOARD_SORT_OPTIONS);
        },

        persistSortPreference(key, value) {
            try { localStorage.setItem(key, value); } catch (error) { /* не критично */ }
        },

        getSortedFolders() {
            const folders = this.projects.projects.slice();
            const byName = (a, b) => compareTitles(a.name, b.name);
            const byUpdated = (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
            switch (this.folderSort) {
                case 'name-asc': return folders.sort(byName);
                case 'name-desc': return folders.sort((a, b) => byName(b, a));
                case 'boards-desc': return folders.sort((a, b) => (b.boards.length - a.boards.length) || byName(a, b));
                case 'boards-asc': return folders.sort((a, b) => (a.boards.length - b.boards.length) || byName(a, b));
                case 'updated-desc': return folders.sort((a, b) => byUpdated(a, b) || byName(a, b));
                case 'updated-asc': return folders.sort((a, b) => byUpdated(b, a) || byName(a, b));
                default: return folders;
            }
        },

        getSortedBoards(folder) {
            const boards = folder && Array.isArray(folder.boards) ? folder.boards.slice() : [];
            const byName = (a, b) => compareTitles(a.title, b.title);
            const byUpdated = (a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
            const byUsed = (a, b) => boardLastUsed(b) - boardLastUsed(a);
            const formatRank = board => board.format === 'document' ? 0 : 1;
            switch (this.boardSort) {
                case 'name-asc': return boards.sort(byName);
                case 'name-desc': return boards.sort((a, b) => byName(b, a));
                case 'updated-desc': return boards.sort((a, b) => byUpdated(a, b) || byName(a, b));
                case 'updated-asc': return boards.sort((a, b) => byUpdated(b, a) || byName(a, b));
                case 'used-desc': return boards.sort((a, b) => byUsed(a, b) || byName(a, b));
                case 'used-asc': return boards.sort((a, b) => byUsed(b, a) || byName(a, b));
                case 'format-asc': return boards.sort((a, b) => (formatRank(a) - formatRank(b)) || byName(a, b));
                case 'format-desc': return boards.sort((a, b) => (formatRank(b) - formatRank(a)) || byName(a, b));
                default: return boards;
            }
        },

        getFolderBoardEntries(folder) {
            return this.getSortedBoards(folder).map(board => ({ board, folder }));
        },

        setFolderSort(value) {
            if (!FOLDER_SORT_OPTIONS.some(option => option.value === value)) return;
            this.folderSort = value;
            this.persistSortPreference(STORAGE_KEYS.FOLDER_SORT, value);
            this.render();
        },

        setBoardSort(value) {
            if (!BOARD_SORT_OPTIONS.some(option => option.value === value)) return;
            this.boardSort = value;
            this.persistSortPreference(STORAGE_KEYS.BOARD_SORT, value);
            this.renderBoards();
            this.updateSortButtons();
        },

        updateSortButtons() {
            const apply = (button, options, current, baseLabel) => {
                if (!button) return;
                const active = current !== 'manual';
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', String(active));
                const option = options.find(item => item.value === current);
                const label = active && option ? `${t(baseLabel)}: ${t(option.label)}` : t(baseLabel);
                button.title = label;
                button.setAttribute('aria-label', label);
            };
            apply(document.querySelector('#folder-sort-btn'), FOLDER_SORT_OPTIONS, this.folderSort, 'Сортировка папок');
            const boardBtn = document.querySelector('#board-sort-btn');
            if (boardBtn) {
                const folderOpen = Boolean(this.activeFolderId && this.getFolder(this.activeFolderId) && !this.searchQuery.trim());
                boardBtn.hidden = !folderOpen;
                apply(boardBtn, BOARD_SORT_OPTIONS, this.boardSort, 'Сортировка досок');
            }
        },

        openSortMenu(kind, trigger) {
            if (!trigger) return;
            const isFolder = kind === 'folder';
            if (this.contextMenuEl && this.contextMenuEl.dataset.sortKind === kind) {
                this.closeContextMenu();
                return;
            }
            const options = isFolder ? FOLDER_SORT_OPTIONS : BOARD_SORT_OPTIONS;
            const current = isFolder ? this.folderSort : this.boardSort;
            const rect = trigger.getBoundingClientRect();
            const items = options.map(option => ({
                label: t(option.label),
                checked: option.value === current,
                action: () => {
                    if (isFolder) this.setFolderSort(option.value);
                    else this.setBoardSort(option.value);
                }
            }));
            this.openContextMenu(rect.left, rect.bottom + 6, items);
            if (this.contextMenuEl) this.contextMenuEl.dataset.sortKind = kind;
            trigger.setAttribute('aria-expanded', 'true');
        },

        clearFolderDropMarkers() {
            document.querySelectorAll('#folders-list .drop-before, #folders-list .drop-after').forEach(item => {
                item.classList.remove('drop-before', 'drop-after');
            });
        },

        reorderFolderByDrop(draggedId, targetId, after) {
            if (!draggedId || !targetId || draggedId === targetId) return false;
            const list = this.projects.projects;
            const fromIndex = list.findIndex(folder => folder.id === draggedId);
            if (fromIndex === -1) return false;
            const [folder] = list.splice(fromIndex, 1);
            const targetIndex = list.findIndex(item => item.id === targetId);
            if (targetIndex === -1) {
                list.splice(fromIndex, 0, folder);
                return false;
            }
            list.splice(after ? targetIndex + 1 : targetIndex, 0, folder);
            this.folderSort = 'manual';
            this.persistSortPreference(STORAGE_KEYS.FOLDER_SORT, 'manual');
            this.saveToStorage();
            this.renderFolders();
            this.updateSortButtons();
            return true;
        },

        moveFolder(folderId, direction) {
            const list = this.projects.projects;
            const index = list.findIndex(folder => folder.id === folderId);
            const step = direction < 0 ? -1 : 1;
            const target = index + step;
            if (index === -1 || target < 0 || target >= list.length) return false;
            [list[index], list[target]] = [list[target], list[index]];
            this.folderSort = 'manual';
            this.persistSortPreference(STORAGE_KEYS.FOLDER_SORT, 'manual');
            this.saveToStorage();
            this.render();
            return true;
        },

        findBoardById(boardId) {
            const found = this.findBoardAndFolder(boardId);
            return found ? found.board : null;
        },

        findBoardAndFolder(boardId) {
            if (!this.projects || !boardId) return null;
            for (const folder of this.projects.projects) {
                const board = folder.boards.find(item => item.id === boardId);
                if (board) return { board, folder };
            }
            return null;
        },

        /** Папка для импортированной доски: по id, затем по имени, иначе новая. */
        resolveImportFolder(entry, report) {
            const folderId = String((entry && entry.folderId) || '').trim();
            const folderName = String((entry && entry.folderName) || '').trim();

            if (folderId) {
                const byId = this.getFolder(folderId);
                if (byId) return byId;
            }
            if (folderName) {
                const key = folderName.toLowerCase();
                const byName = this.projects.projects.find(folder => (
                    String(folder.name || '').trim().toLowerCase() === key
                ));
                if (byName) return byName;
            }

            const folder = {
                id: folderId || makeId('folder'),
                name: folderName || t('Импортированные доски'),
                boards: [],
                updatedAt: Date.now()
            };
            this.projects.projects.push(folder);
            if (report) report.folders++;
            return folder;
        },

        /** Не допускаем две карточки с одинаковым названием в одной папке. */
        uniqueBoardTitle(folder, title, ignoreId) {
            const base = String(title || '').trim() || t('Доска без названия');
            const used = new Set(folder.boards
                .filter(board => board.id !== ignoreId)
                .map(board => String(board.title || '').trim().toLowerCase()));
            if (!used.has(base.toLowerCase())) return base;
            let counter = 2;
            let candidate = `${base} (${counter})`;
            while (used.has(candidate.toLowerCase())) {
                counter++;
                candidate = `${base} (${counter})`;
            }
            return candidate;
        },

        /**
         * Слияние досок, прочитанных из папки Folders, с локальным оглавлением.
         * Новая доска добавляется в папку с тем же id/именем; если доска уже есть
         * локально, версия с диска принимается только когда она новее — иначе
         * остаётся локальная, и она перезапишет файл при следующей выгрузке.
         * Ничего не удаляет: импорт только добавляет и обновляет.
         */
        async mergeImported(entries) {
            const report = { added: 0, updated: 0, skipped: 0, folders: 0 };
            if (!Array.isArray(entries) || !entries.length) return report;

            this.projects = this.loadFromStorage();
            const writes = [];

            for (const entry of entries) {
                const source = (entry && entry.board) || null;
                const boardId = String((source && source.id) || '').trim();
                if (!boardId) {
                    report.skipped++;
                    continue;
                }

                const updatedAt = Math.max(
                    Number(source.updatedAtMs) || 0,
                    Number(source.rev) || 0,
                    Date.parse(source.updatedAt || '') || 0
                );
                const data = entry.data && Array.isArray(entry.data.layers) ? entry.data : null;
                const found = this.findBoardAndFolder(boardId);

                if (!found) {
                    const folder = this.resolveImportFolder(entry, report);
                    const settings = pageSettingsForPreview(data, source);
                    const record = {
                        id: boardId,
                        title: this.uniqueBoardTitle(folder, source.title, ''),
                        updatedAt: updatedAt || Date.now(),
                        rev: updatedAt || Date.now(),
                        lastUsedAt: Number(source.lastUsedAt) || updatedAt || 0,
                        format: settings.mode,
                        pageSize: settings.size,
                        pageCount: settings.count,
                        pageMargins: settings.margins,
                        data: null
                    };
                    folder.boards.push(record);
                    folder.updatedAt = Math.max(Number(folder.updatedAt) || 0, record.updatedAt);
                    report.added++;
                    if (data) writes.push({ board: record, data, updatedAt: record.updatedAt, rev: record.rev });
                    continue;
                }

                const { board, folder } = found;
                const localUpdated = Math.max(Number(board.updatedAt) || 0, Number(board.rev) || 0);

                if (updatedAt > localUpdated) {
                    board.title = String(source.title || '').trim() || board.title;
                    board.updatedAt = updatedAt;
                    board.rev = updatedAt;
                    if (source.lastUsedAt) {
                        board.lastUsedAt = Math.max(Number(board.lastUsedAt) || 0, Number(source.lastUsedAt) || 0);
                    }
                    const settings = pageSettingsForPreview(data, source);
                    board.format = settings.mode;
                    board.pageSize = settings.size;
                    board.pageCount = settings.count;
                    board.pageMargins = settings.margins;
                    folder.updatedAt = Math.max(Number(folder.updatedAt) || 0, updatedAt);
                    report.updated++;
                    if (data) writes.push({ board, data, updatedAt, rev: updatedAt });
                } else if (data && !(await localBoardDataExists(boardId))) {
                    // Оглавление есть, а содержимого в IndexedDB нет — дозаполняем.
                    writes.push({
                        board,
                        data,
                        updatedAt: Number(board.updatedAt) || updatedAt || Date.now(),
                        rev: Number(board.rev) || updatedAt || Date.now()
                    });
                    report.updated++;
                } else {
                    report.skipped++;
                }
            }

            if (!report.added && !report.updated) return report;

            const storageAvailable = Boolean(window.WBStorage && window.WBStorage.available);
            if (!storageAvailable) {
                // Старый режим: содержимое живёт прямо в оглавлении.
                for (const write of writes) write.board.data = write.data;
            }

            this.saveToStorage();

            if (storageAvailable) {
                for (const write of writes) {
                    try {
                        await window.WBStorage.saveBoard(write.board.id, write.data, write.updatedAt, write.rev);
                    } catch (error) {
                        console.error('[ProjectManager] не удалось записать импортированную доску', write.board.id, error);
                    }
                }
                try {
                    await window.WBStorage.flushBoardWrites();
                } catch (error) {
                    // не блокируем импорт из-за очереди записи
                }
            }

            try {
                if (document.querySelector('#boards-list')) this.render();
            } catch (error) {
                console.error('[ProjectManager] не удалось обновить список после импорта', error);
            }

            this.showToast(t('Добавлено из папки: {added}, обновлено: {updated}', report));
            return report;
        },

        restoreSelectedBoard() {
            const boardId = localStorage.getItem(STORAGE_KEYS.SELECTED_BOARD);
            const found = boardId ? this.findBoardAndFolder(boardId) : null;
            if (!found) return;
            this.selectedItem = {
                type: 'board',
                id: found.board.id,
                folderId: found.folder.id,
                title: found.board.title
            };
            this.lastFolderId = found.folder.id;
        },

        rememberFolderTarget(folderId) {
            if (folderId && this.getFolder(folderId)) {
                this.lastFolderId = folderId;
                try { localStorage.setItem(STORAGE_KEYS.ACTIVE_FOLDER, folderId); } catch (error) { /* не критично */ }
            }
        },

        getUniqueFolderName() {
            const baseName = t('Новая папка');
            let name = baseName;
            let counter = 2;
            const existingNames = this.projects.projects.map(folder => folder.name);
            while (existingNames.includes(name)) {
                name = `${baseName} (${counter})`;
                counter++;
            }
            return name;
        },

        getUniqueBoardName(folder) {
            return this.getUniqueBoardTitle(folder, t('Новая доска'));
        },

        getUniqueBoardTitle(folder, baseTitle) {
            const existingTitles = folder.boards.map(board => board.title);
            let title = baseTitle;
            let counter = 2;
            while (existingTitles.includes(title)) {
                title = `${baseTitle} (${counter})`;
                counter++;
            }
            return title;
        },

        createFolder() {
            const now = Date.now();
            const folder = {
                id: makeId('folder'),
                name: this.getUniqueFolderName(),
                boards: [],
                updatedAt: now
            };
            this.projects.projects.unshift(folder);
            this.saveToStorage();
            this.activeFolderId = folder.id;
            this.lastFolderId = folder.id;
            this.rememberFolderTarget(folder.id);
            this.selectedItem = { type: 'folder', id: folder.id, title: folder.name };
            this.clearBoardSelection({ silent: true });
            this.resetSearch();
            this.render();
            this.showToast(t('Папка «{name}» создана', { name: folder.name }));
            return folder;
        },

        deleteFolder(folderId) {
            if (this.projects.projects.length <= 1) {
                this.showToast(t('Нельзя удалить последнюю папку'));
                return null;
            }
            const index = this.projects.projects.findIndex(folder => folder.id === folderId);
            if (index === -1) return null;
            const removed = this.projects.projects.splice(index, 1)[0];
            this.saveToStorage();

            if (window.WBStorage && removed && Array.isArray(removed.boards)) {
                for (const board of removed.boards) {
                    if (!board || !board.id) continue;
                    window.WBStorage.deleteBoardData(board.id).catch(error => {
                        console.warn('Не удалось удалить данные доски из IndexedDB', board.id, error);
                    });
                }
            }

            if (removed && Array.isArray(removed.boards)) {
                for (const board of removed.boards) {
                    if (board && board.id) this.selection.delete(board.id);
                }
            }
            this.selectionAnchorId = null;

            if (this.activeFolderId === folderId) this.activeFolderId = null;
            if (this.lastFolderId === folderId) {
                this.lastFolderId = this.projects.projects[0] ? this.projects.projects[0].id : null;
            }
            if (this.lastFolderId) this.rememberFolderTarget(this.lastFolderId);
            else {
                try { localStorage.removeItem(STORAGE_KEYS.ACTIVE_FOLDER); } catch (error) { /* не критично */ }
            }
            try {
                const selectedBoardId = localStorage.getItem(STORAGE_KEYS.SELECTED_BOARD);
                if (selectedBoardId && Array.isArray(removed.boards)
                    && removed.boards.some(board => board && board.id === selectedBoardId)) {
                    localStorage.removeItem(STORAGE_KEYS.SELECTED_BOARD);
                }
            } catch (error) { /* не критично */ }
            if (this.selectedItem) {
                const removedBoard = this.selectedItem.type === 'board'
                    && Array.isArray(removed.boards)
                    && removed.boards.some(board => board && board.id === this.selectedItem.id);
                if (removedBoard || (this.selectedItem.type === 'folder' && this.selectedItem.id === folderId)) {
                    this.selectedItem = null;
                }
            }
            this.render();
            return removed;
        },

        renameFolder(folderId, newName) {
            const folder = this.getFolder(folderId);
            const value = String(newName || '').trim();
            if (!folder || !value) return null;
            folder.name = value;
            folder.updatedAt = Date.now();
            this.saveToStorage();
            if (this.selectedItem && this.selectedItem.id === folderId) this.selectedItem.title = value;
            this.render();
            return folder;
        },

        createBoard(folderId, options = {}) {
            let targetFolder = folderId ? this.getFolder(folderId) : null;
            if (!targetFolder) targetFolder = this.getFolder(this.lastFolderId);
            if (!targetFolder) targetFolder = this.projects.projects[0];
            if (!targetFolder) return null;

            const now = Date.now();
            const format = options.format === 'document' ? 'document' : 'infinite';
            const requestedSize = String(options.pageSize || 'A4').toUpperCase();
            const pageSize = PAGE_SIZES[requestedSize] ? requestedSize : 'A4';
            const pageCount = clampPageValue(
                Math.round(Number(options.pageCount) || 1),
                PAGE_MIN_COUNT,
                PAGE_MAX_COUNT
            );
            const requestedTitle = String(options.title || '').trim().slice(0, 120);
            const board = {
                id: makeId('board'),
                title: requestedTitle || this.getUniqueBoardName(targetFolder),
                format,
                pageSize,
                pageCount,
                pageMargins: options.pageMargins !== false,
                data: null,
                updatedAt: now,
                rev: now,
                lastUsedAt: now
            };
            targetFolder.boards.unshift(board);
            targetFolder.updatedAt = now;
            this.saveToStorage();
            this.rememberFolderTarget(targetFolder.id);
            this.selectedItem = { type: 'board', id: board.id, folderId: targetFolder.id, title: board.title };
            try { localStorage.setItem(STORAGE_KEYS.SELECTED_BOARD, board.id); } catch (error) { /* не критично */ }
            if (options.render !== false) this.render();
            return board;
        },

        createBoardAndOpen(folderId, options = {}) {
            const board = this.createBoard(folderId, { ...options, render: false });
            if (!board) return;
            this.openBoard(board.id);
        },

        updateNewBoardDialogUI() {
            const documentMode = this.newBoardFormat === 'document';
            document.querySelectorAll('[data-board-format]').forEach(button => {
                const active = button.dataset.boardFormat === this.newBoardFormat;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            document.querySelectorAll('[data-board-page-size]').forEach(button => {
                const active = button.dataset.boardPageSize === this.newBoardPageSize;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            const sizes = document.querySelector('#new-board-sizes');
            if (sizes) sizes.hidden = !documentMode;
            const note = document.querySelector('#new-board-folder-note');
            if (note) {
                const folder = this.getFolder(this.newBoardFolderId);
                note.textContent = folder
                    ? t('Нову дошку буде створено в папці «{folder}»', { folder: folder.name })
                    : t('Нову дошку буде створено в поточній папці');
            }
        },

        openNewBoardDialog(folder, preset) {
            const dialog = document.querySelector('#new-board-dialog');
            const target = folder && this.getFolder(folder.id) ? folder : this.getAddBoardFolder();
            if (!dialog || !target) return;

            this.newBoardFolderId = target.id;
            this.newBoardFormat = preset && preset.format === 'document' ? 'document' : 'infinite';
            this.newBoardPageSize = preset && preset.pageSize ? preset.pageSize : 'A4';

            const input = document.querySelector('#new-board-title');
            if (input) {
                input.value = preset && preset.title
                    ? this.getUniqueBoardTitle(target, t(preset.title))
                    : this.getUniqueBoardName(target);
            }
            this.updateNewBoardDialogUI();

            if (typeof dialog.showModal === 'function') {
                if (!dialog.open) dialog.showModal();
            } else {
                dialog.setAttribute('open', '');
            }
            if (input) {
                setTimeout(() => {
                    if (!input.isConnected) return;
                    input.focus();
                    input.select();
                }, 30);
            }
        },

        closeNewBoardDialog() {
            const dialog = document.querySelector('#new-board-dialog');
            if (!dialog) return;
            if (typeof dialog.close === 'function' && dialog.open) dialog.close();
            else dialog.removeAttribute('open');
        },

        createBoardFromDialog() {
            const input = document.querySelector('#new-board-title');
            const folder = this.getFolder(this.newBoardFolderId) || this.getAddBoardFolder();
            if (!folder) return;
            const options = {
                title: input ? input.value.trim() : '',
                format: this.newBoardFormat,
                pageSize: this.newBoardPageSize
            };
            this.closeNewBoardDialog();
            this.createBoardAndOpen(folder.id, options);
        },

        deleteBoard(folderId, boardId) {
            const folder = this.getFolder(folderId);
            if (!folder) return null;
            const index = folder.boards.findIndex(board => board.id === boardId);
            if (index === -1) return null;
            const removed = folder.boards.splice(index, 1)[0];
            this.saveToStorage();

            if (window.WBStorage && boardId) {
                window.WBStorage.deleteBoardData(boardId).catch(error => {
                    console.warn('Не удалось удалить данные доски из IndexedDB', boardId, error);
                });
            }
            this.selection.delete(boardId);
            if (this.selectionAnchorId === boardId) this.selectionAnchorId = null;
            if (this.selectedItem && this.selectedItem.type === 'board' && this.selectedItem.id === boardId) {
                this.selectedItem = null;
            }
            try {
                if (localStorage.getItem(STORAGE_KEYS.SELECTED_BOARD) === boardId) {
                    localStorage.removeItem(STORAGE_KEYS.SELECTED_BOARD);
                }
            } catch (error) { /* не критично */ }
            this.render();
            return removed;
        },

        async duplicateBoard(folderId, boardId) {
            const folder = this.getFolder(folderId);
            if (!folder) return null;
            const original = folder.boards.find(board => board.id === boardId);
            if (!original) return null;

            const now = Date.now();
            const copy = this.createBoardCopy(original, folder, now);
            folder.boards.push(copy);
            folder.updatedAt = now;
            this.saveToStorage();
            await this.persistBoardCopy(original, copy, now);
            this.render();
            return copy;
        },

        moveSelected(direction) {
            if (!this.selectedItem) return false;
            const step = direction < 0 ? -1 : 1;

            if (this.selectedItem.type === 'board') {
                const folder = this.getFolder(this.selectedItem.folderId);
                if (!folder) return false;
                const index = folder.boards.findIndex(board => board.id === this.selectedItem.id);
                const target = index + step;
                if (index === -1 || target < 0 || target >= folder.boards.length) return false;
                [folder.boards[index], folder.boards[target]] = [folder.boards[target], folder.boards[index]];
                folder.updatedAt = Date.now();
                this.saveToStorage();
                this.render();
                return true;
            }

            if (this.selectedItem.type === 'folder') {
                return this.moveFolder(this.selectedItem.id, direction);
            }

            return false;
        },

        applyBoardRename(folderId, boardId, newTitle) {
            const folder = this.getFolder(folderId);
            if (!folder) return null;
            const board = folder.boards.find(item => item.id === boardId);
            const value = String(newTitle || '').trim();
            if (!board || !value || board.title === value) return board || null;
            board.title = value;
            // updatedAt не трогаем: переименование не должно двигать доску в списке «последних».
            board.rev = Math.max(Number(board.rev) || 0, Date.now());
            this.saveToStorage();
            return board;
        },

        renameBoard(folderId, boardId, newTitle) {
            const board = this.applyBoardRename(folderId, boardId, newTitle);
            if (!board) return null;
            if (this.selectedItem && this.selectedItem.type === 'board' && this.selectedItem.id === board.id) {
                this.selectedItem.title = board.title;
            }
            this.render();
            return board;
        },

        openBoard(boardId) {
            // Запоминаємо, звідки відкрито дошку: activeFolderId === null значить
            // з загальної сторінки «Все доски», інакше з конкретної папки.
            // Кнопка «← Назад до дошок» на холсті повертає саме туди.
            try { localStorage.setItem(STORAGE_KEYS.BACK_FOLDER, this.activeFolderId || ''); } catch (error) { /* не критично */ }
            const found = this.findBoardAndFolder(boardId);
            if (!found) {
                this.showToast(t('Доска не найдена!'));
                return;
            }
            const { board, folder } = found;
            this.selectedItem = { type: 'board', id: board.id, folderId: folder.id, title: board.title };
            board.lastUsedAt = Date.now();
            this.saveToStorage();
            this.rememberFolderTarget(folder.id);
            try { localStorage.setItem(STORAGE_KEYS.SELECTED_BOARD, board.id); } catch (error) { /* не критично */ }
            window.location.href = 'index.html';
        },

        getCurrentFolder() {
            return this.activeFolderId;
        },

        getBoardEntries() {
            const entries = [];
            for (const folder of this.projects.projects) {
                for (const board of folder.boards) entries.push({ board, folder });
            }
            return entries.sort((a, b) => boardLastUsed(b.board) - boardLastUsed(a.board));
        },

        groupEntries(entries) {
            const now = new Date();
            const buckets = new Map();
            for (const entry of entries) {
                const key = groupKeyForTimestamp(boardLastUsed(entry.board), now);
                if (!buckets.has(key)) buckets.set(key, []);
                buckets.get(key).push(entry);
            }
            return GROUP_ORDER
                .filter(key => buckets.has(key))
                .map(key => ({ key, label: t(GROUP_LABELS[key]), entries: buckets.get(key) }));
        },

        searchBoards(query) {
            const normalized = normalizeSearchText(query);
            if (!normalized) return [];
            const activeFolder = this.activeFolderId ? this.getFolder(this.activeFolderId) : null;
            const entries = activeFolder
                ? this.getFolderBoardEntries(activeFolder)
                : this.getBoardEntries();
            return entries
                .filter(({ board }) => normalizeSearchText(board.title).includes(normalized));
        },

        searchFolders(query) {
            const normalized = normalizeSearchText(query);
            if (!normalized) return [];
            return this.projects.projects
                .filter(folder => normalizeSearchText(folder.name).includes(normalized));
        },

        syncSearchInput() {
            const input = document.querySelector('#board-search-input');
            const clear = document.querySelector('#board-search-clear');
            if (input) input.value = this.searchQuery;
            if (clear) clear.hidden = !this.searchQuery.trim();
        },

        resetSearch() {
            if (!this.searchQuery) return;
            this.searchQuery = '';
            this.syncSearchInput();
        },

        renderSearchResults(listEl, titleEl, countEl, query) {
            const folders = this.searchFolders(query);
            const matches = this.searchBoards(query);
            if (titleEl) titleEl.textContent = t('Результаты поиска');
            if (countEl) {
                countEl.textContent = t('Папок: {folders} · Досок: {boards}', {
                    folders: folders.length,
                    boards: matches.length
                });
            }

            if (!folders.length && !matches.length) {
                const hint = document.createElement('p');
                hint.className = 'board-empty-hint';
                hint.textContent = t('По названию «{query}» ничего не найдено.', { query });
                listEl.appendChild(hint);
                return;
            }

            if (folders.length) {
                const section = document.createElement('section');
                section.className = 'search-section';
                const heading = document.createElement('h3');
                heading.className = 'board-section-title';
                heading.textContent = `${t('Папки')} · ${folders.length}`;
                const results = document.createElement('div');
                results.className = 'search-results';

                for (const folder of folders) {
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'search-result search-result--folder';
                    row.setAttribute('aria-label', t('Открыть папку «{name}»', { name: folder.name }));

                    const main = document.createElement('span');
                    main.className = 'search-result-main';
                    const icon = document.createElement('span');
                    icon.className = 'search-result-icon';
                    icon.innerHTML = FOLDER_ICON;
                    const text = document.createElement('span');
                    text.className = 'search-result-text';
                    const title = document.createElement('span');
                    title.className = 'search-result-title';
                    title.textContent = folder.name;
                    const meta = document.createElement('span');
                    meta.className = 'search-result-folder';
                    meta.textContent = t('Досок: {count}', { count: folder.boards.length });
                    text.append(title, meta);
                    main.append(icon, text);

                    const arrow = document.createElement('span');
                    arrow.className = 'search-result-arrow';
                    arrow.innerHTML = CHEVRON_RIGHT_ICON;
                    arrow.setAttribute('aria-hidden', 'true');

                    row.append(main, arrow);
                    row.addEventListener('click', () => this.openFolder(folder.id));
                    results.appendChild(row);
                }
                section.append(heading, results);
                listEl.appendChild(section);
            }

            if (matches.length) {
                const section = document.createElement('section');
                section.className = 'search-section';
                const heading = document.createElement('h3');
                heading.className = 'board-section-title';
                heading.textContent = `${t('Доски')} · ${matches.length}`;
                const results = document.createElement('div');
                results.className = 'search-results';

                for (const { board, folder } of matches) {
                    const row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'search-result';
                    row.setAttribute('aria-label', t('Открыть доску «{title}» из папки «{folder}»', { title: board.title, folder: folder.name }));

                    const text = document.createElement('span');
                    text.className = 'search-result-text';
                    const title = document.createElement('span');
                    title.className = 'search-result-title';
                    title.textContent = board.title;
                    const folderName = document.createElement('span');
                    folderName.className = 'search-result-folder';
                    folderName.textContent = t('Папка «{name}»', { name: folder.name });
                    text.append(title, folderName);

                    const arrow = document.createElement('span');
                    arrow.className = 'search-result-arrow';
                    arrow.innerHTML = CHEVRON_RIGHT_ICON;
                    arrow.setAttribute('aria-hidden', 'true');

                    row.append(text, arrow);
                    row.addEventListener('click', () => this.openBoard(board.id));
                    results.appendChild(row);
                }
                section.append(heading, results);
                listEl.appendChild(section);
            }
        },

        getAddBoardFolder() {
            // На странице холста (index.html) оглавления может не быть — тогда
            // папки для новой доски нет, и действие просто не выполняется.
            if (!this.projects) return null;
            return this.getFolder(this.lastFolderId) || this.projects.projects[0] || null;
        },

        getVisibleBoardEntries() {
            const query = this.searchQuery.trim();
            if (query) return this.searchBoards(query);
            if (this.activeFolderId) {
                const folder = this.getFolder(this.activeFolderId);
                if (!folder) return [];
                return this.getFolderBoardEntries(folder);
            }
            return this.getBoardEntries();
        },

        getVisibleBoardIds() {
            return this.getVisibleBoardEntries().map(entry => entry.board.id);
        },

        getSelectedEntries() {
            const entries = [];
            for (const boardId of this.selection) {
                const found = this.findBoardAndFolder(boardId);
                if (found) entries.push(found);
            }
            return entries;
        },

        pruneBoardSelection() {
            if (!this.selection.size) return;
            for (const boardId of Array.from(this.selection)) {
                if (!this.findBoardAndFolder(boardId)) this.selection.delete(boardId);
            }
            if (this.selectionAnchorId && !this.selection.has(this.selectionAnchorId)) {
                this.selectionAnchorId = null;
            }
        },

        toggleBoardSelection(boardId, checked) {
            if (!this.findBoardAndFolder(boardId)) return;
            const next = checked === undefined ? !this.selection.has(boardId) : !!checked;
            if (next) this.selection.add(boardId);
            else this.selection.delete(boardId);
            this.selectionAnchorId = boardId;
            this.updateSelectionUI();
        },

        selectBoardRange(fromId, toId, additive = false) {
            const ids = this.getVisibleBoardIds();
            const fromIndex = ids.indexOf(fromId);
            const toIndex = ids.indexOf(toId);
            if (fromIndex === -1 || toIndex === -1) {
                this.toggleBoardSelection(toId, true);
                return;
            }
            if (!additive) this.selection.clear();
            const start = Math.min(fromIndex, toIndex);
            const end = Math.max(fromIndex, toIndex);
            for (const id of ids.slice(start, end + 1)) this.selection.add(id);
            this.selectionAnchorId = fromId;
            this.updateSelectionUI();
        },

        selectAllVisible(checked) {
            const ids = this.getVisibleBoardIds();
            if (checked) {
                for (const id of ids) this.selection.add(id);
                this.selectionAnchorId = ids[0] || null;
            } else {
                for (const id of ids) this.selection.delete(id);
                if (this.selectionAnchorId && ids.includes(this.selectionAnchorId)) {
                    this.selectionAnchorId = null;
                }
            }
            this.updateSelectionUI();
        },

        clearBoardSelection(options = {}) {
            if (!this.selection.size && !this.selectionAnchorId) return;
            this.selection.clear();
            this.selectionAnchorId = null;
            if (!options.silent) this.updateSelectionUI();
        },

        handleBoardSelectionClick(boardId, event) {
            if (event.detail > 1 || !this.findBoardAndFolder(boardId)) return;
            if (event.shiftKey && this.selectionAnchorId) {
                this.selectBoardRange(this.selectionAnchorId, boardId, event.ctrlKey || event.metaKey);
                return;
            }
            if (event.ctrlKey || event.metaKey) {
                this.toggleBoardSelection(boardId);
                return;
            }
            this.selection.clear();
            this.selection.add(boardId);
            this.selectionAnchorId = boardId;
            this.updateSelectionUI();
        },

        updateSelectionUI() {
            this.pruneBoardSelection();
            document.querySelectorAll('.board-card').forEach(card => {
                const checked = this.selection.has(card.dataset.boardId);
                card.classList.toggle('is-checked', checked);
                card.setAttribute('aria-selected', checked ? 'true' : 'false');
                const input = card.querySelector('.board-select-input');
                if (input && input.checked !== checked) input.checked = checked;
            });
            this.renderSelectionToolbar();
            this.updateSelectAllState();
        },

        updateSelectAllState() {
            const wrap = document.querySelector('#select-all-wrap');
            const input = document.querySelector('#select-all-boards');
            if (!wrap || !input) return;
            const query = this.searchQuery.trim();
            const ids = query ? [] : this.getVisibleBoardIds();
            if (!ids.length) {
                wrap.hidden = true;
                input.checked = false;
                input.indeterminate = false;
                return;
            }
            wrap.hidden = false;
            const selectedVisible = ids.filter(id => this.selection.has(id)).length;
            input.checked = selectedVisible === ids.length;
            input.indeterminate = selectedVisible > 0 && selectedVisible < ids.length;
        },

        findCardElement(boardId) {
            return Array.from(document.querySelectorAll('.board-card'))
                .find(card => card.dataset.boardId === boardId) || null;
        },

        showToast(message) {
            const toast = document.querySelector('#manager-toast');
            if (!toast) return;
            toast.textContent = message;
            toast.hidden = false;
            clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => {
                toast.hidden = true;
            }, 2800);
        },

        async renameFolderWithPrompt(folderId) {
            const folder = this.getFolder(folderId);
            if (!folder) return;
            const newName = await customPrompt({
                title: t('Переименовать папку'),
                label: t('Название папки'),
                value: folder.name,
                confirmLabel: t('Сохранить')
            });
            if (newName === null || !newName.trim()) return;
            this.renameFolder(folderId, newName);
            this.showToast(t('Папка «{name}» переименована', { name: newName.trim() }));
        },

        async requestDeleteFolder(folderId) {
            const folder = this.getFolder(folderId);
            if (!folder) return;
            if (this.projects.projects.length <= 1) {
                this.showToast(t('Нельзя удалить последнюю папку'));
                return;
            }
            const message = folder.boards.length
                ? t('Удалить папку «{name}» и доски в ней ({count})? Действие нельзя отменить.', {
                    name: folder.name,
                    count: folder.boards.length
                })
                : t('Удалить папку «{name}»?', { name: folder.name });
            const confirmed = await customConfirm({
                title: t('Удалить папку'),
                message,
                confirmLabel: t('Удалить')
            });
            if (!confirmed) return;
            if (this.deleteFolder(folderId)) {
                this.showToast(t('Папка «{name}» удалена', { name: folder.name }));
            }
        },

        createBoardCopy(source, folder, now = Date.now()) {
            return {
                id: makeId('board'),
                title: this.getUniqueBoardTitle(folder, t('{title} (копия)', { title: source.title })),
                format: source.format === 'document' ? 'document' : 'infinite',
                pageSize: source.pageSize || 'A4',
                pageCount: clampPageValue(Number(source.pageCount) || 1, PAGE_MIN_COUNT, PAGE_MAX_COUNT),
                pageMargins: source.pageMargins !== false,
                data: null,
                updatedAt: now,
                rev: now,
                lastUsedAt: now
            };
        },

        async persistBoardCopy(original, copy, now) {
            if (window.WBStorage && window.WBStorage.available) {
                try {
                    const copied = await window.WBStorage.duplicateBoardData(original.id, copy.id, now);
                    if (copied) return;
                } catch (error) {
                    console.error('Не удалось скопировать содержимое доски в IndexedDB', error);
                }
            }
            if (original.data) {
                copy.data = typeof structuredClone === 'function'
                    ? structuredClone(original.data)
                    : JSON.parse(JSON.stringify(original.data));
                this.saveToStorage();
            }
        },

        async duplicateSelectedBoards() {
            if (this.busy) return;
            const entries = this.getSelectedEntries();
            if (!entries.length) return;
            this.busy = true;
            this.renderSelectionToolbar();
            const now = Date.now();
            const copies = [];
            try {
                for (const { board, folder } of entries) {
                    const copy = this.createBoardCopy(board, folder, now);
                    folder.boards.push(copy);
                    folder.updatedAt = now;
                    copies.push({ source: board, copy });
                }
                this.saveToStorage();
                for (const item of copies) await this.persistBoardCopy(item.source, item.copy, now);
            } finally {
                this.busy = false;
                this.selection = new Set(copies.map(item => item.copy.id));
                this.selectionAnchorId = copies[0] ? copies[0].copy.id : null;
                this.render();
                if (copies.length) {
                    this.showToast(t('Дублировано: {count}', { count: copies.length }));
                }
            }
        },

        async deleteSelectedBoards() {
            const entries = this.getSelectedEntries();
            if (!entries.length) return;
            const message = entries.length === 1
                ? t('Удалить доску «{title}»?', { title: entries[0].board.title })
                : t('Удалить выбранные доски ({count})? Действие нельзя отменить.', { count: entries.length });
            const confirmed = await customConfirm({
                title: entries.length === 1 ? t('Удалить доску') : t('Удалить выбранные'),
                message,
                confirmLabel: t('Удалить')
            });
            if (!confirmed) return;
            this.deleteBoards(entries);
        },

        deleteBoards(entries) {
            if (!entries || !entries.length) return;
            const removedIds = new Set();
            const now = Date.now();
            for (const { board, folder } of entries) {
                const index = folder.boards.findIndex(item => item.id === board.id);
                if (index === -1) continue;
                folder.boards.splice(index, 1);
                folder.updatedAt = now;
                removedIds.add(board.id);
            }
            if (!removedIds.size) return;
            this.saveToStorage();

            if (window.WBStorage) {
                for (const boardId of removedIds) {
                    window.WBStorage.deleteBoardData(boardId).catch(error => {
                        console.warn('Не удалось удалить данные доски из IndexedDB', boardId, error);
                    });
                }
            }
            for (const boardId of removedIds) {
                this.selection.delete(boardId);
                if (this.selectedItem && this.selectedItem.type === 'board' && this.selectedItem.id === boardId) {
                    this.selectedItem = null;
                }
                try {
                    if (localStorage.getItem(STORAGE_KEYS.SELECTED_BOARD) === boardId) {
                        localStorage.removeItem(STORAGE_KEYS.SELECTED_BOARD);
                    }
                } catch (error) { /* не критично */ }
            }
            this.selectionAnchorId = null;
            this.render();
            this.showToast(t('Удалено: {count}', { count: removedIds.size }));
        },

        async copySelectedBoardsTo(targetFolderId) {
            if (this.busy) return;
            const target = this.getFolder(targetFolderId);
            const entries = this.getSelectedEntries();
            if (!target || !entries.length) return;
            this.busy = true;
            this.renderSelectionToolbar();
            const now = Date.now();
            const copies = [];
            try {
                for (const { board } of entries) {
                    const copy = this.createBoardCopy(board, target, now);
                    target.boards.push(copy);
                    copies.push({ source: board, copy });
                }
                target.updatedAt = now;
                this.saveToStorage();
                for (const item of copies) await this.persistBoardCopy(item.source, item.copy, now);
            } finally {
                this.busy = false;
                const targetIsVisible = this.activeFolderId === null || this.activeFolderId === target.id;
                if (targetIsVisible) {
                    this.selection = new Set(copies.map(item => item.copy.id));
                    this.selectionAnchorId = copies[0] ? copies[0].copy.id : null;
                } else {
                    this.clearBoardSelection({ silent: true });
                }
                this.render();
                if (copies.length) {
                    this.showToast(t('Скопировано: {count} → «{folder}»', {
                        count: copies.length,
                        folder: target.name
                    }));
                }
            }
        },

        moveSelectedBoardsTo(targetFolderId) {
            const target = this.getFolder(targetFolderId);
            const entries = this.getSelectedEntries();
            if (!target || !entries.length) return;
            const moved = [];
            const now = Date.now();
            for (const { board, folder } of entries) {
                if (folder.id === target.id) continue;
                const index = folder.boards.findIndex(item => item.id === board.id);
                if (index === -1) continue;
                folder.boards.splice(index, 1);
                folder.updatedAt = now;
                moved.push(board);
            }
            if (!moved.length) {
                this.showToast(t('Доски уже находятся в этой папке'));
                return;
            }
            target.boards.unshift(...moved);
            target.updatedAt = now;
            if (this.selectedItem && this.selectedItem.type === 'board'
                && moved.some(board => board.id === this.selectedItem.id)) {
                this.selectedItem.folderId = target.id;
            }
            this.saveToStorage();
            if (this.activeFolderId && this.activeFolderId !== target.id) {
                this.clearBoardSelection({ silent: true });
            }
            this.render();
            this.showToast(t('Перемещено: {count} → «{folder}»', {
                count: moved.length,
                folder: target.name
            }));
        },

        openBoardContextMenu(event, boardId) {
            event.preventDefault();
            event.stopPropagation();
            if (!this.findBoardAndFolder(boardId)) return;
            if (!this.selection.has(boardId)) {
                this.selection.clear();
                this.selection.add(boardId);
                this.selectionAnchorId = boardId;
                this.updateSelectionUI();
            }
            this.openContextMenu(event.clientX, event.clientY, this.buildBoardContextItems());
        },

        openFolderContextMenu(event, folderId) {
            event.preventDefault();
            event.stopPropagation();
            const folder = this.getFolder(folderId);
            if (!folder) return;
            this.openContextMenu(event.clientX, event.clientY, this.buildFolderContextItems(folder));
        },

        buildBoardContextItems() {
            const entries = this.getSelectedEntries();
            const count = entries.length;
            const single = count === 1 ? entries[0] : null;
            const items = [];
            if (single) {
                items.push({
                    label: t('Открыть'),
                    icon: OPEN_ICON,
                    action: () => this.openBoard(single.board.id)
                });
                items.push({
                    label: t('Переименовать'),
                    icon: PENCIL_ICON,
                    action: async () => {
                        const card = this.findCardElement(single.board.id);
                        if (card) this.beginInlineRename(card);
                        else {
                            const newName = await customPrompt({
                                title: t('Переименовать доску'),
                                label: t('Название доски'),
                                value: single.board.title,
                                confirmLabel: t('Сохранить')
                            });
                            if (newName !== null && newName.trim()) {
                                this.renameBoard(single.folder.id, single.board.id, newName);
                            }
                        }
                    }
                });
                items.push({ separator: true });
            }
            const reportCopyError = error => console.error('Ошибка копирования досок', error);
            items.push({
                label: count === 1 ? t('Дублировать') : t('Дублировать ({count})', { count }),
                icon: COPY_ICON,
                action: () => this.duplicateSelectedBoards().catch(reportCopyError)
            });
            const allInFolder = folderId => entries.every(entry => entry.folder.id === folderId);
            items.push({
                label: t('Копировать в папку'),
                icon: COPY_ICON,
                children: this.projects.projects.map(folder => ({
                    label: folder.name,
                    disabled: allInFolder(folder.id),
                    action: () => this.copySelectedBoardsTo(folder.id).catch(reportCopyError)
                }))
            });
            items.push({
                label: t('Переместить в папку'),
                icon: MOVE_ICON,
                children: this.projects.projects.map(folder => ({
                    label: folder.name,
                    disabled: allInFolder(folder.id),
                    action: () => this.moveSelectedBoardsTo(folder.id)
                }))
            });
            items.push({ separator: true });
            items.push({
                label: count === 1 ? t('Удалить доску') : t('Удалить выбранные ({count})', { count }),
                icon: TRASH_ICON,
                danger: true,
                action: () => this.deleteSelectedBoards().catch(error => {
                    console.error('Ошибка удаления досок', error);
                })
            });
            return items;
        },

        buildFolderContextItems(folder) {
            const folderIndex = this.projects.projects.findIndex(item => item.id === folder.id);
            const lastIndex = this.projects.projects.length - 1;
            return [
                {
                    label: t('Открыть папку'),
                    icon: OPEN_ICON,
                    action: () => this.openFolder(folder.id)
                },
                {
                    label: t('Переименовать'),
                    icon: PENCIL_ICON,
                    action: () => this.renameFolderWithPrompt(folder.id)
                },
                {
                    label: t('Новая доска'),
                    icon: FOLDER_ICON,
                    action: () => this.openNewBoardDialog(folder)
                },
                { separator: true },
                {
                    label: t('Переместить выше'),
                    icon: ARROW_UP_ICON,
                    disabled: folderIndex <= 0,
                    action: () => this.moveFolder(folder.id, -1)
                },
                {
                    label: t('Переместить ниже'),
                    icon: ARROW_DOWN_ICON,
                    disabled: folderIndex === -1 || folderIndex >= lastIndex,
                    action: () => this.moveFolder(folder.id, 1)
                },
                { separator: true },
                {
                    label: t('Удалить папку'),
                    icon: TRASH_ICON,
                    danger: true,
                    disabled: this.projects.projects.length <= 1,
                    action: () => this.requestDeleteFolder(folder.id)
                }
            ];
        },

        openContextMenu(x, y, items) {
            this.closeContextMenu();
            const host = document.querySelector('#context-menu-container');
            if (!host || !items || !items.length) return;

            const menu = document.createElement('div');
            menu.className = 'context-menu';
            menu.setAttribute('role', 'menu');
            menu.tabIndex = -1;

            const renderItems = (list, container) => {
                for (const item of list) {
                    if (item.separator) {
                        const separator = document.createElement('div');
                        separator.className = 'context-sep';
                        container.appendChild(separator);
                        continue;
                    }

                    const wrap = document.createElement('div');
                    wrap.className = 'context-item-wrap';
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = `context-item${item.danger ? ' is-danger' : ''}${item.checked ? ' is-checked' : ''}`;
                    const isCheckable = item.checked !== undefined;
                    button.setAttribute('role', isCheckable ? 'menuitemradio' : 'menuitem');
                    if (isCheckable) button.setAttribute('aria-checked', String(!!item.checked));
                    button.disabled = !!item.disabled;

                    if (item.icon) {
                        const icon = document.createElement('span');
                        icon.className = 'context-icon';
                        icon.innerHTML = item.icon;
                        button.appendChild(icon);
                    }

                    const label = document.createElement('span');
                    label.className = 'context-label';
                    label.textContent = item.label;
                    button.appendChild(label);

                    if (isCheckable) {
                        const check = document.createElement('span');
                        check.className = 'context-check';
                        check.innerHTML = item.checked ? CHECK_ICON : '';
                        button.appendChild(check);
                    }

                    if (item.children) {
                        const chevron = document.createElement('span');
                        chevron.className = 'context-chevron-wrap';
                        chevron.innerHTML = CONTEXT_CHEVRON;
                        button.appendChild(chevron);

                        const submenu = document.createElement('div');
                        submenu.className = 'context-submenu';
                        submenu.setAttribute('role', 'menu');
                        renderItems(item.children, submenu);
                        wrap.append(button, submenu);
                        button.setAttribute('aria-haspopup', 'true');
                        button.addEventListener('click', event => {
                            event.stopPropagation();
                            const willOpen = !wrap.classList.contains('is-open');
                            container.querySelectorAll('.context-item-wrap.is-open').forEach(node => {
                                node.classList.remove('is-open');
                                const nodeButton = node.querySelector('.context-item');
                                if (nodeButton) nodeButton.setAttribute('aria-expanded', 'false');
                            });
                            wrap.classList.toggle('is-open', willOpen);
                            button.setAttribute('aria-expanded', String(willOpen));
                        });
                    } else {
                        wrap.appendChild(button);
                        button.addEventListener('click', event => {
                            event.stopPropagation();
                            if (item.disabled) return;
                            this.closeContextMenu();
                            if (typeof item.action === 'function') item.action();
                        });
                    }
                    container.appendChild(wrap);
                }
            };

            renderItems(items, menu);
            host.replaceChildren(menu);
            menu.style.left = '0px';
            menu.style.top = '0px';
            menu.style.visibility = 'hidden';

            const rect = menu.getBoundingClientRect();
            const margin = 10;
            let left = x;
            let top = y;
            if (left + rect.width > window.innerWidth - margin) {
                left = Math.max(margin, window.innerWidth - rect.width - margin);
            }
            if (top + rect.height > window.innerHeight - margin) {
                top = Math.max(margin, window.innerHeight - rect.height - margin);
            }
            menu.style.left = `${Math.round(left)}px`;
            menu.style.top = `${Math.round(top)}px`;
            menu.style.visibility = '';
            if (x > window.innerWidth / 2) menu.classList.add('opens-left');
            if (y > window.innerHeight / 2) menu.classList.add('opens-up');

            this.contextMenuEl = menu;
            menu.addEventListener('keydown', event => this.handleContextMenuKeydown(event));
            menu.focus({ preventScroll: true });
            const first = menu.querySelector('.context-item:not([disabled])');
            if (first) {
                requestAnimationFrame(() => {
                    if (first.isConnected) first.focus({ preventScroll: true });
                });
            }
        },

        handleContextMenuKeydown(event) {
            const active = document.activeElement;
            if (event.key === 'Escape') {
                event.preventDefault();
                this.closeContextMenu();
                return;
            }
            if (event.key === 'ArrowRight' && active && active.classList.contains('context-item')) {
                const submenu = active.parentElement && active.parentElement.querySelector('.context-submenu');
                if (submenu) {
                    event.preventDefault();
                    const first = submenu.querySelector('.context-item:not([disabled])');
                    if (first) first.focus();
                }
                return;
            }
            if (event.key === 'ArrowLeft' && active) {
                const submenu = active.closest('.context-submenu');
                if (submenu) {
                    event.preventDefault();
                    const button = submenu.parentElement.querySelector('.context-item');
                    if (button) button.focus();
                }
                return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const container = (active && active.closest('.context-submenu')) || this.contextMenuEl;
            if (!container) return;
            const buttons = Array.from(container.querySelectorAll('.context-item:not([disabled])'))
                .filter(button => button.offsetParent !== null);
            if (!buttons.length) return;
            const index = buttons.indexOf(active);
            const next = event.key === 'ArrowDown'
                ? (index + 1) % buttons.length
                : (index - 1 + buttons.length) % buttons.length;
            buttons[next].focus();
        },

        closeContextMenu() {
            if (this.contextMenuEl) {
                this.contextMenuEl.remove();
                this.contextMenuEl = null;
            }
            const host = document.querySelector('#context-menu-container');
            if (host) host.replaceChildren();
            document.querySelectorAll('#folder-sort-btn, #board-sort-btn').forEach(button => {
                button.setAttribute('aria-expanded', 'false');
            });
        },

        initUI() {
            const newFolderBtn = document.querySelector('#new-folder-btn');
            if (newFolderBtn) newFolderBtn.addEventListener('click', () => this.createFolder());

            const folderSortBtn = document.querySelector('#folder-sort-btn');
            if (folderSortBtn) {
                folderSortBtn.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.openSortMenu('folder', folderSortBtn);
                });
            }

            const boardSortBtn = document.querySelector('#board-sort-btn');
            if (boardSortBtn) {
                boardSortBtn.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.openSortMenu('board', boardSortBtn);
                });
            }

            const newBoardDialog = document.querySelector('#new-board-dialog');
            if (newBoardDialog) {
                newBoardDialog.addEventListener('click', event => {
                    if (event.target === newBoardDialog) this.closeNewBoardDialog();
                });
                newBoardDialog.addEventListener('cancel', () => this.closeNewBoardDialog());
            }
            const newBoardClose = document.querySelector('#new-board-close');
            if (newBoardClose) newBoardClose.addEventListener('click', () => this.closeNewBoardDialog());
            const newBoardCancel = document.querySelector('#new-board-cancel');
            if (newBoardCancel) newBoardCancel.addEventListener('click', () => this.closeNewBoardDialog());
            const newBoardCreate = document.querySelector('#new-board-create');
            if (newBoardCreate) newBoardCreate.addEventListener('click', () => this.createBoardFromDialog());
            const newBoardTitle = document.querySelector('#new-board-title');
            if (newBoardTitle) {
                newBoardTitle.addEventListener('keydown', event => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    this.createBoardFromDialog();
                });
            }
            document.querySelectorAll('[data-board-format]').forEach(button => {
                button.addEventListener('click', () => {
                    this.newBoardFormat = button.dataset.boardFormat === 'document' ? 'document' : 'infinite';
                    this.updateNewBoardDialogUI();
                });
            });
            document.querySelectorAll('[data-board-page-size]').forEach(button => {
                button.addEventListener('click', () => {
                    if (!PAGE_SIZES[button.dataset.boardPageSize]) return;
                    this.newBoardPageSize = button.dataset.boardPageSize;
                    this.updateNewBoardDialogUI();
                });
            });

            const allBoardsItem = document.querySelector('#all-boards-item');
            if (allBoardsItem) {
                allBoardsItem.addEventListener('click', () => this.showAllBoards());
                allBoardsItem.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        this.showAllBoards();
                    }
                });
            }

            const searchInput = document.querySelector('#board-search-input');
            const searchClear = document.querySelector('#board-search-clear');
            if (searchInput) {
                searchInput.addEventListener('input', () => {
                    this.searchQuery = searchInput.value;
                    if (searchClear) searchClear.hidden = !this.searchQuery.trim();
                    this.clearBoardSelection();
                    this.renderBoards();
                    this.scrollBoardsTop();
                });
                searchInput.addEventListener('keydown', event => {
                    if (event.key !== 'Escape' || !this.searchQuery) return;
                    event.preventDefault();
                    this.searchQuery = '';
                    searchInput.value = '';
                    if (searchClear) searchClear.hidden = true;
                    this.clearBoardSelection();
                    this.renderBoards();
                    this.scrollBoardsTop();
                });
            }
            if (searchClear) {
                searchClear.addEventListener('click', () => {
                    this.searchQuery = '';
                    if (searchInput) {
                        searchInput.value = '';
                        searchInput.focus();
                    }
                    searchClear.hidden = true;
                    this.clearBoardSelection();
                    this.renderBoards();
                    this.scrollBoardsTop();
                });
            }

            const selectAll = document.querySelector('#select-all-boards');
            if (selectAll) {
                selectAll.addEventListener('change', () => this.selectAllVisible(selectAll.checked));
            }

            const duplicateSelectedBtn = document.querySelector('#duplicate-selected-btn');
            if (duplicateSelectedBtn) {
                duplicateSelectedBtn.addEventListener('click', () => {
                    this.duplicateSelectedBoards().catch(error => {
                        console.error('Ошибка дублирования досок', error);
                    });
                });
            }

            const deleteSelectedBtn = document.querySelector('#delete-selected-btn');
            if (deleteSelectedBtn) {
                deleteSelectedBtn.addEventListener('click', () => {
                    this.deleteSelectedBoards().catch(error => {
                        console.error('Ошибка удаления досок', error);
                    });
                });
            }

            document.addEventListener('click', event => {
                if (this.contextMenuEl && !event.target.closest('.context-menu')) this.closeContextMenu();
            });
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && this.contextMenuEl) this.closeContextMenu();
            });
            window.addEventListener('resize', () => this.closeContextMenu());
            document.addEventListener('scroll', event => {
                if (this.contextMenuEl && !this.contextMenuEl.contains(event.target)) this.closeContextMenu();
            }, true);
        },

        showAllBoards() {
            this.activeFolderId = null;
            this.selectedItem = null;
            this.resetSearch();
            this.clearBoardSelection({ silent: true });
            this.render();
            this.scrollBoardsTop();
        },

        openFolder(folderId) {
            const folder = this.getFolder(folderId);
            if (!folder) return;
            this.activeFolderId = folderId;
            this.rememberFolderTarget(folderId);
            this.selectedItem = { type: 'folder', id: folder.id, title: folder.name };
            this.resetSearch();
            this.clearBoardSelection({ silent: true });
            this.render();
            this.scrollBoardsTop();
        },

        scrollBoardsTop() {
            const view = document.querySelector('.boards-view');
            if (view) view.scrollTop = 0;
        },

        render() {
            this.pruneBoardSelection();
            this.renderFolders();
            this.renderBoards();
            this.renderSelectionToolbar();
            this.updateSelectAllState();
        },

        renderFolders() {
            const listEl = document.querySelector('#folders-list');
            const allItem = document.querySelector('#all-boards-item');
            const allCount = document.querySelector('#all-boards-count');
            if (!listEl) return;

            if (allItem) {
                allItem.classList.toggle('active', this.activeFolderId === null);
                if (this.activeFolderId === null) allItem.setAttribute('aria-current', 'page');
                else allItem.removeAttribute('aria-current');
            }
            if (allCount) {
                const total = this.projects.projects.reduce((sum, folder) => sum + folder.boards.length, 0);
                allCount.textContent = String(total);
            }

            listEl.replaceChildren();
            for (const folder of this.getSortedFolders()) {
                const item = document.createElement('div');
                item.className = `folder-item${folder.id === this.activeFolderId ? ' active' : ''}`;
                item.setAttribute('role', 'listitem');
                item.dataset.folderId = folder.id;
                item.draggable = true;
                item.tabIndex = 0;

                const main = document.createElement('span');
                main.className = 'folder-item-main';
                main.innerHTML = FOLDER_ICON;
                const name = document.createElement('span');
                name.className = 'folder-name';
                name.textContent = folder.name;
                name.title = folder.name;
                main.appendChild(name);

                const tail = document.createElement('span');
                tail.className = 'folder-item-tail';
                const count = document.createElement('span');
                count.className = 'folder-count';
                count.textContent = String(folder.boards.length);

                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'folder-delete';
                remove.innerHTML = CLOSE_ICON;
                remove.disabled = this.projects.projects.length <= 1;
                remove.title = remove.disabled
                    ? t('Нельзя удалить последнюю папку')
                    : t('Удалить папку «{name}»', { name: folder.name });
                remove.setAttribute('aria-label', remove.title);
                remove.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!remove.disabled) this.requestDeleteFolder(folder.id);
                });
                remove.addEventListener('keydown', event => event.stopPropagation());
                remove.addEventListener('dblclick', event => event.stopPropagation());
                remove.addEventListener('contextmenu', event => event.stopPropagation());
                tail.append(count, remove);

                item.append(main, tail);
                item.addEventListener('click', event => {
                    event.stopPropagation();
                    this.openFolder(folder.id);
                });
                item.addEventListener('keydown', event => {
                    if (event.target !== item) return;
                    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                        event.preventDefault();
                        event.stopPropagation();
                        this.moveFolder(folder.id, event.key === 'ArrowUp' ? -1 : 1);
                        return;
                    }
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        this.openFolder(folder.id);
                    }
                });
                item.addEventListener('dblclick', event => {
                    event.stopPropagation();
                    this.renameFolderWithPrompt(folder.id);
                });
                item.addEventListener('contextmenu', event => this.openFolderContextMenu(event, folder.id));
                item.addEventListener('dragstart', event => {
                    if (event.target && event.target.closest && event.target.closest('button')) {
                        event.preventDefault();
                        return;
                    }
                    this.draggedFolderId = folder.id;
                    this.dragFolderTarget = null;
                    try {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', folder.id);
                    } catch (error) { /* не критично */ }
                    item.classList.add('is-dragging');
                    this.closeContextMenu();
                });
                item.addEventListener('dragend', () => {
                    this.draggedFolderId = null;
                    this.dragFolderTarget = null;
                    item.classList.remove('is-dragging');
                    this.clearFolderDropMarkers();
                });
                item.addEventListener('dragover', event => {
                    const draggedId = this.draggedFolderId;
                    if (!draggedId || draggedId === folder.id) return;
                    event.preventDefault();
                    try { event.dataTransfer.dropEffect = 'move'; } catch (error) { /* не критично */ }
                    const rect = item.getBoundingClientRect();
                    const after = event.clientY > rect.top + rect.height / 2;
                    if (this.dragFolderTarget
                        && this.dragFolderTarget.id === folder.id
                        && this.dragFolderTarget.after === after) return;
                    this.clearFolderDropMarkers();
                    item.classList.add(after ? 'drop-after' : 'drop-before');
                    this.dragFolderTarget = { id: folder.id, after };
                });
                item.addEventListener('dragleave', event => {
                    if (item.contains(event.relatedTarget)) return;
                    item.classList.remove('drop-before', 'drop-after');
                    if (this.dragFolderTarget && this.dragFolderTarget.id === folder.id) {
                        this.dragFolderTarget = null;
                    }
                });
                item.addEventListener('drop', event => {
                    event.preventDefault();
                    const draggedId = this.draggedFolderId;
                    if (!draggedId || draggedId === folder.id) return;
                    const after = this.dragFolderTarget && this.dragFolderTarget.id === folder.id
                        ? this.dragFolderTarget.after
                        : event.clientY > item.getBoundingClientRect().top + item.offsetHeight / 2;
                    this.reorderFolderByDrop(draggedId, folder.id, after);
                    this.draggedFolderId = null;
                    this.dragFolderTarget = null;
                    this.clearFolderDropMarkers();
                });
                listEl.appendChild(item);
            }
            this.updateSortButtons();
        },

        renderBoards() {
            const listEl = document.querySelector('#boards-list');
            const titleEl = document.querySelector('#current-folder-title');
            const countEl = document.querySelector('#current-view-count');
            if (!listEl) return;

            listEl.replaceChildren();
            const activeFolder = this.activeFolderId ? this.getFolder(this.activeFolderId) : null;
            if (this.activeFolderId && !activeFolder) this.activeFolderId = null;
            this.updateSortButtons();

            const query = this.searchQuery.trim();
            if (query) {
                this.renderSearchResults(listEl, titleEl, countEl, query);
                this.updateSelectAllState();
                return;
            }

            if (this.activeFolderId && activeFolder) {
                if (titleEl) titleEl.textContent = activeFolder.name;
                if (countEl) countEl.textContent = boardCountLabel(activeFolder.boards.length);

                if (!activeFolder.boards.length) {
                    const hint = document.createElement('p');
                    hint.className = 'board-empty-hint';
                    hint.textContent = t('В этой папке пока нет досок. Нажмите «+», чтобы создать первую.');
                    listEl.appendChild(hint);
                }

                const grid = this.createBoardGrid();
                this.getSortedBoards(activeFolder).forEach(board => grid.appendChild(this.createBoardCard(board, activeFolder)));
                grid.appendChild(this.createAddBoardCard(activeFolder));
                listEl.appendChild(grid);
                this.updateSelectAllState();
                return;
            }

            const entries = this.getBoardEntries();
            if (titleEl) titleEl.textContent = t('Все доски');
            if (countEl) countEl.textContent = boardCountLabel(entries.length);

            if (!entries.length) {
                const addFolder = this.getAddBoardFolder();
                listEl.appendChild(this.createWelcomePanel(addFolder));
                const grid = this.createBoardGrid();
                grid.appendChild(this.createAddBoardCard(addFolder));
                listEl.appendChild(grid);
                this.updateSelectAllState();
                return;
            }

            const groups = this.groupEntries(entries);
            const addFolder = this.getAddBoardFolder();
            let todaySection = null;
            for (const group of groups) {
                const section = document.createElement('section');
                section.className = 'board-section';
                const heading = document.createElement('h3');
                heading.className = 'board-section-title';
                heading.textContent = group.label;
                const grid = this.createBoardGrid();
                group.entries.forEach(entry => grid.appendChild(this.createBoardCard(entry.board, entry.folder)));
                if (group.key === 'today') {
                    grid.appendChild(this.createAddBoardCard(addFolder));
                    todaySection = section;
                }
                section.append(heading, grid);
                listEl.appendChild(section);
            }

            if (!todaySection) {
                // Новая доска всегда попадает в «Сегодня», поэтому плитка создания
                // должна жить в этой группе, даже если сегодня ещё нет досок.
                const section = document.createElement('section');
                section.className = 'board-section';
                const heading = document.createElement('h3');
                heading.className = 'board-section-title';
                heading.textContent = t(GROUP_LABELS.today);
                const grid = this.createBoardGrid();
                grid.appendChild(this.createAddBoardCard(addFolder));
                section.append(heading, grid);
                listEl.prepend(section);
            }
            this.updateSelectAllState();
        },

        createBoardGrid() {
            const grid = document.createElement('div');
            grid.className = 'board-grid';
            grid.setAttribute('role', 'list');
            return grid;
        },

        createWelcomePanel(folder) {
            const panel = document.createElement('section');
            panel.className = 'manager-welcome';
            panel.setAttribute('aria-labelledby', 'manager-welcome-title');
            const copy = document.createElement('div');
            copy.className = 'manager-welcome-copy';
            const heading = document.createElement('h2');
            heading.id = 'manager-welcome-title';
            heading.textContent = t('С чего начать');
            const hint = document.createElement('p');
            hint.textContent = t('Выберите готовый сценарий или создайте пустую доску.');
            copy.append(heading, hint);
            const actions = document.createElement('div');
            actions.className = 'manager-welcome-actions';
            const scenarios = [
                { kind: 'lesson', title: t('Урок'), note: t('Документ A4'), preset: { title: 'Урок', format: 'document', pageSize: 'A4' } },
                { kind: 'lecture', title: t('Лекция'), note: t('Бесконечное полотно'), preset: { title: 'Лекция', format: 'infinite' } },
                { kind: 'sketch', title: t('Скетч'), note: t('Чистый холст'), preset: { title: 'Скетч', format: 'infinite' } }
            ];
            scenarios.forEach((scenario) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'manager-welcome-action';
                button.dataset.scenario = scenario.kind;
                const name = document.createElement('strong');
                name.textContent = scenario.title;
                const note = document.createElement('span');
                note.textContent = scenario.note;
                button.append(name, note);
                button.addEventListener('click', () => {
                    const target = folder && this.getFolder(folder.id) ? folder : this.getAddBoardFolder();
                    if (target) this.openNewBoardDialog(target, scenario.preset);
                });
                actions.appendChild(button);
            });
            panel.append(copy, actions);
            return panel;
        },

        createAddBoardCard(folder) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'board-add-card';
            const folderName = folder ? folder.name : '';
            button.title = folderName ? t('Новая доска в папке «{folder}»', { folder: folderName }) : t('Новая доска');
            button.setAttribute('aria-label', button.title);
            const preview = document.createElement('span');
            preview.className = 'board-add-preview';
            const plus = document.createElement('span');
            plus.className = 'board-add-plus';
            plus.textContent = '+';
            preview.appendChild(plus);
            const meta = document.createElement('span');
            meta.className = 'board-add-meta';
            meta.textContent = t('Новая доска');
            button.append(preview, meta);
            button.addEventListener('click', () => {
                const target = folder && this.getFolder(folder.id) ? folder : this.getAddBoardFolder();
                if (target) this.openNewBoardDialog(target);
            });
            return button;
        },

        createBoardCard(board, folder) {
            const pageSettings = pageSettingsForPreview(null, board);
            const documentMode = pageSettings.mode === 'document';
            const checked = this.selection.has(board.id);
            const card = document.createElement('article');
            card.className = `board-card${documentMode ? ' is-document' : ''}${checked ? ' is-checked' : ''}`;
            card.dataset.boardId = board.id;
            card.dataset.folderId = folder.id;
            card.tabIndex = 0;
            card.setAttribute('role', 'listitem');
            card.setAttribute('aria-selected', checked ? 'true' : 'false');
            card.setAttribute('aria-label', t('Доска «{title}»', { title: board.title }));

            const preview = document.createElement('div');
            preview.className = 'board-preview';
            const image = document.createElement('img');
            image.className = 'board-preview-image';
            image.alt = '';
            image.draggable = false;
            image.decoding = 'async';
            const badge = document.createElement('span');
            badge.className = `board-format-badge${documentMode ? ' is-document' : ''}`;
            if (documentMode) badge.textContent = pageSettings.size;
            else badge.innerHTML = INFINITE_ICON;
            badge.title = documentMode
                ? t('Документ {format} · {count} стор.', { format: pageSettings.size, count: pageSettings.count })
                : t('Нескінченне полотно');

            const select = document.createElement('label');
            select.className = 'board-select';
            select.title = t('Выбрать доску');
            const selectInput = document.createElement('input');
            selectInput.type = 'checkbox';
            selectInput.className = 'board-select-input';
            selectInput.checked = checked;
            selectInput.setAttribute('aria-label', t('Выбрать доску «{title}»', { title: board.title }));
            const selectBox = document.createElement('span');
            selectBox.className = 'board-select-box';
            selectBox.setAttribute('aria-hidden', 'true');
            select.append(selectInput, selectBox);
            select.addEventListener('click', event => event.stopPropagation());
            select.addEventListener('dblclick', event => event.stopPropagation());
            selectInput.addEventListener('change', event => {
                event.stopPropagation();
                this.toggleBoardSelection(board.id, selectInput.checked);
            });
            preview.append(image, badge, select);

            const meta = document.createElement('div');
            meta.className = 'board-meta';
            const title = document.createElement('div');
            title.className = 'board-title';
            title.textContent = board.title;
            title.title = board.title;
            const rename = document.createElement('button');
            rename.type = 'button';
            rename.className = 'board-rename';
            rename.title = t('Переименовать доску');
            rename.setAttribute('aria-label', t('Переименовать доску «{title}»', { title: board.title }));
            rename.innerHTML = PENCIL_ICON;
            rename.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                this.beginInlineRename(card);
            });
            meta.append(title, rename);

            card.append(preview, meta);

            card.addEventListener('click', event => {
                if (event.target.closest('.board-rename, .board-title-input, .board-select')) return;
                this.selectedItem = { type: 'board', id: board.id, folderId: folder.id, title: board.title };
                try { localStorage.setItem(STORAGE_KEYS.SELECTED_BOARD, board.id); } catch (error) { /* не критично */ }
                this.rememberFolderTarget(folder.id);
                this.handleBoardSelectionClick(board.id, event);
            });
            card.addEventListener('dblclick', event => {
                if (event.target.closest('.board-rename, .board-title-input, .board-select')) return;
                this.openBoard(board.id);
            });
            card.addEventListener('keydown', event => {
                if (event.target !== card) return;
                if (event.key === 'Enter') {
                    event.preventDefault();
                    this.openBoard(board.id);
                } else if (event.key === ' ') {
                    event.preventDefault();
                    this.toggleBoardSelection(board.id);
                }
            });
            card.addEventListener('contextmenu', event => this.openBoardContextMenu(event, board.id));

            observeCardPreview(card);
            return card;
        },

        selectBoard(board, folder, card) {
            this.selectedItem = { type: 'board', id: board.id, folderId: folder.id, title: board.title };
            try { localStorage.setItem(STORAGE_KEYS.SELECTED_BOARD, board.id); } catch (error) { /* не критично */ }
            this.rememberFolderTarget(folder.id);
            this.selection.clear();
            this.selection.add(board.id);
            this.selectionAnchorId = board.id;
            this.updateSelectionUI();
            if (card) card.focus({ preventScroll: true });
        },

        beginInlineRename(card) {
            if (!card) return;
            const existing = card.querySelector('.board-title-input');
            if (existing) {
                existing.focus();
                existing.select();
                return;
            }
            const found = this.findBoardAndFolder(card.dataset.boardId);
            if (!found) return;
            const { board, folder } = found;
            const titleEl = card.querySelector('.board-title');
            if (!titleEl) return;

            const input = document.createElement('input');
            input.className = 'board-title-input';
            input.type = 'text';
            input.maxLength = 120;
            input.value = board.title;
            input.setAttribute('aria-label', t('Название доски'));
            titleEl.replaceWith(input);

            let done = false;
            const finish = (commit) => {
                if (done) return;
                done = true;
                const value = input.value.trim();
                input.removeEventListener('blur', onBlur);
                input.removeEventListener('keydown', onKeyDown);
                const finalTitle = commit && value ? value : board.title;
                const title = document.createElement('div');
                title.className = 'board-title';
                title.textContent = finalTitle;
                title.title = finalTitle;
                if (input.parentNode) input.replaceWith(title);

                if (commit && value && value !== board.title) {
                    const updated = this.applyBoardRename(folder.id, board.id, value);
                    if (updated) {
                        title.textContent = updated.title;
                        title.title = updated.title;
                        if (this.selectedItem && this.selectedItem.type === 'board' && this.selectedItem.id === board.id) {
                            this.selectedItem.title = updated.title;
                        }
                    }
                }
            };
            const onBlur = () => finish(true);
            const onKeyDown = event => {
                event.stopPropagation();
                if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
                    event.preventDefault();
                    finish(true);
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    finish(false);
                }
            };
            input.addEventListener('blur', onBlur);
            input.addEventListener('keydown', onKeyDown);
            input.addEventListener('click', event => event.stopPropagation());
            input.addEventListener('dblclick', event => event.stopPropagation());
            requestAnimationFrame(() => {
                input.focus();
                input.select();
            });
        },

        renderSelectionToolbar() {
            const toolbar = document.querySelector('#selection-toolbar');
            const countEl = document.querySelector('#selection-toolbar-count');
            const duplicateBtn = document.querySelector('#duplicate-selected-btn');
            const deleteBtn = document.querySelector('#delete-selected-btn');
            if (!toolbar) return;

            const count = this.getSelectedEntries().length;
            toolbar.hidden = !count;
            if (!count) {
                if (countEl) countEl.textContent = '0';
                return;
            }

            const countLabel = t('Выбрано досок: {count}', { count });
            if (countEl) {
                countEl.textContent = String(count);
                countEl.title = countLabel;
            }
            toolbar.setAttribute('aria-label', countLabel);

            const duplicateLabel = count === 1
                ? t('Дублировать')
                : t('Дублировать ({count})', { count });
            const deleteLabel = count === 1
                ? t('Удалить доску')
                : t('Удалить выбранные ({count})', { count });

            if (duplicateBtn) {
                duplicateBtn.title = duplicateLabel;
                duplicateBtn.setAttribute('aria-label', duplicateLabel);
                duplicateBtn.disabled = this.busy;
            }
            if (deleteBtn) {
                deleteBtn.title = deleteLabel;
                deleteBtn.setAttribute('aria-label', deleteLabel);
                deleteBtn.disabled = this.busy;
            }
        }
    };

    projectManager.makeId = makeId;

    async function startProjectManager() {
        if (document.fonts) {
            try {
                await Promise.all([
                    document.fonts.load('32px Propysy'),
                    document.fonts.load('32px "Marck Script"')
                ]);
                await document.fonts.ready;
            } catch (error) { /* превью нарисуются с fallback-шрифтом */ }
        }
        if (window.WBStorage && window.WBStorage.ready) {
            try { await window.WBStorage.ready; } catch (error) { console.error(error); }
        }
        // Превью досок рисуют текстуру теми же файлами, что и холст. Без
        // предзагрузки первый кадр залился бы средним цветом текстуры.
        if (document.querySelector('.manager-shell') && window.WBSurface
            && typeof WBSurface.loadTexture === 'function') {
            await Promise.all(WBSurface.TEXTURES.map(item =>
                WBSurface.loadTexture(item.id).catch(() => null)));
        }
        projectManager.init();
        // manager.js подключается и на странице холста (index.html): там
        // заголовок вкладки принадлежит доске, а не рабочему столу.
        // init() при этом нужен и холсту — через ProjectManager он
        // переименовывает доску и обновляет оглавление.
        if (document.querySelector('.manager-shell')) {
            document.title = t('Рабочий стол — Управление досками');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startProjectManager);
    } else {
        startProjectManager();
    }

    window.ProjectManager = projectManager;
    window.WBDialog = { confirm: customConfirm, prompt: customPrompt };

    // Действия нативного меню. «О программе» открывает общий диалог (about.js)
    // через chrome.js; здесь остаётся только «Новая доска» для менеджера.
    window.addEventListener('mirvella-menu', (event) => {
        const msg = event.detail || {};
        if (msg.action === 'new-board') {
            const target = projectManager.getAddBoardFolder();
            if (target) projectManager.openNewBoardDialog(target);
        }
    });

    // Превью документа рисуется на canvas, поэтому при смене темы его нужно
    // перестроить: цвет бумаги и сетки должен совпадать с текущим холстом.
    window.addEventListener('wb:themechange', () => {
        if (!document.querySelector('.manager-shell')) return;
        previewCache.clear();
        if (projectManager.projects) projectManager.renderBoards();
    });

    // Локализация: перерисовываем динамические подписи при смене языка
    window.addEventListener('wb:languagechange', () => {
        if (!document.querySelector('.manager-shell')) return;
        document.title = t('Рабочий стол — Управление досками');
        if (projectManager.projects) projectManager.render();
    });
})();
