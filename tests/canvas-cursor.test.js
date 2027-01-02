/*
 * Курсор холста и Sampling Ring «Пипетки».
 *
 * Курсор:
 *   • «Кисть»/«Кривая» — SVG-инструмент в цвете карандаша, вид меняется по
 *     типу штриха (мазок кистью, карандаш, маркер, мягкая кисть);
 *   • «Пипетка» — SVG-пипетка, на тёмном холсте с тёмным стеклом и
 *     акцентной грушей, чтобы не сливаться с белыми объектами;
 *   • «Ластик» — SVG-ластик с контрастным контуром под тему холста;
 *   • остальные инструменты — прежняя растровая стрелка (PNG data-URL).
 *
 * Sampling Ring (как в Photoshop): прозрачный центр, внутренняя полоса
 * «новый цвет сверху / текущий снизу», серая внешняя полоса, тонкие контуры
 * и HEX под кольцом.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const cursorSource = fs.readFileSync(path.join(ROOT, 'canvas-cursor.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFunction(name) {
    const start = appJs.indexOf('function ' + name + '(');
    assert.ok(start >= 0, `функция ${name} не найдена в app.js`);
    const open = appJs.indexOf('{', start);
    let depth = 0;
    let quote = '';
    for (let index = open; index < appJs.length; index++) {
        const ch = appJs[index];
        const next = appJs[index + 1];
        if (quote) {
            if (ch === '\\') { index++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '/' && next === '/') {
            while (index < appJs.length && appJs[index] !== '\n') index++;
            continue;
        }
        if (ch === '/' && next === '*') {
            index += 2;
            while (index < appJs.length && !(appJs[index] === '*' && appJs[index + 1] === '/')) index++;
            index++;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return appJs.slice(start, index + 1);
        }
    }
    throw new Error('не найден конец функции ' + name);
}

function decodeSvg(url) {
    assert.ok(url.startsWith('data:image/svg+xml,'), 'ожидался SVG data-URL');
    return decodeURIComponent(url.slice('data:image/svg+xml,'.length));
}

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// Модуль рисует картинки только по запросу, поэтому в Node достаточно
// подсунуть пустой объект window — чистые функции работают без DOM.
const sandbox = { window: {} };
vm.runInNewContext(cursorSource, sandbox);
const WBCursor = sandbox.window.WBCursor;

// Песочница с минимальным canvas/DOM: стрелка по-прежнему рисуется на canvas
// и кодируется в PNG, SVG-курсоры canvas не трогают.
function createBitmapSandbox() {
    let bitmaps = 0;
    const ops = [];
    const fakeCtx = {
        save() { ops.push('save'); },
        restore() { ops.push('restore'); },
        translate() {},
        rotate() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        stroke() { ops.push('stroke'); },
        fill() { ops.push('fill'); },
        createLinearGradient() { return { addColorStop() {} }; },
        shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
        lineJoin: '', lineCap: '', lineWidth: 1, fillStyle: '', strokeStyle: ''
    };
    const dom = {
        createElement(tag) {
            assert.strictEqual(tag, 'canvas', 'растровый курсор рисуется на canvas');
            return {
                width: 0,
                height: 0,
                getContext() { return fakeCtx; },
                toDataURL() { return 'data:image/png;base64,IMG' + (++bitmaps); }
            };
        }
    };
    const env = { window: {}, document: dom };
    vm.runInNewContext(cursorSource, env);
    return { api: env.window.WBCursor, ops };
}

test('модуль отдаёт публичный API WBCursor', () => {
    assert.ok(WBCursor, 'WBCursor создан');
    for (const method of ['isBrushTool', 'isEyedropperTool', 'isEraserTool', 'cursorFor', 'hotspotFor', 'previewUrl', 'surfacePalette']) {
        assert.strictEqual(typeof WBCursor[method], 'function', 'есть ' + method);
    }
    assert.deepStrictEqual(
        Array.from(WBCursor.brushTypes).join('|'),
        'paint|pencil|marker|soft',
        'четыре типа кисти');
    assert.deepStrictEqual(
        Array.from(WBCursor.lineStyles).join('|'),
        'solid|wavy|calligraphy|dotted|dashed|dashdot',
        'шесть стилей штриха как в меню «Штрих»');
    assert.ok(WBCursor.eyedropperTools.has('eyedropper'), 'инструмент пипетки в наборе');
});

test('кисть — только инструменты рисования карандашом', () => {
    assert.ok(WBCursor.isBrushTool('pen'), 'кисть рисует пером');
    assert.ok(WBCursor.isBrushTool('curve'), 'кривая тоже карандашом');
    for (const tool of ['select', 'rectangle', 'circle', 'emoji', 'text', 'eraser', 'line', 'connector', 'laser', 'eyedropper']) {
        assert.ok(!WBCursor.isBrushTool(tool), tool + ' — не кисть');
    }
});

test('пипетка — отдельный инструмент, не кисть', () => {
    assert.ok(WBCursor.isEyedropperTool('eyedropper'), 'пипетка распознаётся');
    for (const tool of ['pen', 'curve', 'select', 'rectangle', 'text']) {
        assert.ok(!WBCursor.isEyedropperTool(tool), tool + ' — не пипетка');
    }
});

test('палитра подложки: светлая/тёмная, флаг dark', () => {
    const light = WBCursor.surfacePalette('#FFFFFF');
    const dark = WBCursor.surfacePalette('#101317');
    assert.ok(/^rgb\(2[0-9],/.test(light.ink), 'на светлом холсте курсор тёмный');
    assert.ok(/^rgb\(2[0-9][0-9], 2[0-9][0-9]/.test(dark.ink), 'на тёмном холсте курсор светлый');
    assert.notStrictEqual(light.ink, dark.ink, 'цвета различаются');
    assert.notStrictEqual(light.halo, dark.halo, 'контуры различаются');
    assert.strictEqual(light.dark, false);
    assert.strictEqual(dark.dark, true);
});

test('цвет карандаша разбирается из hex и rgb', () => {
    assert.deepStrictEqual(
        { ...WBCursor.parseColor('#ef4444') },
        { r: 239, g: 68, b: 68, a: 1 });
    assert.deepStrictEqual(
        { ...WBCursor.parseColor('rgb(34, 197, 94)') },
        { r: 34, g: 197, b: 94, a: 1 });
    assert.strictEqual(WBCursor.parseColor('transparent').a, 0);
    assert.ok(WBCursor.luminance(WBCursor.parseColor('#ffffff')) > 0.9, 'белый светлый');
    assert.ok(WBCursor.luminance(WBCursor.parseColor('#000000')) < 0.05, 'чёрный тёмный');
});

test('точка опоры: у кисти и пипетки — кончик, у стрелки — остриё', () => {
    const brush = WBCursor.hotspotFor('pen');
    const dropper = WBCursor.hotspotFor('eyedropper');
    const arrow = WBCursor.hotspotFor('select');
    assert.deepStrictEqual({ ...dropper }, { ...brush }, 'носик пипетки и кончик кисти в одной точке');
    assert.strictEqual(dropper.x, 6);
    assert.strictEqual(dropper.y, 27);
    assert.strictEqual(arrow.x, 6);
    assert.strictEqual(arrow.y, 3);
    assert.ok(brush.y > arrow.y, 'кисть целится вниз, стрелка — вверх');
});

test('кисть — SVG 32×32, точка опоры 6 27, четыре разных рисунка по штриху', () => {
    const white = { surface: '#ffffff', color: '#ef4444' };
    const urls = {};
    for (const type of WBCursor.brushTypes) {
        const css = WBCursor.cursorFor({ tool: 'pen', brushType: type, ...white });
        assert.ok(css.startsWith('url("data:image/svg+xml,'), type + ': SVG-курсор');
        assert.ok(css.endsWith('") 6 27, auto'), type + ': точка опоры — кончик');
        const svg = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: type, ...white }));
        assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'));
        assert.ok(svg.endsWith('</svg>'));
        urls[type] = svg;
    }
    assert.strictEqual(new Set(Object.values(urls)).size, 4, 'у каждого штриха свой рисунок');
    assert.ok(urls.paint.includes('#c98a4b'), 'мазок кистью: деревянная ручка');
    assert.ok(urls.paint.includes('#A79E90'), 'мазок кистью: тёплый графитовый обжим на светлом холсте');
    assert.ok(urls.pencil.includes('#fda4af'), 'карандаш: ластик');
    assert.ok(urls.pencil.includes('#e8c08a'), 'карандаш: деревянный конус');
    assert.ok(urls.marker.includes('#D9D2C5'), 'маркер: светло-графитовый корпус на светлом холсте');
    assert.ok(urls.marker.includes('L-.4 .4'), 'маркер: скошенный наконечник');
    assert.ok(urls.soft.includes('radialGradient'), 'мягкая кисть: мягкое пятно');
});

test('светлый холст: тонкий графитовый контур и никаких белых деталей; тёмный: тонкий контур и приглушённые детали', () => {
    for (const type of WBCursor.brushTypes) {
        for (const style of WBCursor.lineStyles) {
            const light = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: type, lineStyle: style, color: '#ef4444', surface: '#ffffff' }));
            assert.ok(light.includes('stroke="#3A342C" stroke-width="0.8"'),
                `${type}/${style}: на светлом холсте контур #3A342C толщиной 0.8`);
            assert.ok(!/#(?:fff(?:fff)?|f1f5f9)\b/i.test(light),
                `${type}/${style}: на светлом холсте не должно быть белых/почти белых заливок и бликов`);
            const dark = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: type, lineStyle: style, color: '#ef4444', surface: '#101317' }));
            assert.ok(dark.includes('stroke="#D9D2C5" stroke-width="0.8"'),
                `${type}/${style}: на тёмном холсте тонкий светло-графитовый контур #D9D2C5 толщиной 0.8`);
            assert.ok(dark.includes('#A79E90'),
                `${type}/${style}: на тёмном холсте металл/корпус — приглушённо-тёплый #A79E90, а не почти белый`);
            assert.ok(!/#(?:f1f5f9|FBF7EF|EFE9DD)\b/i.test(dark),
                `${type}/${style}: на тёмном холсте не должно оставаться почти белых заливок (#f1f5f9/#FBF7EF/#EFE9DD)`);
        }
    }
});

test('кисть окрашена в выбранный цвет и адаптируется к теме холста', () => {
    const red = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: 'paint', color: '#ef4444', surface: '#ffffff' }));
    const green = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: 'paint', color: '#22c55e', surface: '#ffffff' }));
    assert.ok(red.includes('fill="rgb(239, 68, 68)"'), 'щетина в цвете карандаша (красный)');
    assert.ok(green.includes('fill="rgb(34, 197, 94)"'), 'щетина в цвете карандаша (зелёный)');
    assert.ok(red.includes('stroke="#3A342C"'), 'на светлом холсте тёмный графитовый контур');
    assert.ok(red.includes('stroke-width="0.8"'), 'на светлом холсте контур тоньше');
    const dark = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: 'paint', color: '#ef4444', surface: '#101317' }));
    assert.ok(dark.includes('stroke="#D9D2C5"'), 'на тёмном холсте светло-графитовый контур');
    assert.ok(dark.includes('stroke-width="0.8"'), 'на тёмном холсте контур тоже тонкий');
    const transparent = decodeSvg(WBCursor.previewUrl({ tool: 'pen', brushType: 'pencil', color: 'transparent', surface: '#ffffff' }));
    assert.ok(transparent.includes('fill="rgb(26, 30, 40)"'), 'прозрачный цвет заменяется контрастным');
    assert.strictEqual(
        WBCursor.previewUrl({ tool: 'pen', brushType: 'pencil', color: '#ef4444', surface: '#ffffff' }),
        WBCursor.previewUrl({ tool: 'pen', brushType: 'pencil', color: '#ef4444', surface: '#ffffff' }),
        'SVG-курсор кешируется');
});

test('выбранный «Штрих» (state.lineStyle) меняет рабочий кончик курсора кисти', () => {
    const opts = { tool: 'pen', brushType: 'paint', color: '#ef4444', surface: '#ffffff' };
    const svgs = {};
    for (const style of WBCursor.lineStyles) {
        const css = WBCursor.cursorFor({ ...opts, lineStyle: style });
        assert.ok(css.startsWith('url("data:image/svg+xml,'), style + ': SVG-курсор');
        assert.ok(css.endsWith('\") 6 27, auto'), style + ': точка опоры та же');
        svgs[style] = decodeSvg(WBCursor.previewUrl({ ...opts, lineStyle: style }));
        assert.ok(svgs[style].startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'));
        assert.ok(svgs[style].endsWith('</svg>'));
    }
    assert.strictEqual(new Set(Object.values(svgs)).size, 6, 'у каждого стиля свой рисунок');
    // solid — родной кончик кисти (щетина).
    assert.ok(svgs.solid.includes('C4.4 -5.4'), 'solid: щетина мазка');
    // calligraphy — металлический каллиграфический наконечник.
    assert.ok(svgs.calligraphy.includes('wb-nib-grad'), 'calligraphy: наконечник с градиентом');
    assert.ok(svgs.calligraphy.includes('fill="rgb(239, 68, 68)"'), 'calligraphy: цветной кончик');
    // wavy — волнистый след в цвете карандаша (два прохода: контур и цвет).
    assert.ok(svgs.wavy.includes('stroke-width="2.8"'), 'wavy: цветная волна');
    assert.ok(svgs.wavy.includes('stroke="rgb(239, 68, 68)"'), 'wavy: волна в цвете карандаша');
    assert.strictEqual((svgs.wavy.match(/ q /g) || []).length, 6, 'wavy: три полуволны в двух проходах');
    // dotted — три точки в цвете карандаша.
    assert.strictEqual((svgs.dotted.match(/<circle[^>]*fill="rgb\(239, 68, 68\)"/g) || []).length, 3, 'dotted: три точки');
    // dashed — два тире.
    assert.strictEqual((svgs.dashed.match(/<rect[^>]*fill="rgb\(239, 68, 68\)"/g) || []).length, 2, 'dashed: два тире');
    // dashdot — тире и точка.
    assert.strictEqual((svgs.dashdot.match(/<rect[^>]*fill="rgb\(239, 68, 68\)"/g) || []).length, 1, 'dashdot: тире');
    assert.strictEqual((svgs.dashdot.match(/<circle[^>]*fill="rgb\(239, 68, 68\)"/g) || []).length, 1, 'dashdot: точка');
    // Пресет кисти и стиль штриха независимы: 4 × 6 = 24 разных курсора.
    const combos = new Set();
    for (const type of WBCursor.brushTypes) {
        for (const style of WBCursor.lineStyles) {
            combos.add(WBCursor.previewUrl({ ...opts, brushType: type, lineStyle: style }));
        }
    }
    assert.strictEqual(combos.size, 24, 'пресет × штрих дают уникальные курсоры');
    // Неизвестный стиль откатывается к solid; у «Кривой» тот же кончик.
    assert.strictEqual(
        WBCursor.previewUrl({ ...opts, lineStyle: 'unknown' }),
        WBCursor.previewUrl(opts), 'неизвестный стиль → solid');
    assert.ok(decodeSvg(WBCursor.previewUrl({ tool: 'curve', brushType: 'paint', lineStyle: 'wavy', color: '#ef4444', surface: '#ffffff' }))
        .includes('stroke-width="2.8"'), 'у «Кривой» тоже учитывается штрих');
});

test('меню «Тип»: контрол лише для кисті, прев\'ю через WBCursor, мультивыделение — общий параметр', () => {
    assert.ok(indexHtml.includes('id="brush-type-item"') && indexHtml.includes('id="brush-type-trigger"'),
        'тригер «Тип» у панелі кисті');
    assert.ok(indexHtml.includes('id="brush-type-popover"') && indexHtml.includes('data-brush="soft"'),
        'поповер із чотирма пресетами');
    assert.ok(indexHtml.includes('id="selection-brush-type-trigger"') && indexHtml.includes('data-chunk="brushType"'),
        'спільний тригер у мультивыделении');
    const controls = extractFunction('syncBrushTypeControls');
    assert.ok(/state\.tool === 'pen'/.test(controls), 'контрол приховується не для кисті');
    const menu = extractFunction('syncBrushTypeMenu');
    assert.ok(/brushMenuPreview/.test(menu) && /brushMenuIcon/.test(menu),
        'прев\'ю рядків і іконка тригера — з WBCursor');
    assert.ok(/updateSelectionCommonToolbar\(\);\s*\n\s*syncBrushTypeMenu\(\);/.test(appJs),
        'меню синхронізується з updatePanels');
    assert.ok(/\{\s*\n\s*id: 'brushType',/.test(appJs), 'brushType у реєстрі спільних параметрів');
    assert.ok(/brushType: parameters\.includes\('brushType'\)/.test(appJs), 'видимість chunk за перетином');
    assert.ok(/applyCommonParameter\('brushType', type, selectionMultiObjects\(\)\)/.test(appJs),
        'мультивыделение застосовує пресет через applyCommonParameter');
    assert.ok(appCss.includes('.brush-type-popover'), 'CSS поповера є');
    assert.ok(/html\[data-theme="light"\] \.line-style-popover,\s*\nhtml\[data-theme="light"\] \.brush-type-popover,/.test(appCss),
        'світла тема підхоплює поповер «Типу»');
});

test('WBCursor brushMenuPreview/brushMenuIcon: статичні, різні для кожного пресета', () => {
    for (const type of WBCursor.brushTypes) {
        const svg = WBCursor.brushMenuPreview(type, '#ef4444', false);
        assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48"'), type + ': svg прев\'ю');
        assert.ok(!svg.includes('<animate'), type + ': без анімації');
        assert.ok(svg.includes('#ef4444'), type + ': колір карандаша');
        const icon = WBCursor.brushMenuIcon(type, '#ef4444', true);
        assert.ok(icon.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="34" height="30"'), type + ': іконка тригера');
        assert.ok(!icon.includes('<animate'), type + ': іконка без анімації');
        assert.ok(icon.includes('#D9D2C5'), type + ': світлий контур на темному полотні');
        assert.ok(WBCursor.brushMenuIcon(type, '#ef4444', false).includes('#3A342C'), type + ': темний контур на світлому');
    }
    const distinct = new Set(WBCursor.brushTypes.map(type => WBCursor.brushMenuPreview(type, '#ef4444', false)));
    assert.strictEqual(distinct.size, 4, 'чотири різні прев\'ю');
    assert.strictEqual(
        WBCursor.brushMenuPreview('unknown', '#ef4444', false),
        WBCursor.brushMenuPreview('paint', '#ef4444', false),
        'невідомий тип → paint');
});

test('пипетка — SVG, не зависит от цвета, на тёмном холсте не белая', () => {
    const light = decodeSvg(WBCursor.previewUrl({ tool: 'eyedropper', color: '#ef4444', surface: '#ffffff' }));
    const lightOther = WBCursor.previewUrl({ tool: 'eyedropper', color: '#00ff00', surface: '#ffffff' });
    const dark = decodeSvg(WBCursor.previewUrl({ tool: 'eyedropper', surface: '#101317' }));
    assert.strictEqual(WBCursor.previewUrl({ tool: 'eyedropper', color: '#ef4444', surface: '#ffffff' }), lightOther,
        'цвет карандаша не влияет на курсор пипетки');
    assert.ok(light.includes('fill="#EFE9DD"'), 'на светлом холсте светлое стекло');
    assert.ok(light.includes('fill="#B55A1B"'), 'на светлом холсте груша охры бренда');
    assert.ok(light.includes('stroke="#3A342C"'), 'тёмный графитовый контур на светлом');
    assert.ok(dark.includes('fill="#3A342C"'), 'на тёмном холсте тёмное стекло');
    assert.ok(dark.includes('fill="#E39A52"'), 'на тёмном холсте груша охры бренда');
    assert.ok(dark.includes('stroke="#D9D2C5"'), 'светлый графитовый контур на тёмном');
    for (const [surface, svg] of [['светлом', light], ['тёмном', dark]]) {
        assert.ok(!svg.includes('stroke-width="1.15"'),
            `на ${surface} холсте у пипетки нет толстого контура 1.15`);
        assert.ok(svg.includes('stroke-width="0.8"'),
            `на ${surface} холсте контур пипетки 0.8, как у кисти`);
    }
    const css = WBCursor.cursorFor({ tool: 'eyedropper', surface: '#ffffff' });
    assert.ok(css.startsWith('url("data:image/svg+xml,'), 'курсор пипетки — SVG');
    assert.ok(css.endsWith('") 6 27, auto'), 'точка опоры — носик');
    assert.ok(cursorSource.includes('function eyedropperSvg('), 'есть SVG-отрисовка пипетки');
});

test('ластик — SVG-курсор с контрастной темой, точка опоры 6 27', () => {
    assert.ok(WBCursor.isEraserTool('eraser'), 'инструмент «Ластик» распознаётся');
    for (const tool of ['pen', 'curve', 'select', 'line', 'eyedropper']) {
        assert.ok(!WBCursor.isEraserTool(tool), tool + ' — не ластик');
    }
    const light = decodeSvg(WBCursor.previewUrl({ tool: 'eraser', surface: '#ffffff' }));
    const dark = decodeSvg(WBCursor.previewUrl({ tool: 'eraser', surface: '#101317' }));
    assert.ok(light.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">'), 'SVG 32×32');
    assert.ok(light.includes('fill="#fb7185"'), 'на светлом холсте розовая резинка');
    assert.ok(light.includes('stroke="#3A342C"'), 'на светлом холсте тёмный графитовый контур');
    assert.ok(dark.includes('fill="#fda4af"'), 'на тёмном холсте светлее резинка');
    assert.ok(dark.includes('stroke="#D9D2C5"'), 'на тёмном холсте светлый графитовый контур');
    for (const [surface, svg] of [['светлом', light], ['тёмном', dark]]) {
        assert.ok(!svg.includes('stroke-width="1.15"'),
            `на ${surface} холсте у ластика нет толстого контура 1.15`);
        assert.ok(svg.includes('stroke-width="0.8"'),
            `на ${surface} холсте контур ластика 0.8, как у кисти`);
    }
    assert.ok(light.includes('transform="translate(6 27) rotate(45)"'), 'точка опоры совпадает с углом ластика');
    assert.notStrictEqual(light, dark, 'рисунки различаются по теме полотна');
    assert.strictEqual(
        WBCursor.previewUrl({ tool: 'eraser', color: '#ef4444', surface: '#ffffff' }),
        WBCursor.previewUrl({ tool: 'eraser', color: '#22c55e', surface: '#ffffff' }),
        'цвет карандаша не влияет на ластик');
    const css = WBCursor.cursorFor({ tool: 'eraser', surface: '#ffffff' });
    assert.ok(css.startsWith('url("data:image/svg+xml,'), 'курсор ластика — SVG');
    assert.ok(css.endsWith('") 6 27, auto'), 'точка опоры — рабочий уголок');
    assert.deepStrictEqual({ ...WBCursor.hotspotFor('eraser') }, { ...WBCursor.hotspotFor('pen') },
        'у ластика и кисти одна точка опоры');
});

test('остальные инструменты — прежняя растровая стрелка PNG', () => {
    const { api } = createBitmapSandbox();
    const white = { surface: '#ffffff' };
    const arrow = api.cursorFor({ tool: 'select', ...white });
    const rect = api.cursorFor({ tool: 'rectangle', color: '#ef4444', ...white });
    assert.ok(arrow.startsWith('url("data:image/png;base64,'), 'стрелка — PNG');
    assert.ok(arrow.endsWith('") 6 3, auto'), 'точка опоры стрелки не изменилась');
    assert.strictEqual(arrow, rect, 'стрелка не зависит от цвета и штриха');
});

test('модуль подключён до app.js', () => {
    const cursorTag = indexHtml.match(/<script src="canvas-cursor\.js[^"]*"><\/script>/);
    const appTag = indexHtml.match(/<script src="app\.js[^"]*"><\/script>/);
    assert.ok(cursorTag, 'canvas-cursor.js подключён');
    assert.ok(appTag, 'app.js подключён');
    assert.ok(indexHtml.indexOf(cursorTag[0]) < indexHtml.indexOf(appTag[0]),
        'модуль грузится раньше app.js');
});

test('app.js передаёт тип штриха и обновляет курсор при смене инструмента/цвета/темы/штриха', () => {
    assert.ok(/function updateCanvasCursor\(\)[\s\S]{0,450}brushType:\s*state\.brushType/.test(appJs),
        'в cursorFor передаётся state.brushType');
    assert.ok(/function updateCanvasCursor\(\)[\s\S]{0,450}lineStyle:\s*state\.lineStyle/.test(appJs),
        'в cursorFor передаётся state.lineStyle (видимый выбор «Штрих»)');
    const styleOptionStart = appJs.indexOf("$$('.line-style-option').forEach(option => {");
    assert.ok(styleOptionStart > 0, 'обработчик выбора «Штриха» найден');
    const styleOptionHandler = appJs.slice(styleOptionStart, styleOptionStart + 4000);
    assert.ok(/state\.lineStyle = style;/.test(styleOptionHandler), 'клик пишет state.lineStyle');
    assert.ok(/commitToolSettings\(\);\s*(\/\/[^\n]*\n\s*)?updateCanvasCursor\(\);/.test(styleOptionHandler),
        'клик по «Штриху» сразу обновляет курсор (без ожидания updatePanels)');
    const panelsStart = appJs.indexOf('function updatePanels(');
    const panels = appJs.slice(panelsStart, appJs.indexOf('function updateStatus(', panelsStart));
    assert.ok(/updateCanvasCursor\(\);/.test(panels), 'вызывается из updatePanels');
    const colorInput = appJs.indexOf("$('#stroke-color')");
    assert.ok(colorInput > 0, 'поле выбора цвета найдено');
    assert.ok(/updateCanvasCursor\(\)/.test(appJs.slice(colorInput, colorInput + 260)),
        'вызывается при смене цвета карандаша');
    const cycleStart = appJs.indexOf("case 'setting:cycle-brush':");
    assert.ok(cycleStart > 0, 'есть переключение штриха');
    assert.ok(/applyBrushType\(brushes\[/.test(appJs.slice(cycleStart, cycleStart + 600)),
        'Shift+B использует общий applyBrushType');
    const applyBrush = appJs.slice(appJs.indexOf('function applyBrushType('), appJs.indexOf('function applyBrushType(') + 700);
    assert.ok(/updatePanels\(\);\s*\n\s*redraw\(\);/.test(applyBrush),
        'applyBrushType обновляет панели и курсор');
    assert.ok(/wb:themechange[\s\S]{0,600}updatePanels\(\)/.test(appJs),
        'смена темы проходит через updatePanels → updateCanvasCursor');
});

test('Sampling Ring: разметка, стили и пропорции Photoshop', () => {
    assert.ok(indexHtml.includes('id="color-loupe"'), 'есть #color-loupe');
    assert.ok(/id="color-loupe-view"[^>]*width="448" height="448"/.test(indexHtml), 'canvas кольца 448×448 (2×)');
    assert.ok(indexHtml.includes('id="color-loupe-hex"'), 'есть HEX-подпись');
    assert.ok(!indexHtml.includes('color-loupe-swatch'), 'старый образец-кружок убран');
    assert.ok(/\.color-loupe\s*\{[^}]*width:\s*224px[^}]*height:\s*224px/.test(appCss), 'контейнер кольца 224×224');
    assert.ok(/\.color-loupe\s*\{[^}]*pointer-events:\s*none/.test(appCss), 'кольцо не перехватывает указатель');
    assert.ok(/\.color-loupe\[hidden\]\s*\{\s*display:\s*none;\s*\}/.test(appCss), 'hidden скрывает кольцо');
    assert.ok(/\.color-loupe-view\s*\{[^}]*width:\s*224px[^}]*height:\s*224px/.test(appCss), 'canvas кольца 224px');
    assert.ok(/\.color-loupe-view\s*\{[^}]*background:\s*transparent/.test(appCss), 'центр кольца прозрачный');
    assert.ok(/\.color-loupe-hex\s*\{[^}]*position:\s*absolute/.test(appCss), 'HEX позиционируется отдельно');
    assert.ok(appJs.includes('const COLOR_RING_RADIUS = 105;'), 'радиус 105 как в Photoshop');
    assert.ok(appJs.includes('const COLOR_RING_BAND = 17;'), 'ширина полосы 17 как в Photoshop');
    assert.ok(appJs.includes('const COLOR_RING_GREY = \'#7f7f7f\';'), 'нейтрально-серая полоса #7f7f7f');
    assert.ok(/function colorLoupeActive\(\)\s*\{\s*return state\.tool === 'eyedropper';/.test(appJs),
        'кольцо привязано к инструменту «Пипетка»');
    assert.ok(/if \(preserveColor \|\| tool === 'eyedropper'\) state\.stroke = preservedStroke;/.test(appJs),
        'выбор «Пипетки» сохраняет текущий цвет для нижней половины кольца');
});

test('Sampling Ring: рисует Photoshop-кольцо и показывает HEX пикселя под курсором', () => {
    const arcs = [];
    const clears = [];
    let fills = 0;
    const viewCtx = {
        lineWidth: 1,
        strokeStyle: '',
        clearRect(...args) { clears.push(args); },
        fillRect() { fills++; },
        beginPath() {},
        arc(cx, cy, r, a0, a1) {
            this._arc = { cx, cy, r, a0, a1 };
        },
        stroke() {
            arcs.push({ ...this._arc, width: this.lineWidth, color: this.strokeStyle });
        }
    };
    const view = { width: 224, height: 224, getContext: kind => (kind === '2d' ? viewCtx : null) };
    // Пиксель (100, 80) → rgb(100, 80, 7) = #645007.
    const mainCtx = {
        getImageData(x, y, width, height) {
            assert.strictEqual(width, 1, 'проба 1×1');
            assert.strictEqual(height, 1);
            assert.strictEqual(x, 100);
            assert.strictEqual(y, 80);
            return { data: new Uint8ClampedArray([100, 80, 7, 255]) };
        }
    };
    const loupe = { hidden: true, style: {} };
    const label = { textContent: '', style: {}, offsetWidth: 60, offsetHeight: 21 };
    const nodes = {
        '#color-loupe': loupe,
        '#color-loupe-view': view,
        '#color-loupe-hex': label
    };
    const local = {
        state: { tool: 'eyedropper', stroke: '#3366cc', panning: false },
        stage: { clientWidth: 600, clientHeight: 400 },
        canvas: { width: 800, height: 600 },
        ctx: mainCtx,
        renderScale: 2,
        spacePanDown: false,
        WBCursor,
        $: selector => nodes[selector] || null,
        console
    };
    vm.createContext(local);
    vm.runInContext([
        extractFunction('colorLoupeHex'),
        extractFunction('colorLoupeActive'),
        extractFunction('sampleBoardHex'),
        extractFunction('drawColorLoupeView'),
        extractFunction('syncColorLoupe'),
        extractFunction('updateColorLoupe'),
        extractFunction('hideColorLoupe'),
        'const COLOR_RING_RADIUS = 105;',
        'const COLOR_RING_BAND = 17;',
        'const COLOR_RING_HOLE = COLOR_RING_RADIUS - COLOR_RING_BAND * 2;',
        'const COLOR_RING_SIZE = 224;',
        'const COLOR_RING_CENTER = COLOR_RING_SIZE / 2;',
        'const COLOR_RING_GREY = \'#7f7f7f\';',
        'let colorLoupePoint = null;',
        'this.__api = { colorLoupeHex, sampleBoardHex, syncColorLoupe, updateColorLoupe, hideColorLoupe, colorLoupeActive };'
    ].join('\n\n'), local);
    const api = local.__api;

    // Курсор в (50, 40); renderScale = 2 → пиксель (100, 80) → #645007.
    api.updateColorLoupe({}, { x: 50, y: 40 });
    assert.strictEqual(loupe.hidden, false, 'кольцо видно у «Пипетки»');
    assert.strictEqual(label.textContent, '#645007', 'HEX пикселя под курсором');
    assert.strictEqual(loupe.style.left, '-62px', 'кольцо центрировано на курсоре по X (50 − 112)');
    assert.strictEqual(loupe.style.top, '-72px', 'кольцо центрировано на курсоре по Y (40 − 112)');
    assert.strictEqual(label.style.left, '82px', 'HEX под кольцом по центру курсора');
    assert.strictEqual(label.style.top, '225px', 'HEX под нижним краем кольца');
    assert.strictEqual(clears.length, 1, 'canvas очищен перед отрисовкой');
    assert.strictEqual(fills, 0, 'центр не закрашивается — прозрачный');
    const grey = arcs.filter(a => a.color === '#7f7f7f');
    assert.strictEqual(grey.length, 1, 'внешняя серая полоса');
    assert.strictEqual(grey[0].r, 96.5, 'середина серой полосы (88 + 8.5)');
    assert.strictEqual(grey[0].width, 17, 'ширина серой полосы 17');
    const top = arcs.find(a => a.color === '#645007');
    const bottom = arcs.find(a => a.color === '#3366CC');
    assert.ok(top, 'верхняя половина — цвет под курсором');
    assert.ok(bottom, 'нижняя половина — текущий цвет перед забором');
    assert.strictEqual(top.r, 79.5, 'середина цветной полосы (71 + 8.5)');
    assert.strictEqual(top.width, 17, 'ширина цветной полосы 17');
    assert.ok(Math.abs(top.a0 - Math.PI) < 1e-9 && Math.abs(top.a1 - Math.PI * 2) < 1e-9,
        'верхняя половина — дуга PI..2PI');
    assert.strictEqual(bottom.a0, 0);
    assert.ok(Math.abs(bottom.a1 - Math.PI) < 1e-9, 'нижняя половина — дуга 0..PI');
    const hairlines = arcs.filter(a => a.color === 'rgba(0, 0, 0, .63)' || a.color === 'rgba(255, 255, 255, .63)');
    assert.strictEqual(hairlines.length, 4, 'четыре контурные линии: снаружи и внутри');
    assert.strictEqual(hairlines.filter(a => a.color === 'rgba(0, 0, 0, .63)').length, 2);
    assert.strictEqual(hairlines.filter(a => a.color === 'rgba(255, 255, 255, .63)').length, 2);
    assert.ok(hairlines.every(a => a.width === 1), 'контуры в 1 px');

    // Смена текущего цвета меняет нижнюю половину, верх остаётся за пикселем.
    arcs.length = 0;
    local.state.stroke = '#ef4444';
    api.updateColorLoupe({}, { x: 50, y: 40 });
    assert.ok(arcs.some(a => a.color === '#EF4444' && Math.abs(a.a1 - Math.PI) < 1e-9), 'низ — новый текущий цвет');
    assert.ok(arcs.some(a => a.color === '#645007' && Math.abs(a.a0 - Math.PI) < 1e-9), 'верх — цвет под курсором');

    // Край сцены: кольцо остаётся на курсоре, а HEX не вылезает за сцену.
    arcs.length = 0;
    api.updateColorLoupe({}, { x: 590, y: 390 });
    const edgeLeft = parseFloat(loupe.style.left);
    const edgeTop = parseFloat(loupe.style.top);
    assert.strictEqual(edgeLeft, 478, 'кольцо по-прежнему центрировано на курсоре');
    assert.strictEqual(edgeTop, 278);
    const labelLeft = parseFloat(label.style.left);
    const labelTop = parseFloat(label.style.top);
    assert.ok(edgeLeft + labelLeft >= 6 && edgeLeft + labelLeft + 60 <= 600 - 6,
        'HEX прижат к правому краю сцены: ' + (edgeLeft + labelLeft));
    assert.strictEqual(edgeTop + labelTop, 256, 'HEX над кольцом, когда снизу нет места');

    // Если пиксель не читается, верхняя половина берёт текущий цвет, кольцо не падает.
    const brokenCtx = { getImageData() { throw new Error('tainted'); } };
    local.ctx = brokenCtx;
    local.state.tool = 'eyedropper';
    assert.strictEqual(api.syncColorLoupe({ x: 50, y: 40 }), undefined);
    assert.strictEqual(loupe.hidden, false, 'кольцо остаётся видимым');
    const fallbackBottom = arcs.some(a => a.color === '#EF4444');
    assert.ok(fallbackBottom, 'нижняя половина рисуется текущим цветом');
    local.ctx = mainCtx;

    // Кольцо только у «Пипетки» — у «Кисти» и «Кривой» его нет.
    local.state.tool = 'pen';
    api.updateColorLoupe({}, { x: 50, y: 40 });
    assert.strictEqual(loupe.hidden, true, 'у «Кисти» кольца нет');
    local.state.tool = 'curve';
    api.updateColorLoupe({}, { x: 50, y: 40 });
    assert.strictEqual(loupe.hidden, true, 'у «Кривой» кольца нет');
    // Точка запоминается и у других инструментов: переключение на «Пипетку» сразу показывает кольцо.
    local.state.tool = 'eyedropper';
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, false, 'переключение на «Пипетку» показывает кольцо под курсором');
    local.state.panning = true;
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, true, 'во время панорамы кольцо скрыто');
    local.state.panning = false;
    local.spacePanDown = true;
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, true, 'при Space-панораме кольцо скрыто');
    local.spacePanDown = false;
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, false, 'после отпускания Space кольцо возвращается');
    api.hideColorLoupe();
    assert.strictEqual(loupe.hidden, true);
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, false, 'скрытие без сброса точки не забывает курсор');
    api.hideColorLoupe(true);
    api.syncColorLoupe();
    assert.strictEqual(loupe.hidden, true, 'без точки указателя кольцо не показывается');
});

test('курсор холста не ломает режим панорамы (Space + ЛКМ)', () => {
    assert.ok(/\.canvas-stage\.is-pan-ready #canvas \{ cursor: grab !important; \}/.test(appCss),
        'grab важнее инлайнового курсора');
    assert.ok(/\.canvas-stage\.is-panning #canvas \{ cursor: grabbing !important; \}/.test(appCss),
        'grabbing важнее инлайнового курсора');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
