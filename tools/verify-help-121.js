/*
 * Перевірка довідки 1.2.1 у справжньому Electron (temp-профіль, дошка чиста):
 *   1. F1 відкриває руководство, картки розділу «Інструменти» живі;
 *   2. демо «Лінії»: справжній виліт групи + гладка Безьє-крива з вузлами;
 *   3. демо «Лінії»: знімок панелі ui-line-* завантажений, рамка панелі на місці;
 *   4. демо «Перо»: штрих зі змінною товщиною, reveal-clip, підказка швидкості;
 *   5. демо «Виділення»: рамка протягування + спільна рамка з 4 ручками 12×12;
 *   6. розділ «Клавіші»: рядок «фіксація розміру фігури» без клавіші («—»,
 *      стан «не призначено») — як у snapshot застосунку;
 *   7. екскурс: крок «Група ліній» наводиться рівно на #line-menu-toggle;
 *   8. жодної невійманої помилки сторінки;
 *   9. знімки демо для візуального огляду (dark + light);
 *  10. після перевірки застосунок чистий: екскурс і діалог зачинені, дошка
 *      лишилася порожньою.
 *
 *   node tools/verify-help-121.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(process.env.TEMP || ROOT, 'kallisto-help-verify');
const PROFILE = path.join(process.env.TEMP || ROOT, 'kallisto-help-verify-profile');

let passed = 0;
let failed = 0;
const problems = [];

function check(name, ok, detail) {
    if (ok) { passed++; console.log('  ✓ ' + name); }
    else { failed++; problems.push(name + (detail ? ': ' + detail : '')); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    fs.rmSync(PROFILE, { recursive: true, force: true });

    const app = await _electron.launch({
        cwd: ROOT,
        args: ['.'],
        env: { ...process.env, KALLISTO_USER_DATA_DIR: PROFILE }
    });
    const page = await app.firstWindow();
    const consoleErrors = [];
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + String(error && error.message || error)));

    await page.waitForLoadState('domcontentloaded');
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
    });
    await page.evaluate(() => { window.location.href = 'index.html'; });
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2200);
    await page.evaluate(() => { window.WBTheme.set('dark'); setLang('uk'); });
    await page.waitForTimeout(600);

    try {
        // 1. F1 открывает руководство; картки розділу інструментів живі.
        await page.keyboard.press('F1');
        await page.waitForTimeout(700);
        let helpOpen = await page.evaluate(() => {
            const dialog = document.getElementById('help-dialog');
            return !!(dialog && dialog.open);
        });
        if (!helpOpen) {
            await page.evaluate(() => window.WBHelp.open());
            await page.waitForTimeout(700);
            helpOpen = await page.evaluate(() => {
                const dialog = document.getElementById('help-dialog');
                return !!(dialog && dialog.open);
            });
        }
        check('F1/кнопка відкриває «Довідку»', helpOpen);
        await page.click('[data-help-section="tools"]');
        await page.waitForTimeout(500);
        const cardsOk = await page.evaluate(() => ['lines', 'pen', 'select'].every((id) =>
            !!document.querySelector('.help-card[data-topic="' + id + '"] .help-demo-overlay')));
        check('картки «Лінії», «Перо», «Виділення» мають живі сцени', cardsOk);
        const connectorDemo = await page.evaluate(() => {
            const card = document.querySelector('.help-card[data-topic="connector"]');
            const overlay = card && card.querySelector('.help-demo-overlay');
            if (!overlay) return null;
            return {
                objects: overlay.querySelectorAll('.demo-object').length,
                ink: !!overlay.querySelector('.demo-ink'),
                pulse: !!overlay.querySelector('.demo-ring'),
                anchors: overlay.querySelectorAll('.demo-anchor').length
            };
        });
        check('картка «З’єднання»: жива сцена авто-якоря (2 фігури, з’єднання, пульс)',
            connectorDemo && connectorDemo.objects === 2 && connectorDemo.ink &&
            connectorDemo.pulse && connectorDemo.anchors === 1,
            connectorDemo ? JSON.stringify(connectorDemo) : 'немає overlay');

        // 2. Демо «Лінії»: smooth bezier + anchors + ring над реальною кнопкою кривой.
        const lineDemo = await page.evaluate(() => {
            const card = document.querySelector('.help-card[data-topic="lines"]');
            const overlay = card && card.querySelector('.help-demo-overlay');
            if (!overlay) return null;
            const path = overlay.querySelector('.demo-line-smooth path.demo-ink');
            const anchors = overlay.querySelectorAll('.demo-anchor');
            const click = overlay.querySelector('.demo-click');
            return {
                hasPath: !!path,
                bezier: path ? (path.getAttribute('d').match(/C/g) || []).length : 0,
                pathLength: path ? path.getAttribute('pathLength') : null,
                anchors: anchors.length,
                clickTransform: click ? click.getAttribute('transform') : null,
                panelFrame: overlay.querySelector('.demo-panel-frame') ?
                    overlay.querySelector('.demo-panel-frame').getAttribute('x') + ',' +
                    overlay.querySelector('.demo-panel-frame').getAttribute('y') : null
            };
        });
        check('демо «Лінії»: крива гладка (3 сегменти C, pathLength=1), 4 вузли',
            lineDemo && lineDemo.hasPath && lineDemo.bezier === 3 && lineDemo.pathLength === '1' && lineDemo.anchors === 4,
            lineDemo ? JSON.stringify(lineDemo) : 'немає overlay');
        // ring: центр кнопки .line-choice[data-tool="curve"] з панелі line (67+99, 347+18) = (166, 365)
        check('демо «Лінії»: кільце наводиться на кнопку «Крива» у виліті (166, 365)',
            lineDemo && lineDemo.clickTransform === 'translate(166 365)',
            lineDemo ? lineDemo.clickTransform : '');
        check('демо «Лінії»: рамка панелі на місці виліту (54, 230)',
            lineDemo && lineDemo.panelFrame === '54,230',
            lineDemo ? lineDemo.panelFrame : '');

        // 3. Знімок реальної панелі ui-line-* завантажений (dark + light).
        const panelImages = await page.evaluate(async () => {
            const card = document.querySelector('.help-card[data-topic="lines"]');
            const images = Array.from(card.querySelectorAll('img.help-ui-panel'));
            images.forEach((image) => { image.loading = 'eager'; });
            await Promise.race([
                Promise.all(images.map((image) => image.complete ? Promise.resolve() : new Promise((resolve) => {
                    image.addEventListener('load', resolve, { once: true });
                    image.addEventListener('error', resolve, { once: true });
                }))),
                new Promise((resolve) => setTimeout(resolve, 5000))
            ]);
            return images.map((image) => ({ src: image.getAttribute('src'), ok: image.complete && image.naturalWidth > 0 }));
        });
        check('знімки панелі ui-line-* (dark+light) завантажені',
            panelImages.length >= 2 && panelImages.every((item) => /ui-line-/.test(item.src) && item.ok),
            JSON.stringify(panelImages));

        // 4. Демо «Перо»: стрічка змінної товщини + clip reveal + підказка.
        const penDemo = await page.evaluate(() => {
            const card = document.querySelector('.help-card[data-topic="pen"]');
            const overlay = card && card.querySelector('.help-demo-overlay');
            if (!overlay) return null;
            const stroke = overlay.querySelector('.demo-pen-stroke');
            const clip = overlay.querySelector('clipPath[id^="demo-pen-clip-"] .demo-pen-reveal');
            const tip = overlay.querySelector('.demo-tooltip text');
            return {
                stroke: stroke ? { closed: /Z$/.test(stroke.getAttribute('d')), segments: (stroke.getAttribute('d').match(/L/g) || []).length } : null,
                clip: !!clip,
                tip: tip ? tip.textContent : null
            };
        });
        check('демо «Перо»: стрічка зі змінною товщиною (замкнена, гладка)',
            penDemo && penDemo.stroke && penDemo.stroke.closed && penDemo.stroke.segments > 60,
            penDemo ? JSON.stringify(penDemo.stroke) : '');
        check('демо «Перо»: reveal-clip анімується зліва направо', penDemo && penDemo.clip);
        check('демо «Перо»: підказка швидкості локалізована',
            penDemo && penDemo.tip === 'повільно → швидко', penDemo ? penDemo.tip : '');
        const penTipFit = await page.evaluate(() => {
            const card = document.querySelector('.help-card[data-topic="pen"]');
            const tip = card && card.querySelector('.help-demo .demo-tooltip');
            if (!tip) return null;
            const rect = tip.querySelector('rect');
            const text = tip.querySelector('text');
            const box = text.getBBox();
            const x = Number(rect.getAttribute('x'));
            const width = Number(rect.getAttribute('width'));
            return {
                covers: box.x >= x && box.x + box.width <= x + width - 10,
                textWidth: Math.round(box.width),
                rectWidth: width
            };
        });
        check('демо «Перо»: заливка підказки прикриває весь текст (getBBox)',
            penTipFit && penTipFit.covers, penTipFit ? JSON.stringify(penTipFit) : 'немає tooltip');

        // 5. Демо «Виділення»: marquee + спільна рамка з 4 квадратними ручками.
        const selectDemo = await page.evaluate(() => {
            const card = document.querySelector('.help-card[data-topic="select"]');
            const overlay = card && card.querySelector('.help-demo-overlay');
            if (!overlay) return null;
            const handles = Array.from(overlay.querySelectorAll('.demo-select-group .demo-sel-handle'));
            return {
                marquee: !!overlay.querySelector('.demo-select-marquee'),
                frame: !!overlay.querySelector('.demo-select-group .demo-sel-frame'),
                handles: handles.length,
                handleSizes: handles.every((handle) => handle.getAttribute('width') === '12' && handle.getAttribute('height') === '12'),
                rotate: !!overlay.querySelector('.demo-select-group .demo-sel-rotate'),
                stem: !!overlay.querySelector('.demo-select-group .demo-sel-stem')
            };
        });
        check('демо «Виділення»: рамка протягування зникає, зʼявляється спільна',
            selectDemo && selectDemo.marquee && selectDemo.frame);
        check('демо «Виділення»: 4 квадратні ручки 12×12 + ручка повороту',
            selectDemo && selectDemo.handles === 4 && selectDemo.handleSizes && selectDemo.rotate && selectDemo.stem,
            selectDemo ? JSON.stringify(selectDemo) : '');

        // 6. Розділ «Клавіші»: рядок фіксації розміру фігури без клавіші.
        await page.click('[data-help-section="keys"]');
        await page.waitForTimeout(500);
        const keysRow = await page.evaluate(() => {
            const rows = Array.from(document.querySelectorAll('.help-shortcut'));
            const row = rows.find((item) => {
                const label = item.querySelector('.help-shortcut-label');
                return label && /Зафіксувати розмір фігури|Lock shape size|Зафиксировать размер фигуры/.test(label.textContent);
            });
            if (!row) return null;
            const state = row.querySelector('.help-shortcut-state');
            const empty = row.querySelector('.help-shortcut-keys kbd.is-empty');
            return {
                state: row.getAttribute('data-state'),
                stateText: state ? state.textContent : null,
                emptyKey: empty ? empty.textContent : null
            };
        });
        check('рядок «фіксація розміру фігури» є в групі «Швидкі налаштування»', !!keysRow);
        check('він без клавіші: «—» і стан «не призначено»',
            keysRow && keysRow.state === 'none' && keysRow.emptyKey === '—' && keysRow.stateText === 'не призначено',
            keysRow ? JSON.stringify(keysRow) : '');
        // «+» між бейджами має стояти рівно по середині висоти ряду: міряємо
        // line-box самого тексту (Range), а не розтягнутий контейнер.
        const plusAlign = await page.evaluate(() => {
            const joins = Array.from(document.querySelectorAll('.help-keys--combo .help-key-join'));
            if (!joins.length) return null;
            const bad = [];
            joins.forEach((join) => {
                const combo = join.closest('.help-keys');
                if (!combo) return;
                const range = document.createRange();
                range.selectNodeContents(join);
                const text = range.getBoundingClientRect();
                const box = combo.getBoundingClientRect();
                const delta = Math.abs((text.top + text.bottom) / 2 - (box.top + box.bottom) / 2);
                if (delta > 2) bad.push(Math.round(delta * 10) / 10);
            });
            return { total: joins.length, bad };
        });
        check('«+» у комбінаціях клавіш віце-центровано відносно бейджів',
            plusAlign && plusAlign.total > 4 && plusAlign.bad.length === 0,
            plusAlign ? JSON.stringify(plusAlign) : 'немає комбінацій');
        await page.locator('.help-shortcuts').first().screenshot({ path: path.join(OUT, 'keys-plus-dark.png') });

        // 7. Екскурс: крок «Група ліній» наводиться на #line-menu-toggle.
        await page.click('[data-help-tour]');
        await page.waitForTimeout(600);
        let tourTitle = '';
        for (let step = 0; step < 6; step++) {
            tourTitle = await page.evaluate(() => {
                const title = document.querySelector('.help-tour-card h3');
                return title ? title.textContent : '';
            });
            if (/Група ліній|Line group|Группа линий/.test(tourTitle)) break;
            await page.click('.help-tour [data-tour-next]');
            await page.waitForTimeout(450);
        }
        check('ехкурс містить крок «Група ліній»', /Група ліній|Line group|Группа линий/.test(tourTitle), tourTitle);
        const tourSpot = await page.evaluate(() => {
            const spot = document.querySelector('.help-tour-spot');
            const target = document.querySelector('#line-menu-toggle');
            if (!spot || !target) return null;
            const a = spot.getBoundingClientRect();
            const b = target.getBoundingClientRect();
            const overlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
                Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
            return { coverage: b.width * b.height ? overlap / (b.width * b.height) : 0 };
        });
        check('підсвітка екскурсу рівно на кнопці групи ліній',
            tourSpot && tourSpot.coverage > 0.85, tourSpot ? JSON.stringify(tourSpot) : '');

        // 9. Знімки демо для огляду: dark, потім light. Анімації заморожено на
        // фазі 65 % циклу — на цій фазі крива намальована, reveal повний,
        // спільна рамка виділення видна, рамка протягування прихована.
        await page.click('.help-tour [data-tour-close]');
        await page.waitForTimeout(300);
        await page.evaluate(() => window.WBHelp.open('tools'));
        await page.waitForTimeout(700);
        await page.click('[data-help-section="tools"]');
        await page.waitForTimeout(600);
        const freezeDemo = (topic) => page.evaluate((id) => {
            const demo = document.querySelector('.help-card[data-topic="' + id + '"] .help-demo');
            if (!demo) return 0;
            const animations = demo.getAnimations({ subtree: true });
            animations.forEach((animation) => {
                const timing = animation.effect && animation.effect.getTiming ? animation.effect.getTiming() : null;
                const duration = timing && typeof timing.duration === 'number' ? timing.duration : 5400;
                // currentTime враховує delay: effective phase = (currentTime - delay)/duration.
                // Щоб фаза була 0.65 і в анімацій з від'ємним delay (demo-ink: -1.4s),
                // currentTime = delay + 0.65*duration.
                const delay = timing && typeof timing.delay === 'number' ? timing.delay : 0;
                try { animation.currentTime = delay + duration * 0.65; animation.pause(); } catch (error) { /* some animations are not seekable */ }
            });
            return animations.length;
        }, topic);
        for (const topic of ['lines', 'pen', 'select', 'connector']) {
            await freezeDemo(topic);
            await page.waitForTimeout(200);
            await page.locator('.help-card[data-topic="' + topic + '"] .help-demo').screenshot({
                path: path.join(OUT, 'demo-' + topic + '-dark.png')
            });
        }
        await page.evaluate(() => window.WBTheme.set('light'));
        await page.waitForTimeout(700);
        await freezeDemo('lines');
        await page.waitForTimeout(200);
        await page.locator('.help-card[data-topic="lines"] .help-demo').screenshot({
            path: path.join(OUT, 'demo-lines-light.png')
        });
        check('знімки демо збережено в ' + OUT, fs.readdirSync(OUT).filter((file) => file.endsWith('.png')).length >= 4);

        // 8+10. Помилки сторінки та чистий стан після перевірки.
        const pageErrors = consoleErrors.filter((item) => /^pageerror:/.test(item));
        check('жодної невійманої помилки під час перевірки', pageErrors.length === 0, pageErrors.join(' | '));
        if (consoleErrors.length) console.log('    (console errors: ' + consoleErrors.join(' | ') + ')');

        await page.evaluate(() => window.WBHelp.close());
        await page.waitForTimeout(300);
        const clean = await page.evaluate(() => ({
            tour: !!document.querySelector('.help-tour'),
            dialog: (() => { const dialog = document.getElementById('help-dialog'); return !!(dialog && dialog.open); })(),
            objects: state.layers.reduce((total, layer) => total + layer.objects.length, 0)
        }));
        check('після перевірки: екскурс і діалог зачинені, дошка порожня',
            !clean.tour && !clean.dialog && clean.objects === 0, JSON.stringify(clean));
    } catch (error) {
        check('сценарій виконався без винятків', false, String(error && error.stack || error));
    } finally {
        await app.close();
        fs.rmSync(PROFILE, { recursive: true, force: true });
    }

    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    if (problems.length) console.log('Проблеми:\n  - ' + problems.join('\n  - '));
    process.exit(failed ? 1 : 0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});