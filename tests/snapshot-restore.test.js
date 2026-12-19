/*
 * Снимки досок (Этап 5): применение снимка к редактору — applyBackupSnapshot().
 * Извлекает реальную функцию из app.js вместе с normalizeBoardLayers() и
 * выполняет в vm с заглушками окружения (redraw, scheduleBoardSave и т.д.).
 *
 * Проверяем: снимок со схемой слоёв 1 и слоями [1, 3] восстанавливается до
 * актуальной схемы [1, 2, 3] с сохранением z-порядка и содержимого; камера,
 * grid, поверхность, тема полотна и режим помічників кисті переносятся;
 * пустой снимок отказывает без ошибок.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  \u2713 ' + name);
    } catch (error) {
        failed++;
        console.log('  \u2717 ' + name + '\n      ' + error.message);
    }
}
function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

function section(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    if (start < 0) throw new Error('Не найден начальный маркер: ' + startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('Не найден конечный маркер: ' + endMarker);
    return source.slice(start, end);
}

// Окружение с заглушками — всё, что applyBackupSnapshot() трогает вне слоёв.
const state = {
    layers: [], nextLayer: 1, camera: {}, grid: 'none',
    activeLayerId: null, selected: null, selectedIds: new Set(),
    page: {}, surface: { type: 'plain' }, boardTheme: 'light', penAssist: 'shapes',
    secondaryColor: '#ffffff'
};
const sandbox = {
    t: (value) => value,
    makeId: (() => { let n = 0; return () => 'id-' + (n++); })(),
    normalizePageSettings: (p) => p || {},
    // Контракт applyStoredSurface: снимок без поверхности/темы мигрирует на
    // обычный белый фон со светлой темой полотна.
    normalizeSurface: (value) => (value && typeof value === 'object' ? value : { type: 'plain' }),
    applyStoredSurface: (data) => {
        state.surface = data && data.surface && typeof data.surface === 'object'
            ? data.surface : { type: 'plain' };
        state.boardTheme = data && (data.boardTheme === 'light' || data.boardTheme === 'dark')
            ? data.boardTheme : 'light';
    },
    // Контракт applyStoredPenAssist: помічник — налаштування конкретної дошки;
    // знімок без валідного режиму вмикає «none».
    applyStoredPenAssist: (data) => {
        state.penAssist = data && ['none', 'straighten', 'shapes'].includes(data.penAssist)
            ? data.penAssist : 'none';
    },
    // Контракт applyStoredSecondaryColor: другий колір — налаштування
    // конкретної дошки; знімок без валідного поля лишає поточний
    // (нормалізований темою полотна) колір. Повна поведінка — у
    // tests/board-secondary-color.test.js.
    applyStoredSecondaryColor: (data) => {
        const stored = data && typeof data.secondaryColor === 'string'
            ? data.secondaryColor.trim() : '';
        if (!stored) return;
        state.secondaryColor = stored;
    },
    // Контракт applyStoredToolSettings: налаштування інструментів дошки
    // (ширина, шрифт, рукописний режим тощо) без кольорів.
    applyStoredToolSettings: (data) => {
        state.toolSettings = data && data.toolSettings && typeof data.toolSettings === 'object'
            ? JSON.parse(JSON.stringify(data.toolSettings)) : null;
    },
    updateSurfaceUI: () => {},
    markBoardMutated: () => {},
    invalidateAllObjectBounds: () => {},
    cancelDeferredCacheBuild: () => {},
    redraw: () => {},
    updatePanels: () => {},
    updatePageUI: () => {},
    scheduleBoardSave: () => {},
    isStaticCacheValid: false,
    $: () => null,
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    localStorage: { getItem: () => 'board-1' },
    document: {
        createElement: () => ({ width: 0, height: 0, getContext: () => null }),
        addEventListener: () => {}, removeEventListener: () => {}
    }
};
sandbox.state = state;
sandbox.stage = { clientWidth: 1000, clientHeight: 700 };
sandbox.window.LocalBackup = {
    takeSnapshot: async () => ({ seq: 1, ts: Date.now() })
};
const context = vm.createContext(sandbox);
vm.runInContext(
    section(appSource, 'const LAYER_SCHEMA_VERSION = 2;', '/** Отмена последнего действия */'),
    context
);

function legacySnapshot() {
    // Доска до появления двух слоёв по умолчанию: схема 1, слои [1, 3],
    // объект на слое 3.
    return {
        seq: 1700000000000, ts: 1700000000000, reason: 'clear',
        title: 'Старая доска', objectCount: 1, thumbnail: null,
        data: {
            layers: [
                { id: 'a', name: 'Слой 1', autoIndex: 1, visible: true, objects: [{ id: 'o1', type: 'pen' }] },
                { id: 'c', name: 'Слой 3', autoIndex: 3, visible: true, objects: [{ id: 'o3', type: 'pen' }] }
            ],
            layerSchemaVersion: 1, nextLayer: 4,
            camera: { x: 0, y: 0, zoom: 1.5 }, grid: 'dot',
            page: { mode: 'canvas', size: 'fit', count: 1, index: 0, margins: false },
            inkTheme: 'light', inkReversed: true
        }
    };
}

console.log('Применение снимка (applyBackupSnapshot):');

test('восстанавливает слои [1, 3] в актуальную схему [1, 2, 3] с z-порядком', () => {
    context.applyBackupSnapshot(legacySnapshot());
    const indexes = state.layers.map((l) => Number(l.autoIndex));
    assert(JSON.stringify(indexes) === JSON.stringify([1, 2, 3]), 'слои [1, 2, 3]: ' + JSON.stringify(indexes));
    // Слой 2 (новый, пустой) встал между 1 и 3, а не поверх.
    assert(state.layers[1].autoIndex === 2, 'промежуточный номер 2 на месте');
    // Содержимое сохранено: o1 на первом слое, o3 на третьем.
    const layer1 = state.layers.find((l) => Number(l.autoIndex) === 1);
    const layer3 = state.layers.find((l) => Number(l.autoIndex) === 3);
    assert(layer1 && layer1.objects.some((o) => o.id === 'o1'), 'объект o1 на слое 1');
    assert(layer3 && layer3.objects.some((o) => o.id === 'o3'), 'объект o3 на слое 3');
});

test('переносит камеру, grid, поверхность и тему полотна, сбрасывает выбор', () => {
    context.applyBackupSnapshot(legacySnapshot());
    assert(state.camera && state.camera.zoom === 1.5, 'камера перенесена');
    assert(state.grid === 'dot', 'grid перенесен');
    assert(state.surface && state.surface.type === 'plain', 'старая доска -> обычный фон');
    assert(state.boardTheme === 'light', 'старая доска -> светлая тема полотна');
    assert(state.selected === null && state.selectedIds.size === 0, 'сброс выбора');
});

test('сохраняет поверхность и тему полотна из снимка', () => {
    const snapshot = legacySnapshot();
    snapshot.data.surface = { type: 'texture', texture: 'cork' };
    snapshot.data.boardTheme = 'dark';
    context.applyBackupSnapshot(snapshot);
    assert(state.surface.type === 'texture' && state.surface.texture === 'cork',
        'текстура перенесена: ' + JSON.stringify(state.surface));
    assert(state.boardTheme === 'dark', 'тёмная тема полотна перенесена');
});

test('переносить помічник кисті із знімка, а без поля вимикати його', () => {
    const snapshot = legacySnapshot();
    snapshot.data.penAssist = 'shapes';
    context.applyBackupSnapshot(snapshot);
    assert(state.penAssist === 'shapes', 'режим «фігури» перенесено: ' + state.penAssist);
    snapshot.data.penAssist = 'straighten';
    context.applyBackupSnapshot(snapshot);
    assert(state.penAssist === 'straighten', 'режим «лінії» перенесено: ' + state.penAssist);
    // Стара доска без поля penAssist: помічник має вимкнутись, а не
    // «протекти» з попередньої дошки.
    context.applyBackupSnapshot(legacySnapshot());
    assert(state.penAssist === 'none', 'старий знімок -> помічник вимкнено: ' + state.penAssist);
    snapshot.data.penAssist = 'bogus';
    context.applyBackupSnapshot(snapshot);
    assert(state.penAssist === 'none', 'сміттєве значення -> none');
});

test('переносить другий колір із знімка, а без поля лишає поточний', () => {
    const snapshot = legacySnapshot();
    snapshot.data.secondaryColor = '#ff0000';
    context.applyBackupSnapshot(snapshot);
    assert(state.secondaryColor === '#ff0000', 'колір не перенесено: ' + state.secondaryColor);
    // Стара доска без поля: другий колір поточної дошки не «протикає»
    // із знімка, а лишається тим, що вже встановила тема полотна.
    context.applyBackupSnapshot(legacySnapshot());
    assert(state.secondaryColor === '#ff0000',
        'старий знімок втратив поточний колір: ' + state.secondaryColor);
});

test('применение пустого снимка отказывает без ошибок', () => {
    assert(context.applyBackupSnapshot(null) === false, 'null -> false');
    assert(context.applyBackupSnapshot({ data: null }) === false, 'пустые данные -> false');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed) process.exit(1);
