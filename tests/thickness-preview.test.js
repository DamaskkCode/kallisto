/*
 * Превью толщины в меню «Товщина» — одна визуальная концепция.
 *
 * Пользователь заметил, что ряд распадался на три разных формы: тонкие
 * значения рисовались SVG-линиями (на 1–2 px читались как прямоугольники),
 * средние — скруглёнными, а крупные — овалами. Теперь у всех 11 пресетов
 * одна форма: горизонтальная капсула с круглыми торцами, меняется только
 * высота. Цвет тот же в обеих темах.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(ROOT, 'app.css'), 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (error) { failed++; console.log('  ✗ ' + name + '\n      ' + error.message); }
}

function presetsBlock() {
    const start = indexHtml.indexOf('<div class="thickness-presets">');
    assert.ok(start > 0, 'блок пресетов найден');
    const end = indexHtml.indexOf('</div>', indexHtml.indexOf('data-size="50"', start));
    return indexHtml.slice(start, end + 6);
}

test('все пресеты рисуются одной формой .thickness-pill', () => {
    const block = presetsBlock();
    assert.strictEqual((block.match(/class="thickness-pill"/g) || []).length, 11,
        'у всех 11 пресетов капсула');
    assert.ok(!/<svg\b/.test(block), 'SVG-линий в пресетах больше нет');
    assert.ok(!/thickness-option[^>]*>\s*<span>[^<]+<\/span>\s*<span class="thickness-pill"/.test(block),
        'превью не спрятано в span, который ломает ширину');
});

test('высота пресетов растёт ровным шагом', () => {
    const block = presetsBlock();
    const heights = [...block.matchAll(/class="thickness-pill" style="height: (\d+)px;"/g)]
        .map(m => Number(m[1]));
    assert.deepStrictEqual(heights, [2, 3, 4, 5, 6, 7, 9, 11, 13, 15, 17],
        'высоты идут по возрастанию без скачков');
    for (let i = 1; i < heights.length; i += 1) {
        const step = heights[i] - heights[i - 1];
        assert.ok(step >= 1 && step <= 2, 'шаг между соседями ' + step + ' px');
    }
    assert.ok(heights[heights.length - 1] <= 17, 'самый толстый превью не превращается в овал');
});

test('капсула: круглая, фиксированной ширины, цвет из темы', () => {
    const start = appCss.indexOf('.thickness-pill {');
    assert.ok(start > 0, 'правило .thickness-pill есть');
    const block = appCss.slice(start, start + 400);
    assert.ok(/border-radius:\s*999px/.test(block), 'торцы круглые у всех высот');
    assert.ok(/width:\s*46px/.test(block), 'длина превью одинаковая');
    assert.ok(/background:\s*var\(--dim\)/.test(block), 'цвет полосы — как у номера');
    assert.ok(/flex:\s*0 0 auto/.test(block), 'капсула не сжимается в узкой строке');
    const active = appCss.indexOf('.thickness-option.active .thickness-pill');
    assert.ok(active > 0 && /background:\s*var\(--accent\)/.test(appCss.slice(active, active + 120)),
        'активный пресет — акцентный');
});

test('в светлой теме превью не перекрашивается отдельно', () => {
    assert.ok(!/html\[data-theme="light"\] \.thickness-pill/.test(appCss),
        'нет отдельного цвета для светлой темы — шкала одинаковая');
    assert.ok(!/\.thickness-option svg/.test(appCss), 'старые правила для SVG-превью удалены');
});

console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
process.exit(failed ? 1 : 0);
