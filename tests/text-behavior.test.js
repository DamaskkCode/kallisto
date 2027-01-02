/*
 * Поведение текстового блока: ширина рамки, рост вправо при наборе, ресайз.
 *
 * Модель:
 *   autoWidth: true  — «ширина за текстом»: рамка щільно облягає вміст,
 *                       перенос вимкнено, блок росте вправо (як у Miro);
 *   autoWidth: false — фіксована ширина: текст переноситься по словам,
 *                       висота завжди автоматична.
 *
 * Тесты берут настоящие функции из app.js (вырезаются по имени и выполняются
 * в vm с подменёнными зависимостями), поэтому проверяют реальный код,
 * а не его копию. Плюс «source guards» — сверка важных мест исходника.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

// ---------- Вырезаем функции из app.js ----------

/** Исходник функции из app.js по имени (со скобками, без тела-дублей). */
function extractFunction(name) {
    const marker = `function ${name}(`;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена в app.js`);
    // Ищем закрывающую скобку функции, считая вложенные скобки.
    let depth = 0;
    let started = false;
    let quote = '';
    for (let index = start; index < appSource.length; index++) {
        const char = appSource[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '/' && appSource[index + 1] === '/') {
            while (index < appSource.length && appSource[index] !== '\n') index++;
            continue;
        }
        if (char === '{') { depth++; started = true; continue; }
        if (char === '}') {
            depth--;
            if (started && depth === 0) return appSource.slice(start, index + 1);
        }
    }
    throw new Error(`Не удалось разобрать тело функции ${name}`);
}

// ---------- Sandbox: настоящий код + подменённые зависимости ----------

const sandbox = {
    console,
    Math, JSON, Number, String, Boolean, Array, Object, Set, Map, Date,
    Infinity, NaN, isFinite, isNaN, parseFloat, parseInt, structuredClone
};
sandbox.global = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);

// Зависимости, которые в реальном app.js идут от canvas/состояния.
sandbox.ctx = {
    save() {}, restore() {}, font: '',
    measureText(text) {
        return { width: String(text).length * 16, actualBoundingBoxAscent: 20, actualBoundingBoxDescent: 6 };
    }
};
sandbox.invalidateObjectBounds = () => {};
sandbox.textEmojiMetrics = () => ({ side: 16 });
sandbox.textFontFamily = (object) => (object?.handwriting ? 'Propysy' : (object?.font || 'Times New Roman'));
sandbox.cssFontFamily = (family) => (family.includes('"') ? family : `"${family}"`);
sandbox.textCssFont = (object, size) => `${size}px ${sandbox.cssFontFamily(sandbox.textFontFamily(object))}`;
sandbox.splitWordForWidth = () => null;
/** Ширина строки: половина кегля на символ — как у настоящего measureText. */
sandbox.textRenderSize = (object, size) => Math.max(1, Number(size != null ? size : object?.size) || 16);
sandbox.measureRichLine = (text, object) => String(text || '').length * ((Number(object?.size) || 32) / 2);
/** Раскладка текста: рядки из wrapTextLines + ширины из measureRichLine. */
sandbox.textLayout = (object) => {
    const lines = sandbox.wrapTextLines(object);
    const cell = { side: 16 };
    const lineWidths = lines.map(line => sandbox.measureRichLine(line, object, cell));
    const lineInkBoxes = typeof sandbox.measureRichLineInk === 'function'
        ? lines.map(line => sandbox.measureRichLineInk(line, object, cell))
        : undefined;
    const lineHeight = 32;
    return {
        key: 'test', lines, lineWidths, lineInkBoxes, lineEmoji: [], lineInk: [], cell,
        lineHeight, topPad: 0, baselineOffset: 0,
        contentHeight: Math.max(1, lines.length * lineHeight),
        inkOverhang: 0
    };
};

const EXPORTED = [
    'textAutoWidth', 'textWidthAnchor', 'setTextObjectWidth', 'fitTextObjectToContent',
    'naturalTextWidth', 'textMinimumWidth', 'wrapTextLines', 'resizeTextObject',
    'fitTextObjectWidth', 'clampTextObjectWidth',
    'textContentBounds', 'textFrameBounds',
    'objectBounds', 'objectCenter', 'objectLocalBounds', 'rotatePoint', 'toObjectSpace'
];
const script = EXPORTED.map(extractFunction).join('\n\n');
vm.runInContext(script + '\nthis.__api = { ' + EXPORTED.join(', ') + ' };', sandbox);
const api = sandbox.__api;

/** Текстовый блок для тестов. */
function makeText(overrides = {}) {
    return Object.assign({
        id: 'text-1', type: 'text', text: 'Hello world', x: 100, y: 50,
        width: 200, height: 0, size: 32, align: 'left', rotation: 0,
        autoWidth: true, hyphenate: false
    }, overrides);
}

// ---------- Режим ширины ----------

test('textAutoWidth: явный режим важнее высоты', () => {
    assert.strictEqual(api.textAutoWidth(makeText({ autoWidth: true, height: 40 })), true);
    assert.strictEqual(api.textAutoWidth(makeText({ autoWidth: false, height: 0 })), false);
});

test('textAutoWidth: старый блок без флага — по высоте', () => {
    const legacy = makeText({ height: 0 });
    delete legacy.autoWidth;
    assert.strictEqual(api.textAutoWidth(legacy), true);
    legacy.height = 40;
    assert.strictEqual(api.textAutoWidth(legacy), false);
});

// ---------- Якорь выравнивания ----------

test('setTextObjectWidth: левое выравнивание не двигает текст', () => {
    const object = makeText({ align: 'left', width: 200 });
    api.setTextObjectWidth(object, 150);
    assert.strictEqual(object.width, 150);
    assert.strictEqual(object.x, 100);
});

test('setTextObjectWidth: центр и правый край держат якорь', () => {
    const center = makeText({ align: 'center', width: 200 });
    api.setTextObjectWidth(center, 100);
    assert.strictEqual(center.width, 100);
    assert.strictEqual(center.x, 150, 'центр рамки должен остаться на месте');

    const right = makeText({ align: 'right', width: 200 });
    api.setTextObjectWidth(right, 100);
    assert.strictEqual(right.width, 100);
    assert.strictEqual(right.x, 200, 'правый край рамки должен остаться на месте');
});

// ---------- Ширина по содержимому ----------

test('fitTextObjectToContent: рамка облягает текст (без переносов)', () => {
    const object = makeText({ text: 'Hello world', width: 400 });
    const changed = api.fitTextObjectToContent(object);
    assert.ok(changed, 'ширина должна измениться');
    // 11 символов × 16 px = 176 + небольшой запас.
    assert.ok(object.width > 176 && object.width <= 190, 'ширина должна соответствовать тексту: ' + object.width);
    assert.strictEqual(object.x, 100, 'текст не должен сдвинуться');
});

test('fitTextObjectToContent: в фиксированном режиме ширина не меняется', () => {
    const object = makeText({ autoWidth: false, width: 300 });
    const changed = api.fitTextObjectToContent(object);
    assert.strictEqual(changed, false);
    assert.strictEqual(object.width, 300);
});

test('wrapTextLines: в режиме «по тексту» перенос выключен', () => {
    const object = makeText({ text: 'one two three four five six seven', width: 100 });
    const lines = api.wrapTextLines(object);
    assert.strictEqual(lines.length, 1, 'строка не должна переноситься');
});

test('wrapTextLines: в фиксированном режиме текст переносится по словам', () => {
    const object = makeText({ text: 'one two three four five six seven', width: 100, autoWidth: false });
    const lines = api.wrapTextLines(object);
    assert.ok(lines.length > 1, 'текст должен перенестись');
    assert.ok(lines.every(line => line.length <= 100 / 16 + 1), 'рядки не должны выходить за рамку');
});

// ---------- Ресайз ----------

test('resizeTextObject: боковая ручка меняет ширину и не двигает блок', () => {
    const original = makeText({ width: 200 });
    const object = makeText({ width: 200 });
    // Тянем правый край влево на 50 px.
    api.resizeTextObject(object, original, { x: 250, y: 50 }, undefined, 'right');
    assert.strictEqual(object.width, 150, 'ширина должна уменьшиться');
    assert.strictEqual(object.x, 100, 'левая межа не должна сдвинуться');
    assert.strictEqual(object.y, 50, 'блок не должен двигаться по вертикали');
    assert.strictEqual(object.height, 0, 'высота остаётся автоматической');
    assert.strictEqual(object.autoWidth, false, 'ручная ширина включает перенос по словам');
});

test('resizeTextObject: левая ручка держит правый край', () => {
    const original = makeText({ width: 200 });
    const object = makeText({ width: 200 });
    api.resizeTextObject(object, original, { x: 150, y: 50 }, undefined, 'left');
    assert.strictEqual(object.width, 150);
    assert.strictEqual(object.x + object.width, 300, 'правый край рамки должен остаться на месте');
});

test('resizeTextObject: угол масштабирует кегль, а не двигает блок', () => {
    const original = makeText({ width: 200 });
    const object = makeText({ width: 200 });
    const bounds = api.objectBounds(original);
    const anchor = { x: bounds.x, y: bounds.y };
    const diagonal = Math.hypot(bounds.width, bounds.height);
    // Тянем угол так, чтобы диагональ выросла вдвое.
    const scale = 2;
    api.resizeTextObject(object, original, {
        x: anchor.x + diagonal * scale,
        y: anchor.y
    }, 2);
    assert.strictEqual(object.size, 64, 'кегль должен вырасти вдвое');
    assert.strictEqual(object.x, 100, 'левая межа не должна сдвинуться');
    assert.strictEqual(object.y, 50, 'блок не должен двигаться по вертикали');
    assert.strictEqual(object.height, 0, 'высота остаётся автоматической');
    assert.ok(object.width > 200, 'рамка должна вырасти вместе с текстом');
});

test('resizeTextObject: в фиксированном режиме угол масштабирует ширину', () => {
    const original = makeText({ width: 200, autoWidth: false });
    const object = makeText({ width: 200, autoWidth: false });
    const bounds = api.objectBounds(original);
    const diagonal = Math.hypot(bounds.width, bounds.height);
    api.resizeTextObject(object, original, { x: bounds.x + diagonal * 2, y: bounds.y }, 2);
    assert.strictEqual(object.size, 64);
    assert.strictEqual(object.x, 100);
    assert.ok(object.width > 380 && object.width <= 420, 'ширина должна вырасти вдвое: ' + object.width);
});

test('objectBounds тексту облягає видимі чорнила, а не розкладковий блок', () => {
    const previousLayout = sandbox.textLayout;
    const inkLayout = {
        key: 'ink', lines: ['mno'], lineWidths: [88],
        lineInkBoxes: [{ width: 88, minX: -5, maxX: 80.87, inkWidth: 85.87 }],
        lineEmoji: [false], lineInk: [{ ascent: 19, descent: 0 }], cell: { side: 16 },
        lineHeight: 82.9, topPad: 26, baselineOffset: 16.64,
        contentHeight: 42.64, inkOverhang: 0
    };
    const emptyLayout = {
        ...inkLayout, key: 'empty', lines: [''], lineWidths: [0],
        lineInkBoxes: [{ width: 0, minX: 0, maxX: 0, inkWidth: 0 }],
        lineInk: [{ ascent: 0, descent: 0 }], contentHeight: 108.9
    };
    sandbox.textLayout = object => (object.text ? inkLayout : emptyLayout);
    try {
        const object = makeText({ text: 'mno', x: 100, y: 50, width: 88, height: 0, size: 26 });
        const bounds = api.objectBounds(object);
        assert(Math.abs(bounds.x - 100) < 1e-6, 'x по чорнилах: ' + bounds.x);
        assert(Math.abs(bounds.y - (50 + 26 + 16.64 - 19)) < 1e-6, 'y по чорнилах: ' + bounds.y);
        assert(Math.abs(bounds.width - 85.87) < 1e-6, 'width по чорнилах: ' + bounds.width);
        assert(Math.abs(bounds.height - 19) < 1e-6, 'height по чорнилах: ' + bounds.height);
        const center = api.objectCenter(object);
        assert(Math.abs(center.x - (bounds.x + bounds.width / 2)) < 1e-6
            && Math.abs(center.y - (bounds.y + bounds.height / 2)) < 1e-6,
            'центр обертання збігається з центром чорнил');
        const empty = makeText({ text: '', x: 100, y: 50, width: 88, height: 0, size: 26 });
        const fallback = api.objectBounds(empty);
        assert(fallback && fallback.x === 100 && fallback.y === 50
            && Math.abs(fallback.height - 108.9) < 1e-6,
            'порожній текст має запасну розкладкову рамку: ' + JSON.stringify(fallback));
    } finally {
        sandbox.textLayout = previousLayout;
    }
});

test('редактор: базова лінія міряється валідним стеком шрифтів, каретка в межах рамки', () => {
    const baseline = extractFunction('cssFirstBaselineOffset');
    assert(baseline.includes('cssFontFamily(fontFamily)'),
        'cssFirstBaselineOffset повинен використовувати cssFontFamily для стеків із лапками');
    const editor = extractFunction('updateInlineTextEditor');
    assert(editor.includes('const editorLineHeight'), 'редактор має окремий рядковий крок');
    assert(editor.includes('Math.min(step, fontSize)'),
        'однорядковий редактор стискає line-height до кегля');
    assert(editor.includes('objectCenter(object)'), 'редактор обертається навколо центра чорнил');
    const family = extractFunction('textEditorFontFamily');
    assert(family.includes('"Propysy Edit"') && family.includes('"Marck Script Edit"'),
        'рукописний редактор використовує шрифт із нормальними метриками каретки');
    assert(/@font-face\s*\{[^}]*font-family:\s*"Propysy Edit"[^}]*ascent-override:\s*80%/.test(appCss),
        'в app.css є @font-face "Propysy Edit" з ascent-override');
});

test('ink-метрики: рамка, перенос і мінімальна ширина рахуються по видимому чорнилу', () => {
    const hadInk = Object.prototype.hasOwnProperty.call(sandbox, 'measureRichLineInk');
    const previousInk = sandbox.measureRichLineInk;
    sandbox.measureRichLineInk = (text, object) => {
        const advance = String(text || '').length * ((Number(object?.size) || 32) / 2);
        return { width: advance, minX: -8, maxX: advance + 4, inkWidth: advance + 12 };
    };
    try {
        const auto = makeText({ text: 'рука', width: 70, autoWidth: true });
        assert.strictEqual(api.naturalTextWidth(auto), 76, 'натуральна ширина — по чорнилах, а не advance');
        assert.ok(api.fitTextObjectWidth(auto), 'рамка розширюється під виступи гліфів');
        assert.ok(auto.width >= 78, 'ширина покриває чорнила: ' + auto.width);
        const fixed = makeText({ text: 'one two three', width: 118, autoWidth: false, hyphenate: false });
        assert.strictEqual(Array.from(api.wrapTextLines(fixed)).join('|'), 'one|two|three',
            'рядок, у який чорнила не влазять, не повинен лишатися цілим');
        const narrow = makeText({ text: 'рука', width: 50, autoWidth: false });
        assert.ok(api.clampTextObjectWidth(narrow), 'рамка не вужча за найширше слово');
        assert.ok(narrow.width >= 78, 'clamp рахується по чорнилах: ' + narrow.width);
    } finally {
        if (hadInk) sandbox.measureRichLineInk = previousInk;
        else delete sandbox.measureRichLineInk;
    }
});

// ---------- Source guards ----------

test('CSS: у редактора текста нет минимальной ширины 120px', () => {
    const block = appCss.match(/\.canvas-text-editor\s*\{[^}]*\}/);
    assert.ok(block, 'блок .canvas-text-editor найден в app.css');
    assert.ok(!/min-width:\s*120px/.test(block[0]), 'min-width:120px ломает совпадение с canvas');
});

test('редактор рисуется ровно по ширине блока', () => {
    assert.ok(appSource.includes('editor.style.width = `${Math.max(1, (object.width || 240) * zoom)}px`;'),
        'ширина редактора должна совпадать с шириной рамки блока');
    assert.ok(appSource.includes("editor.style.whiteSpace = textAutoWidth(object) ? 'pre' : 'pre-wrap';"),
        'перенос в редакере должен совпадать с режимом блока');
});

test('набор текста подгоняет ширину рамки под содержимое', () => {
    assert.ok(appSource.includes('fitTextObjectToContent(object);'), 'input-обработчик должен подгонять ширину');
    assert.ok(appSource.includes('clampTextObjectWidth(object);'), 'input-обработчик держит минимальную ширину');
    assert.ok(!appSource.includes('growTextObjectWidth('), 'старый рост ширины под самое длинное слово удалён');
});

test('текст измеряется по чорнилах (actualBoundingBoxLeft/Right)', () => {
    assert.ok(/function measureRichLineInk\(/.test(appSource), 'есть ink-измеритель строки');
    assert.ok(appSource.includes('actualBoundingBoxLeft') && appSource.includes('actualBoundingBoxRight'),
        'используются реальные границы чорнил');
    assert.ok(appSource.includes('lineInkBoxes'), 'раскладка хранит ink-боксы рядков');
});

test('у текста есть боковые ручки ресайза', () => {
    assert.ok(appSource.includes("{ edge: 'right', x: bounds.x + bounds.width + pad, y: midY }"),
        'нужна ручка правого края');
    assert.ok(appSource.includes("{ edge: 'left', x: bounds.x - pad, y: midY }"),
        'нужна ручка левого края');
    assert.ok(appSource.includes('resizeTextObject(object, original, worldPoint, corner, edge);'),
        'ресайз текста должен идти через resizeTextObject');
});

test('в панели текста есть переключатель «по тексту»', () => {
    assert.ok(indexHtml.includes('id="object-text-auto-width"'), 'переключатель ширины есть в index.html');
    assert.ok(appSource.includes("selected.autoWidth = textAutoWidthToggle.checked;"),
        'переключатель должен менять режим блока');
});

console.log(`\n  текстовый блок: ${passed} успешно, ${failed} провалено`);
if (failed) process.exit(1);
