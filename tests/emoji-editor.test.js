/*
 * Эмодзи в inline-редакторе текста и в каталоге.
 *
 * Баг, который фиксируем: при входе в правку текстового блока DOM печатал
 * системный глиф (Segoe UI Emoji), а холст — картинку Apple; смайлик «менял
 * вид» во время набора и «становился правильным» только после выхода.
 *
 * Модель починки:
 *   1. Каталог и превью Current кладут загруженные PNG в кеш WBEmoji
 *      (register()), поэтому установленный смайлик рисуется картинкой сразу.
 *   2. В редакторе каждый эмодзи-символ заменяется картинкой Apple
 *      (syncTextEditorEmoji), каретка сохраняется в «простых» координатах,
 *      а чтение текста (textEditorPlainText) возвращает символы обратно.
 *
 * Тесты берут настоящие функции из app.js (вырезаются по имени и выполняются
 * в vm с фейковым DOM), плюс source guards. Поведение emoji.js проверяется
 * отдельным vm-прогоном с фейковым Image.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');
const emojiSource = fs.readFileSync(path.join(ROOT, 'emoji.js'), 'utf8');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }

// ---------- Вырезаем функции из app.js ----------

/** Исходник функции из app.js по имени (со скобками, без тела-дублей). */
function extractFunction(name) {
    const marker = `function ${name}(`;
    const start = appSource.indexOf(marker);
    assert.ok(start >= 0, `Функция ${name} не найдена в app.js`);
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

// ---------- Фейковый DOM (минимум, нужный вырезанным функциям) ----------

const nodeMethods = {
    replaceWith(newChild) { if (this.parentNode) this.parentNode.replaceChild(newChild, this); },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    removeChild(child) {
        const index = this.childNodes.indexOf(child);
        if (index >= 0) { this.childNodes.splice(index, 1); child.parentNode = null; }
        return child;
    },
    contains(node) {
        for (let current = node; current; current = current.parentNode) if (current === this) return true;
        return false;
    },
    append(child) { this.insertBefore(child, null); },
    insertBefore(child, ref) {
        if (child.nodeType === 11) {
            for (const grandchild of [...child.childNodes]) this.insertBefore(grandchild, ref);
            child.childNodes.length = 0;
            return;
        }
        if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
        const index = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
        child.parentNode = this;
        this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, child);
    },
    replaceChild(newChild, oldChild) {
        const index = this.childNodes.indexOf(oldChild);
        if (index < 0) throw new Error('replaceChild: узла нет среди детей');
        if (newChild.nodeType === 11) {
            const kids = [...newChild.childNodes];
            newChild.childNodes.length = 0;
            this.childNodes.splice(index, 1, ...kids);
            for (const kid of kids) kid.parentNode = this;
        } else {
            oldChild.parentNode = null;
            this.childNodes[index] = newChild;
            newChild.parentNode = this;
        }
        return oldChild;
    }
};

function baseNode(nodeType) {
    return Object.assign(Object.create(nodeMethods), { nodeType, childNodes: [], parentNode: null });
}

function makeText(data) {
    const node = baseNode(3);
    node.data = String(data);
    return node;
}

function makeElement(tagName) {
    const node = baseNode(1);
    node.tagName = String(tagName).toUpperCase();
    node.dataset = {};
    node.style = {};
    node.listeners = {};
    node.className = '';
    node.alt = '';
    node.src = '';
    node.draggable = false;
    node.decoding = '';
    node.hidden = false;
    node.addEventListener = (type, fn) => { (node.listeners[type] ||= []).push(fn); };
    node.dispatch = (type, event) => {
        for (const fn of [...(node.listeners[type] || [])]) fn(event || { type });
    };
    Object.defineProperty(node, 'innerText', {
        get() {
            let out = '';
            const walk = parent => {
                for (const child of parent.childNodes) {
                    if (child.nodeType === 3) out += child.data;
                    else if (child.nodeType === 1 && child.tagName === 'BR') out += '\n';
                    else if (child.nodeType === 1) walk(child);
                }
            };
            walk(node);
            return out;
        }
    });
    Object.defineProperty(node, 'textContent', {
        get() {
            let out = '';
            const walk = parent => {
                for (const child of parent.childNodes) {
                    if (child.nodeType === 3) out += child.data;
                    else if (child.nodeType === 1) walk(child);
                }
            };
            walk(node);
            return out;
        },
        set(value) {
            node.childNodes.length = 0;
            if (value !== '') {
                const holder = makeText(value);
                holder.parentNode = node;
                node.childNodes.push(holder);
            }
        }
    });
    node.querySelectorAll = selector => {
        const out = [];
        const walk = parent => {
            for (const child of parent.childNodes) {
                if (child.nodeType !== 1) continue;
                if (selector === 'img[data-emoji]' && child.tagName === 'IMG' && child.dataset.emoji != null) out.push(child);
                walk(child);
            }
        };
        walk(node);
        return out;
    };
    return node;
}

function makeFragment() {
    return baseNode(11);
}

function makeTreeWalker(root) {
    const nodes = [];
    const walk = parent => {
        for (const child of parent.childNodes) {
            if (child.nodeType === 3) nodes.push(child);
            else if (child.nodeType === 1) walk(child);
        }
    };
    walk(root);
    let index = -1;
    return { nextNode() { index++; return index < nodes.length ? nodes[index] : null; } };
}

function makeRange() {
    const range = {
        startContainer: null, startOffset: 0, endContainer: null, endOffset: 0, collapsed: false,
        setStart(node, offset) {
            range.startContainer = node;
            range.startOffset = offset == null ? 0 : offset;
            range.endContainer = node;
            range.endOffset = range.startOffset;
        },
        setStartBefore(node) {
            const parent = node.parentNode;
            range.setStart(parent, parent ? parent.childNodes.indexOf(node) : 0);
        },
        setStartAfter(node) {
            const parent = node.parentNode;
            range.setStart(parent, parent ? parent.childNodes.indexOf(node) + 1 : 0);
        },
        setEnd(node, offset) { range.endContainer = node; range.endOffset = offset == null ? 0 : offset; },
        collapse(toStart = true) {
            range.collapsed = true;
            if (!toStart) {
                range.startContainer = range.endContainer;
                range.startOffset = range.endOffset;
            }
        },
        selectNodeContents(node) {
            range.startContainer = node;
            range.startOffset = 0;
            range.endContainer = node;
            range.endOffset = node.childNodes.length;
        }
    };
    return range;
}

const fakeSelection = {
    rangeCount: 0, focusNode: null, focusOffset: 0, ranges: [],
    removeAllRanges() { fakeSelection.ranges.length = 0; fakeSelection.rangeCount = 0; },
    addRange(range) {
        fakeSelection.ranges.push(range);
        fakeSelection.rangeCount = fakeSelection.ranges.length;
        fakeSelection.focusNode = range.startContainer;
        fakeSelection.focusOffset = range.startOffset;
    },
    getRangeAt(index) { return fakeSelection.ranges[index] || null; },
    set(focusNode, focusOffset) {
        fakeSelection.focusNode = focusNode;
        fakeSelection.focusOffset = focusOffset;
        fakeSelection.rangeCount = 1;
    },
    reset() {
        fakeSelection.ranges.length = 0;
        fakeSelection.rangeCount = 0;
        fakeSelection.focusNode = null;
        fakeSelection.focusOffset = 0;
    }
};

const fakeDocument = {
    createTextNode: makeText,
    createElement: makeElement,
    createDocumentFragment: makeFragment,
    createTreeWalker: makeTreeWalker,
    createRange: makeRange
};

// ---------- Sandbox: настоящий код app.js + фейковый DOM ----------

let editorEl = null;

const sandbox = {
    console, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, Date, Promise,
    Infinity, NaN, isFinite, isNaN, parseFloat, parseInt,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_FRAGMENT_NODE: 11 },
    NodeFilter: { SHOW_TEXT: 4 },
    document: fakeDocument,
    getSelection: () => fakeSelection,
    $: selector => (selector === '#text-editor' ? editorEl : null),
    state: { textEdit: null },
    WBEmoji: null
};
sandbox.window = sandbox;
vm.createContext(sandbox);

const EXPORTED = [
    'editorNodePlainLength', 'editorCaretPlainOffset', 'editorSetCaretFromPlainOffset',
    'textEditorPlainText', 'createEditorEmojiImage', 'syncTextEditorEmoji'
];
vm.runInContext(
    EXPORTED.map(extractFunction).join('\n\n') +
    '\nthis.__api = { ' + EXPORTED.join(', ') + ' };',
    sandbox
);
const api = sandbox.__api;

/** Ставит редактор и состояние правки; возвращает элемент. */
function openEditor(content, emojiStub) {
    editorEl = makeElement('DIV');
    editorEl.textContent = content;
    sandbox.state.textEdit = { id: 'text-1' };
    sandbox.WBEmoji = emojiStub || makeEmojiStub();
    fakeSelection.reset();
    return editorEl;
}

/** Заглушка WBEmoji: упрощённая сегментация по кодовым точкам. */
function makeEmojiStub(cachedEntries = {}) {
    const cache = new Map(Object.entries(cachedEntries));
    const stub = {
        _cache: cache,
        url: emoji => `https://cdn.example/${encodeURIComponent(emoji)}.png`,
        splitGraphemes: text => [...String(text)],
        isEmoji: cluster => {
            try { return /\p{Extended_Pictographic}/u.test(cluster); } catch (error) { return false; }
        },
        get: emoji => (cache.has(emoji) ? cache.get(emoji) : null),
        load: emoji => Promise.resolve(cache.has(emoji) ? cache.get(emoji) : null)
    };
    return stub;
}

const CACHED_SMILE = { src: 'https://cdn.example/1f600.png' };

// ---------- Простая длина узлов и каретка ----------

test('editorNodePlainLength: текст, картинка и <br> считаются по символам', () => {
    assert.strictEqual(api.editorNodePlainLength(makeText('абв')), 3);
    const img = makeElement('IMG');
    assert.strictEqual(api.editorNodePlainLength(img), 1);
    const br = makeElement('BR');
    assert.strictEqual(api.editorNodePlainLength(br), 1);
    const wrapper = makeElement('SPAN');
    wrapper.append(makeText('xy'));
    wrapper.append(makeElement('IMG'));
    assert.strictEqual(api.editorNodePlainLength(wrapper), 3);
});

test('editorCaretPlainOffset: каретка внутри текста и между узлами', () => {
    const editor = openEditor('абв😀гдe', makeEmojiStub({ '😀': CACHED_SMILE }));
    api.syncTextEditorEmoji();
    const [first] = editor.childNodes;
    fakeSelection.set(first, 2);
    assert.strictEqual(api.editorCaretPlainOffset(editor), 2);

    // Каретка в начале второго текстового участка — сразу после картинки.
    const img = editor.querySelectorAll('img[data-emoji]')[0];
    assert.ok(img, 'эмодзи оформлен картинкой');
    fakeSelection.set(editor.childNodes[2], 0);
    assert.strictEqual(api.editorCaretPlainOffset(editor), 4);
});

test('editorCaretPlainOffset: фокус на картинке — 0 до, 1 после', () => {
    const editor = openEditor('абв😀гдe', makeEmojiStub({ '😀': CACHED_SMILE }));
    api.syncTextEditorEmoji();
    const img = editor.querySelectorAll('img[data-emoji]')[0];
    fakeSelection.set(img, 0);
    assert.strictEqual(api.editorCaretPlainOffset(editor), 3, 'до картинки');
    fakeSelection.set(img, 1);
    assert.strictEqual(api.editorCaretPlainOffset(editor), 4, 'после картинки');
});

test('editorCaretPlainOffset: каретка вне редактора — null', () => {
    const editor = openEditor('абв😀гдe');
    fakeSelection.set(makeText('чужой'), 3);
    assert.strictEqual(api.editorCaretPlainOffset(editor), null);
});

test('каретка переживает перестройку DOM: round-trip через sync', () => {
    const editor = openEditor('абв😀гдe', makeEmojiStub({ '😀': CACHED_SMILE }));
    for (const target of [0, 1, 3, 4, 5, 6, 7]) {
        api.editorSetCaretFromPlainOffset(editor, target);
        assert.strictEqual(api.editorCaretPlainOffset(editor), target, `каретка на цели ${target}`);
        api.syncTextEditorEmoji();
        assert.strictEqual(api.editorCaretPlainOffset(editor), target, `каретка пережила sync, цель ${target}`);
        assert.strictEqual(editor.querySelectorAll('img[data-emoji]').length, 1, `картинка на месте, цель ${target}`);
    }
});

// ---------- textEditorPlainText и syncTextEditorEmoji ----------

test('syncTextEditorEmoji: эмодзи становится картинкой Apple из кеша', () => {
    const editor = openEditor('привет 😀 мир', makeEmojiStub({ '😀': CACHED_SMILE }));
    api.syncTextEditorEmoji();
    const kids = editor.childNodes;
    assert.strictEqual(kids.length, 3, 'текст разбит на участки');
    assert.strictEqual(kids[0].nodeType, 3);
    assert.strictEqual(kids[0].data, 'привет ');
    assert.strictEqual(kids[1].nodeType, 1);
    assert.strictEqual(kids[1].tagName, 'IMG');
    assert.strictEqual(kids[1].dataset.emoji, '😀');
    assert.strictEqual(kids[1].src, CACHED_SMILE.src, 'тот же файл, что и в кеше холста');
    assert.strictEqual(kids[1].className, 'canvas-editor-emoji');
    assert.strictEqual(kids[2].data, ' мир');
    // innerText сам по себе не видит картинку — поэтому нужен textEditorPlainText.
    assert.strictEqual(editor.innerText, 'привет  мир');
});

test('textEditorPlainText: картинки снова становятся символами, DOM не ломается', () => {
    const editor = openEditor('привет 😀 мир', makeEmojiStub({ '😀': CACHED_SMILE }));
    api.syncTextEditorEmoji();
    const text = api.textEditorPlainText();
    assert.strictEqual(text, 'привет 😀 мир');
    // После чтения DOM восстановлен: картинка на месте, текст не потерялся.
    assert.strictEqual(editor.querySelectorAll('img[data-emoji]').length, 1);
    assert.strictEqual(editor.childNodes.length, 3);
    assert.strictEqual(api.textEditorPlainText(), 'привет 😀 мир', 'повторное чтение стабильно');
});

test('textEditorPlainText: без картинок — обычный innerText', () => {
    const editor = openEditor('обычный текст');
    assert.strictEqual(api.textEditorPlainText(), 'обычный текст');
});

test('syncTextEditorEmoji: картинка догружается асинхронно и замена происходит', async () => {
    const editor = openEditor('привет 😀 мир', makeEmojiStub());
    const stub = sandbox.WBEmoji;
    let resolveLoad = null;
    stub.load = () => new Promise(resolve => { resolveLoad = resolve; });
    api.syncTextEditorEmoji();
    // Картинки ещё нет — системный глиф.
    assert.strictEqual(editor.querySelectorAll('img[data-emoji]').length, 0);
    assert.ok(editor.innerText.includes('😀'));
    // PNG приехал: кеш обновлён, обещание выполнено.
    stub._cache.set('😀', CACHED_SMILE);
    resolveLoad(CACHED_SMILE);
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(editor.querySelectorAll('img[data-emoji]').length, 1, 'после загрузки — картинка');
    assert.strictEqual(api.textEditorPlainText(), 'привет 😀 мир');
});

test('createEditorEmojiImage: ошибка CDN оставляет системный глиф', () => {
    openEditor('');
    const image = api.createEditorEmojiImage('😀', null);
    assert.strictEqual(image.dataset.emoji, '😀');
    assert.strictEqual(image.src, sandbox.WBEmoji.url('😀'), 'первый кандидат каталога');
    const parent = makeElement('DIV');
    parent.append(image);
    image.dispatch('error');
    assert.strictEqual(image.parentNode, null, 'картинка удалена');
    assert.strictEqual(parent.innerText, '😀', 'остался символ');
});

// ---------- emoji.js: register() и защита от гонки ----------

/** Прогон настоящего emoji.js в vm с фейковым Image (всегда падает при загрузке). */
function makeEmojiSandbox() {
    const imageLog = [];
    class FakeImage {
        constructor() {
            this.onload = null;
            this.onerror = null;
            this.crossOrigin = '';
            this.decoding = '';
            this._src = '';
            imageLog.push(this);
        }
        get src() { return this._src; }
        set src(value) {
            this._src = String(value);
            queueMicrotask(() => { if (this.onerror) this.onerror(); });
        }
    }
    const win = {};
    const context = {
        window: win, Image: FakeImage, Intl, Promise, Map, Set,
        String, Array, Object, RegExp, Number, queueMicrotask
    };
    vm.createContext(context);
    vm.runInContext(emojiSource, context);
    return { wb: win.WBEmoji, imageLog };
}

test('WBEmoji.register: кладёт картинку в кеш и уведомляет подписчика', () => {
    const { wb } = makeEmojiSandbox();
    const calls = [];
    wb.onChange((emoji, image) => calls.push([emoji, image]));
    const image = { tag: 'из каталога' };
    wb.register('😀', image);
    assert.strictEqual(wb.get('😀'), image, 'get находит без загрузки');
    assert.deepStrictEqual(calls, [['😀', image]]);
    wb.register('😀', image);
    assert.strictEqual(calls.length, 1, 'повторная регистрация той же картинки молчит');
    wb.register('😀', null);
    assert.strictEqual(calls.length, 1, 'пустая картинка игнорируется');
});

test('WBEmoji: провал load() не затирает картинку, положенную register()', async () => {
    const { wb, imageLog } = makeEmojiSandbox();
    const pending = wb.load('😀');
    // Пока картинка «качается», каталог успел положить готовую.
    const registered = { tag: 'успел из каталога' };
    wb.register('😀', registered);
    const result = await pending;
    assert.strictEqual(result, registered, 'promise разрешается готовой картинкой');
    assert.strictEqual(wb.get('😀'), registered, 'кеш сохраняет register(), а не null');
    assert.ok(imageLog.length >= 2, 'загрузку действительно пробовали');
});

test('WBEmoji: полный провал load() возвращает null', async () => {
    const { wb } = makeEmojiSandbox();
    const result = await wb.load('😀');
    assert.strictEqual(result, null);
    assert.strictEqual(wb.get('😀'), null);
});

// ---------- Source guards ----------

test('Каталог и превью Current кладут загруженные PNG в кеш WBEmoji', () => {
    assert.ok(appSource.includes('WBEmoji.register(emoji, image)'), 'каталог регистрирует картинку');
    assert.ok(appSource.includes('WBEmoji.register(value, image)'), 'превью Current регистрирует картинку');
    const count = appSource.split("crossOrigin = 'anonymous'").length - 1;
    assert.ok(count >= 2, `crossOrigin нужен каталогу и превью (найдено ${count})`);
});

test('beginTextEdit оформляет эмодзи при открытии редактора', () => {
    assert.ok(extractFunction('beginTextEdit').includes('syncTextEditorEmoji();'),
        'открытие редактора должно immediately превращать символы в картинки');
});

test('Чтение текста редактора учитывает картинки-эмодзи', () => {
    const finish = extractFunction('finishTextEdit');
    assert.ok(finish.includes('textEditorPlainText()'), 'выход из правки читает текст с символами за картинками');
    assert.ok(!finish.includes("$('#text-editor').innerText"), 'innerText больше не используется напрямую');
    assert.ok(appSource.includes('object.text = textEditorPlainText();'), 'input-обработчик читает тот же способ');
    const insert = extractFunction('insertEmojiIntoTextEditor');
    assert.ok(insert.includes('textEditorPlainText()'), 'вставка эмодзи сохраняет текст правильно');
    assert.ok(insert.includes('syncTextEditorEmoji();'), 'вставленный символ сразу становится картинкой');
});

test('IME-композиция не обрывается перестройкой DOM', () => {
    assert.ok(appSource.includes('event.isComposing'), 'во время композиции DOM не трогаем');
    assert.ok(appSource.includes("addEventListener('compositionend'"), 'после композиции дооформляем');
});

test('Картинки эмодзи в редакторе повторяют геометрию холста', () => {
    const block = appCss.match(/\.canvas-editor-emoji\s*\{[^}]*\}/);
    assert.ok(block, 'правило .canvas-editor-emoji найдено в app.css');
    assert.ok(/width:\s*1em/.test(block[0]), 'сторона = em-квадрат (TEXT_EMOJI_SIDE_RATIO)');
    assert.ok(/height:\s*1em/.test(block[0]), 'высота = em-квадрат');
    assert.ok(/margin:\s*0\s+0\.07em/.test(block[0]), 'ячейка шире на 14% (TEXT_EMOJI_ADVANCE_RATIO)');
    assert.ok(/vertical-align:\s*-0\.1em/.test(block[0]), 'низ на 0.1em ниже базовой линии (TEXT_EMOJI_BASELINE_RATIO)');
});

// ---------- Прогон ----------

(async () => {
    for (const [name, fn] of queue) {
        try {
            await fn();
            passed++;
            console.log('  ✓ ' + name);
        } catch (error) {
            failed++;
            console.log('  ✗ ' + name + '\n      ' + (error && error.stack ? error.stack : error));
        }
    }
    console.log(`\n  эмодзи в редакторе: ${passed} успешно, ${failed} провалено`);
    process.exit(failed ? 1 : 0);
})();