/*
 * Тесты темы полотна доски и поверхности.
 *
 * Модель:
 *   surface  — { type: 'plain' | 'solid' | 'texture', color, texture }
 *   boardTheme — 'light' | 'dark'
 *
 * Тема полотна задаёт полярность штрихов, цвета сетки и фон вокруг листа
 * документа. Сетка доступна только на обычном фоне (белом или чёрном).
 *
 * Тесты идут от чистых предикатов к реальным файлам: предикаты дублируют
 * логику модуля board-surface.js, а "source guards" сверяются с исходниками,
 * чтобы логика не разъехалась с кодом.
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
        console.log('  ✓ ' + name);
    } catch (error) {
        failed++;
        console.log('  ✗ ' + name + '\n      ' + error.message);
    }
}

function assert(condition, message) {
    if (!condition) throw new Error(message || 'Условие не выполнено');
}

const ROOT = path.join(__dirname, '..');
const surfaceSource = fs.readFileSync(path.join(ROOT, 'board-surface.js'), 'utf8');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const managerSource = fs.readFileSync(path.join(ROOT, 'manager.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const managerHtml = fs.readFileSync(path.join(ROOT, 'manager.html'), 'utf8');
const dictSource = fs.readFileSync(path.join(ROOT, 'i18n-dict.js'), 'utf8');
const dictContext = vm.createContext({ window: {} });
dictContext.window = dictContext;
vm.runInContext(dictSource, dictContext);
const I18N_DICT = dictContext.window.WB_I18N_DICT;

// ---------- Загружаем модуль в песочнице ----------
const context = vm.createContext({ window: {}, console });
context.window = context;
vm.runInContext(surfaceSource, context);
const WBSurface = context.WBSurface;

console.log('1) Каталог поверхностей:');
test('модуль отдаёт публичный API WBSurface', () => {
    assert(WBSurface, 'нет WBSurface');
    ['TEXTURES', 'SOLID_COLORS', 'normalize', 'baseColor', 'isDark',
        'gridPalette', 'graphPalette', 'graphPaletteFor', 'relativeLuminance',
        'defaultInk', 'allowsGrid', 'surfaceKey', 'paint']
        .forEach(key => assert(WBSurface[key] !== undefined, 'нет метода ' + key));
});
test('восемь текстур с файлами и базовым цветом', () => {
    assert(WBSurface.TEXTURES.length === 8, 'ожидалось 8 текстур');
    for (const texture of WBSurface.TEXTURES) {
        assert(texture.id, 'у текстуры нет id');
        assert(/\.jpg$/.test(texture.file), 'у текстуры ' + texture.id + ' нет jpg-файла');
        assert(/^#[0-9A-F]{6}$/i.test(texture.color), 'у текстуры ' + texture.id + ' нет базового цвета');
    }
});
test('восемь цветов «Простого цвета»', () => {
    assert(WBSurface.SOLID_COLORS.length === 8, 'ожидалось 8 цветов');
    const ids = WBSurface.SOLID_COLORS.map(item => item.id);
    ['white', 'gray', 'pink', 'yellow', 'green', 'sky', 'blue', 'violet']
        .forEach(id => assert(ids.includes(id), 'нет цвета ' + id));
});
test('файлы текстур лежат в папке surfaces проекта', () => {
    for (const texture of WBSurface.TEXTURES) {
        const file = path.join(ROOT, 'surfaces', texture.file);
        assert(fs.existsSync(file), 'нет файла текстуры ' + texture.file);
    }
});

console.log('\n2) Нормализация поверхности:');
test('битые данные превращаются в обычный фон', () => {
    assert(WBSurface.normalize(null).type === 'plain', 'null -> обычный фон');
    assert(WBSurface.normalize('буль').type === 'plain', 'строка -> обычный фон');
    assert(WBSurface.normalize({ type: 'texture', texture: 'нет-такой' }).type === 'plain',
        'неизвестная текстура -> обычный фон');
    assert(WBSurface.normalize({ type: 'solid', color: '#123456' }).type === 'plain',
        'чужой цвет -> обычный фон');
});
test('известные значения сохраняются', () => {
    assert(WBSurface.normalize({ type: 'solid', color: '#F6DCE4' }).color === '#F6DCE4', 'потерялся цвет');
    assert(WBSurface.normalize({ type: 'texture', texture: 'blackboard' }).texture === 'blackboard',
        'потерялась текстура');
});

console.log('\n3) Правило «сетка только на обычном фоне»:');
test('обычный фон разрешает сетку', () => {
    assert(WBSurface.allowsGrid({ type: 'plain' }), 'обычный фон должен разрешать сетку');
});
test('свой цвет и текстура запрещают сетку', () => {
    assert(!WBSurface.allowsGrid({ type: 'solid', color: '#F6DCE4' }), 'цвет не должен разрешать сетку');
    assert(!WBSurface.allowsGrid({ type: 'texture', texture: 'paper-old' }), 'текстура не должна разрешать сетку');
});

console.log('\n4) Тема полотна и цвета:');
test('светлая тема: белый фон и чёрные штрихи', () => {
    assert(WBSurface.baseColor({ type: 'plain' }, 'light') === '#FFFFFF', 'не белый фон');
    assert(WBSurface.defaultInk('light') === '#000000', 'не чёрный штрих');
});
test('тёмная тема: тёмный фон и белые штрихи', () => {
    assert(WBSurface.baseColor({ type: 'plain' }, 'dark') === '#0B0B0B', 'не тёмный фон');
    assert(WBSurface.defaultInk('dark') === '#ffffff', 'не белый штрих');
});
test('цвета сетки зависят от темы полотна, а не интерфейса', () => {
    const light = WBSurface.gridPalette('light');
    const dark = WBSurface.gridPalette('dark');
    assert(light.line !== dark.line, 'цвета сетки совпали');
    assert(/255, 255, 255/.test(dark.line), 'на тёмном полотне линии должны быть белыми');
    assert(/0, 0, 0/.test(light.line), 'на светлом полотне линии должны быть чёрными');
});
test('фон вокруг листа зависит от темы полотна', () => {
    assert(WBSurface.documentChrome('light').backdrop === '#ECECEA', 'светлая тема — нейтральный серый фон');
    assert(WBSurface.documentChrome('dark').backdrop === '#070707', 'тёмная тема — почти чёрный фон');
});
test('граница листа видна и на подложке, и на листе (≥3:1, WCAG 1.4.11)', () => {
    // Нетекстовый контраст: граница элемента должна отличаться от соседних
    // поверхностей (подложка вокруг листа и сам лист) не менее чем на 3:1.
    const contrast = (a, b) => {
        const la = WBSurface.relativeLuminance(a);
        const lb = WBSurface.relativeLuminance(b);
        const [hi, lo] = la > lb ? [la, lb] : [lb, la];
        return (hi + 0.05) / (lo + 0.05);
    };
    const light = WBSurface.documentChrome('light').border;
    const dark = WBSurface.documentChrome('dark').border;
    assert(contrast(light, '#ECECEA') >= 3,
        'светлая граница сливается с подложкой: ' + contrast(light, '#ECECEA').toFixed(2) + ':1');
    assert(contrast(light, '#FFFFFF') >= 3,
        'светлая граница сливается с листом: ' + contrast(light, '#FFFFFF').toFixed(2) + ':1');
    assert(contrast(dark, '#070707') >= 3,
        'тёмная граница сливается с подложкой: ' + contrast(dark, '#070707').toFixed(2) + ':1');
    assert(contrast(dark, '#0B0B0B') >= 3,
        'тёмная граница сливается с листом: ' + contrast(dark, '#0B0B0B').toFixed(2) + ':1');
});
test('цвета графика подбираются под его собственный фон', () => {
    const light = WBSurface.graphPaletteFor('#FFFFFF');
    const dark = WBSurface.graphPaletteFor('#0B0B0B');
    assert(/0, 0, 0/.test(light.graphGridLine), 'на светлом фоне линии должны быть тёмными');
    assert(/255, 255, 255/.test(dark.graphGridLine), 'на тёмном фоне линии должны быть светлыми');
    assert(light.graphAxis !== dark.graphAxis, 'оси совпали');
    assert(light.graphLegendBackground !== dark.graphLegendBackground, 'легенда совпала');
});
test('своя светлая заливка графика переключает палитру на тёмные линии', () => {
    const palette = WBSurface.graphPaletteFor('#F6DCE4');
    assert(/0, 0, 0/.test(palette.graphGridLine),
        'на светлой заливке линии должны быть тёмными, иначе сетка пропадёт');
});
test('разметка единичного круга видна и на тёмном фоне', () => {
    const dark = WBSurface.graphPaletteFor('#0B0B0B');
    const light = WBSurface.graphPaletteFor('#FFFFFF');
    assert(/255, 255, 255/.test(dark.graphUcGrid), 'на тёмном фоне клетки должны быть светлыми');
    assert(/0, 0, 0/.test(light.graphUcGrid), 'на светлом фоне клетки должны быть тёмными');
});
test('яркость цвета считается и для hex, и для rgb()', () => {
    assert(WBSurface.relativeLuminance('#fff') > 0.9, 'белый #rgb');
    assert(WBSurface.relativeLuminance('#FFFFFF') > 0.9, 'белый #rrggbb');
    assert(WBSurface.relativeLuminance('rgb(255, 255, 255)') > 0.9, 'белый rgb()');
    assert(WBSurface.relativeLuminance('rgba(255, 255, 255, 0.5)') > 0.9, 'белый rgba()');
    assert(WBSurface.relativeLuminance('#000000') < 0.01, 'чёрный hex');
    assert(WBSurface.relativeLuminance('#0B0B0B') < 0.1, 'почти чёрный hex');
});
test('тёмнота поверхности определяется по цвету и по текстуре', () => {
    assert(WBSurface.isDark({ type: 'plain' }, 'dark') === true, 'тёмный обычный фон');
    assert(WBSurface.isDark({ type: 'plain' }, 'light') === false, 'светлый обычный фон');
    assert(WBSurface.isDark({ type: 'texture', texture: 'blackboard' }) === true, 'школьная доска тёмная');
    assert(WBSurface.isDark({ type: 'texture', texture: 'slate-dark' }) === true, 'сланец тёмный');
    assert(WBSurface.isDark({ type: 'texture', texture: 'paper-old' }) === false, 'бумага светлая');
});
test('ключ поверхности входит в ключ кеша превью', () => {
    const plain = WBSurface.surfaceKey({ type: 'plain' }, 'light');
    const darkPlain = WBSurface.surfaceKey({ type: 'plain' }, 'dark');
    const solid = WBSurface.surfaceKey({ type: 'solid', color: '#F6DCE4' }, 'light');
    const texture = WBSurface.surfaceKey({ type: 'texture', texture: 'blackboard' }, 'light');
    assert(new Set([plain, darkPlain, solid, texture]).size === 4, 'ключи совпали');
});

console.log('\n5) Миграция старых досок:');
// Точная копия логики app.js: legacyLightStrokes().
function legacyLightStrokes(data, layers) {
    const inkTheme = data && (data.inkTheme === 'light' || data.inkTheme === 'dark')
        ? data.inkTheme
        : null;
    if (inkTheme) {
        const reversed = data && typeof data.inkReversed === 'boolean' ? data.inkReversed : false;
        return (inkTheme === 'light') !== reversed;
    }
    return inferBoardInkTheme(layers) === 'light';
}
function inferBoardInkTheme(layers) {
    const dark = new Set(['#000', '#000000', 'black', '#111827', '#1e293b']);
    const light = new Set(['#fff', '#ffffff', 'white', '#f8fafc']);
    let darkCount = 0;
    let lightCount = 0;
    for (const layer of layers || []) {
        if (!layer || layer.visible === false || !Array.isArray(layer.objects)) continue;
        for (const object of layer.objects) {
            const color = String((object && object.color) || '').trim().toLowerCase();
            if (dark.has(color)) darkCount++;
            else if (light.has(color)) lightCount++;
        }
    }
    return lightCount > darkCount ? 'light' : 'dark';
}
test('старая доска с белыми штрихами распознаётся как светлая', () => {
    assert(legacyLightStrokes({ inkTheme: 'light', inkReversed: false }, []) === true, 'ожидались светлые штрихи');
});
test('старый ручной реверс учитывается', () => {
    assert(legacyLightStrokes({ inkTheme: 'light', inkReversed: true }, []) === false, 'после реверса штрихи тёмные');
    assert(legacyLightStrokes({ inkTheme: 'dark', inkReversed: true }, []) === true, 'после реверса штрихи светлые');
});
test('без inkTheme фон определяется по цвету штрихов', () => {
    const layers = [{ visible: true, objects: [{ color: '#ffffff' }, { color: '#ffffff' }] }];
    assert(legacyLightStrokes({}, layers) === true, 'ожидались светлые штрихи');
    const darkLayers = [{ visible: true, objects: [{ color: '#000000' }] }];
    assert(legacyLightStrokes({}, darkLayers) === false, 'ожидались тёмные штрихи');
});

console.log('\n6) Подгонка цветов под тему полотна:');
// Реальные функции из app.js: контраст, видимость и перекраска объектов.
const appContext = vm.createContext({
    console,
    state: { layers: [], surface: { type: 'plain' } },
    window: {}
});
appContext.window = appContext;
appContext.window.WBSurface = WBSurface;
vm.runInContext(
    appSource.slice(
        appSource.indexOf('/** Каналы цвета (#rgb, #rrggbb, black/white) или null'),
        appSource.indexOf('/** Для старых досок без inkTheme')
    ),
    appContext
);
// normalizeSurface живёт в другой части app.js — подменяем простой заглушкой.
appContext.normalizeSurface = value => (
    value && typeof value === 'object' && typeof value.type === 'string'
        ? value : { type: 'plain' }
);
const adaptObjectColorsToTheme = appContext.adaptObjectColorsToTheme;
function adapt(objects, theme, surface) {
    appContext.state.layers = [{ objects }];
    appContext.state.surface = surface || { type: 'plain' };
    adaptObjectColorsToTheme(theme);
}
test('на светлом фоне белые штрихи становятся чёрными, чёрные не меняются', () => {
    const objects = [{ color: '#ffffff' }, { color: '#000000' }, { color: '#ff0000' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#000000', 'белый штрих не стал чёрным');
    assert(objects[1].color === '#000000', 'чёрный штрих изменился');
    assert(objects[2].color === '#ff0000', 'красный штрих изменился');
});
test('на тёмном фоне чёрные штрихи становятся белыми, белые не меняются', () => {
    const objects = [{ color: '#000000' }, { color: '#ffffff' }, { color: '#ff0000' }];
    adapt(objects, 'dark');
    assert(objects[0].color === '#ffffff', 'чёрный штрих не стал белым');
    assert(objects[1].color === '#ffffff', 'белый штрих изменился');
    assert(objects[2].color === '#ff0000', 'красный штрих изменился');
});
test('светло-серая шкала перекрашивается, средняя серая остаётся', () => {
    const objects = [{ color: '#cbd5e1' }, { color: '#808080' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#000000', 'светло-серый не стал чёрным');
    assert(objects[1].color === '#808080', 'средне-серый изменился');
});
test('текст смотрит на свою подложку, а не на полотно', () => {
    const objects = [{ color: '#ffffff', textFillColor: '#000000' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#ffffff', 'белый текст на чёрной подложке изменился');
    assert(objects[0].textFillColor === '#000000', 'чёрная подложка изменилась');
});
test('подпись коннектора остаётся читаемой', () => {
    const objects = [{ color: '#000000', labelColor: '#1E2030', labelBackground: '#FFFFFF' }];
    adapt(objects, 'light');
    assert(objects[0].labelBackground === '#000000', 'фон подписи не стал контрастным');
    assert(objects[0].labelColor === '#ffffff', 'текст подписи не стал читаемым');
});
test('заливка фигуры не сливается с обводкой', () => {
    const objects = [{ color: '#000000', fillColor: '#000000' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#000000', 'обводка изменилась');
    assert(objects[0].fillColor === '#ffffff', 'заливка не отделилась от обводки');
});
test('цветная заливка и текст не трогаются', () => {
    const objects = [{ color: '#2563eb', fillColor: '#f6dceb' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#2563eb', 'синий цвет изменился');
    assert(objects[0].fillColor === '#f6dceb', 'розовая заливка изменилась');
});
test('на текстуре фон берётся у текстуры, а не у темы', () => {
    const objects = [{ color: '#000000' }];
    adapt(objects, 'dark', { type: 'texture', texture: 'cork' });
    assert(objects[0].color === '#000000', 'чёрный штрих на светлой текстуре изменился');
});
test('на тёмном фоне подпись коннектора остаётся читаемой', () => {
    const objects = [{ color: '#ffffff', labelColor: '#1E2030', labelBackground: '#000000' }];
    adapt(objects, 'dark');
    assert(objects[0].labelBackground === '#ffffff', 'фон подписи не стал контрастным');
    assert(objects[0].labelColor === '#1E2030', 'текст подписи изменился без нужды');
});
test('текст на своей заливке остаётся читаемым', () => {
    const objects = [{ color: '#000000', textFillColor: '#ffffff' }];
    adapt(objects, 'light');
    assert(objects[0].textFillColor === '#000000', 'подложка текста не потемнела');
    assert(objects[0].color === '#ffffff', 'текст не стал светлым на тёмной подложке');
});
test('текст без підкладки («transparent») перекрашується темою', () => {
    // Дефолт створення тексту (app.js): textFillColor = 'transparent' — рядок,
    // але НЕ колір; контраст до нього не обчислюється, тому фон = полотно.
    const objects = [
        { color: '#ffffff', textFillColor: 'transparent', textFillEnabled: false },
        { color: '#000000', textFillColor: 'transparent', textFillEnabled: false }
    ];
    adapt(objects, 'dark');
    assert(objects[0].color === '#ffffff', 'білий текст на темному фоні мав лишитись білим');
    assert(objects[1].color === '#ffffff', 'чорний текст не став білим на темному фоні');
    adapt(objects, 'light');
    assert(objects[0].color === '#000000', 'білий текст не став чорним на світлому фоні');
    assert(objects[1].color === '#000000', 'чорний текст змінився без потреби');
});
test('нерозпарсений рядок підкладки не блокує перекраску тексту', () => {
    const objects = [{ color: '#ffffff', textFillColor: 'none' }];
    adapt(objects, 'light');
    assert(objects[0].color === '#000000', 'текст не перекрашився через рядок «none»');
});
test('слепой реверс нейтральных цветов больше не используется', () => {
    assert(!appSource.includes('invertNeutralBoardColor'), 'остался слепой реверс цветов');
    assert(appSource.includes('adaptObjectColorsToTheme'), 'нет адаптации цветов по контрасту');
});

console.log('\n7) Source guards:');
test('app.js хранит поверхность и тему полотна, а не inkTheme/inkReversed', () => {
    assert(appSource.includes('surface: normalizeSurface(state.surface)'), 'нет записи surface');
    assert(appSource.includes('boardTheme: state.boardTheme'), 'нет записи boardTheme');
    assert(!appSource.includes('state.inkReversed ='), 'inkReversed ещё пишется в состояние');
});
test('app.js больше не рисует фон доски из --canvas', () => {
    assert(!appSource.includes("getPropertyValue('--canvas')"), 'фон всё ещё читается из CSS');
});
test('app.js красит поверхность в мировых координатах', () => {
    assert(appSource.includes('paintBoardSurface(ctx, currentViewWorldRect())'), 'нет заливки поверхности');
    assert(appSource.includes('WBSurface.paint(context, state.surface'), 'нет вызова модуля');
});
test('app.js удалил блок «Колір штриха» и секцию темы интерфейса', () => {
    assert(!appSource.includes('updateInkThemeUI'), 'остался updateInkThemeUI');
    assert(!appSource.includes('invert-ink-toggle'), 'остался ручной реверс');
    assert(!indexHtml.includes('ink-theme-section'), 'остался блок «Колір штриха»');
    assert(!indexHtml.includes('data-theme-choice'), 'осталась секция темы интерфейса');
});
test('index.html: есть секции темы полотна, фона и разметки', () => {
    assert(indexHtml.includes('data-board-theme="light"'), 'нет переключателя светлой темы полотна');
    assert(indexHtml.includes('data-board-theme="dark"'), 'нет переключателя тёмной темы полотна');
    assert(indexHtml.includes('id="surface-picker"'), 'нет переключателя поверхности');
    assert(indexHtml.includes('id="surface-swatches"'), 'нет палитры «Простого цвета»');
    assert(indexHtml.includes('id="surface-textures"'), 'нет плиток текстур');
    assert(indexHtml.includes('>Розмітка<'), 'нет секции «Розмітка»');
});
test('модуль подключён и в доске, и в менеджере', () => {
    assert(indexHtml.includes('board-surface.js'), 'board-surface.js не подключён к доске');
    assert(managerHtml.includes('board-surface.js'), 'board-surface.js не подключён к менеджеру');
});
test('менеджер рисует фон превью из поверхности доски', () => {
    assert(managerSource.includes('paintPreviewSurface(ctx, surface, boardTheme'), 'нет заливки поверхности');
    assert(managerSource.includes('WBSurface.surfaceKey(surface, boardTheme)'), 'поверхность не входит в ключ кеша');
    assert(!managerSource.includes('previewNeedsInkInversion'), 'остался реверс штрихов в превью');
});
test('менеджер: карточка без превью показывает поверхность, а не клетку', () => {
    assert(managerSource.includes('WBSurface.allowsGrid(surface)'), 'нет проверки сетки для поверхности');
    assert(managerSource.includes('WBSurface.textureUrl(surface.texture)'), 'текстура не подкладывается в карточку');
    assert(managerSource.includes("showGrid ? grid.line : 'transparent'"), 'сетка остаётся видимой на цвете и текстуре');
});
test('app.js перерисовывает плитку «Коса» при смене темы полотна', () => {
    const vars = appSource.slice(appSource.indexOf('function applyBoardThemeVars'));
    assert(vars.slice(0, vars.indexOf('function resetBoardThemeCaches'))
        .includes('renderGridChoicePreviews()'), 'плитка «Коса» не перерисовывается');
});
test('цвета графика берутся из палитры по фону графика, а не из CSS темы', () => {
    assert(appSource.includes('function graphThemeColors(graph)'), 'нет функции graphThemeColors');
    assert(appSource.includes('WBSurface.graphPaletteFor(background)'), 'палитра не считается по фону');
    assert(!appSource.includes('--graph-grid-line'), 'цвета графика всё ещё читаются из CSS');
    assert(!appSource.includes('--graph-uc-grid'), 'цвета круга всё ещё читаются из CSS');
    assert(surfaceSource.includes('GRAPH_PALETTE'), 'в модуле поверхности нет палитры графика');
});
test('оба графика рисуются по палитре своего фона', () => {
    const plane = appSource.slice(appSource.indexOf('function drawGraphImpl'));
    assert(plane.slice(0, 900).includes('graphThemeColors(graph)'),
        'координатная плоскость рисуется не по своей палитре');
    const circle = appSource.slice(appSource.indexOf('function drawUnitCircleGraph'));
    assert(circle.slice(0, 600).includes('graphThemeColors(graph)'),
        'единичный круг рисуется не по своей палитре');
});
test('electron-builder везёт текстуры в установщик', () => {
    const builder = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
    assert(builder.includes('surfaces/*.jpg'), 'текстуры не попадут в сборку');
    assert(!builder.includes('surfaces/**/*'), 'исходники текстур не должны попасть в сборку');
});
test('назва текстури «Старая бумага» — «Пергамент» на украинском и русском', () => {
    const entry = I18N_DICT['Стара папер'];
    assert(entry, 'в словаре нет ключа текстуры «Стара папер»');
    assert(entry.uk === 'Пергамент', 'украинское название текстуры — не «Пергамент»');
    assert(entry.ru === 'Пергамент', 'русское название текстуры — не «Пергамент»');
    assert(entry.en === 'Old paper', 'английское название текстуры изменилось');
});
test('подписи плиток и подпись про сетку пересобираются при смене языка', () => {
    const handler = appSource.slice(appSource.indexOf("window.addEventListener('wb:languagechange'"));
    assert(handler.includes('updateSurfacePickerLabels()'),
        'подписи плиток поверхности не пересобираются при смене языка');
    assert(handler.includes('updateSurfaceUI()'),
        'подпись про доступность разметки не пересобирается при смене языка');
    assert(appSource.includes('button.dataset.surfaceLabel = SURFACE_TEXTURE_LABELS[item.id] || item.id;'),
        'плитка текстуры не хранит ключ словаря для перевода');
    assert(appSource.includes('button.dataset.surfaceLabel = SURFACE_COLOR_LABELS[item.id] || item.id;'),
        'образец цвета не хранит ключ словаря для перевода');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
if (failed > 0) process.exit(1);
