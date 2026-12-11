/*
 * Смоук-тест другого кольору (Етап 7): браузерний режим через статический
 * сервер и Chromium. Перевіряє повний цикл специфікації:
 *   1. Вибір другого кольору в палітрі → state + toolSettings.line.
 *   2. Автоматичний запис: чернетка містить second color, але НЕ перший.
 *   3. Перезавантаження: другий колір відновлюється з чернетки.
 *   4. Тема полотна: перший колір стає білим на темній дошці; цветний
 *      другий колір тема не чіпає; нейтральний другий колір при
 *      перезавантаженні нормалізується до дефолту теми.
 *
 * Запуск:  node tools/smoke-secondary-color.js
 * Потрібен: playwright (--no-save).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
    if (condition) { passed++; console.log('  \u2713 ' + name); }
    else { failed++; console.log('  \u2717 ' + name + (detail ? '\n      ' + detail : '')); }
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.otf': 'font/otf',
    '.ttf': 'font/ttf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg'
};

function staticServer(dir) {
    const server = http.createServer((req, res) => {
        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const file = path.join(dir, urlPath === '/' ? 'index.html' : urlPath);
        if (!file.startsWith(dir)) { res.writeHead(403); res.end(); return; }
        fs.readFile(file, (error, data) => {
            if (error) { res.writeHead(404); res.end('not found'); return; }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
            res.end(data);
        });
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
    });
}

async function waitReady(page) {
    await page.waitForFunction(() => window.WBDebug && window.WBDebug.getState().boardReady,
        null, { timeout: 30000 });
}

(async () => {
    const { server, port } = await staticServer(ROOT);
    // headless-shell у playwright може не бути скачаним — пробуємо системні браузери.
    let browser = null;
    for (const opts of [{ channel: 'chrome' }, { channel: 'msedge' }, {}]) {
        try { browser = await chromium.launch(opts); break; } catch (error) { /* следующий */ }
    }
    if (!browser) throw new Error('Не найден браузер для браузерного теста');
    try {
        const context = await browser.newContext();   // свежий профіль: порожній localStorage
        const page = await context.newPage();
        await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'domcontentloaded' });
        await waitReady(page);

        // ---------- 1. Вибір другого кольору через справжній UI ----------
        await page.click('[data-tool="line"]');
        await page.waitForTimeout(250);
        // Група кольорів для «Лінії» — видимий switcher активної групи панелі
        // (для line/polyline ним є група pen,curve: див. visibility-логіку в
        // app.js). У документі кілька варіантів панелі; клікаємо видимий.
        const visibleSecondary = page.locator('[data-color-target="secondary"]')
            .locator('visible=true').first();
        // Передній свотч лежить зверху на задньому (foreground top:0/left:0,
        // background top:7/left:10) — клікаємо у вільний правий нижній кут.
        const swatchBox = await visibleSecondary.boundingBox();
        await page.mouse.click(swatchBox.x + swatchBox.width - 3, swatchBox.y + swatchBox.height - 3);
        await page.waitForSelector('#color-palette-popover:not([hidden])', { timeout: 5000 });
        await page.click('#color-palette-popover .palette-swatch-item[title="#d83200"]');
        await page.waitForTimeout(250);

        let st = await page.evaluate(() => window.WBDebug.getState());
        console.log('  після вибору кольору:', JSON.stringify({
            stroke: st.stroke, secondaryColor: st.secondaryColor, lineSecondary: st.lineSecondary
        }));
        check('другий колір applied у стан', st.secondaryColor === '#d83200', String(st.secondaryColor));
        check('перший колір лишився дефолтом світлої теми', st.stroke === '#000000', String(st.stroke));

        // Синхронізація toolSettings.line відбудеться при перемиканні
        // інструмента (setTool пише getCurrentToolSettings()) або при
        // відновленні доски — перевіряємо повний цикл «лінія → кість → лінія».
        await page.evaluate(() => { window.setTool('pen'); window.setTool('line'); });
        st = await page.evaluate(() => window.WBDebug.getState());
        check('підвибір кольору переживає перемикання інструмента',
            st.lineSecondary === '#d83200' && st.secondaryColor === '#d83200',
            JSON.stringify({ lineSecondary: st.lineSecondary, secondaryColor: st.secondaryColor }));

        // ---------- 2. Автоматичний запис: чернетка ----------
        await page.evaluate(() => window.WBDebug.flushBoardSave());
        st = await page.evaluate(() => window.WBDebug.getState());
        check('чернетка містить другий колір',
            !!(st.draft && st.draft.secondaryColor === '#d83200'),
            JSON.stringify(st.draft && st.draft.secondaryColor));
        check('чернетка НЕ містить перший колір',
            !!(st.draft && !('stroke' in st.draft)),
            JSON.stringify(st.draft && Object.keys(st.draft)));

        // ---------- 3. Перезавантаження: відновлення ----------
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitReady(page);
        st = await page.evaluate(() => window.WBDebug.getState());
        console.log('  після перезавантаження:', JSON.stringify({
            stroke: st.stroke, secondaryColor: st.secondaryColor, lineSecondary: st.lineSecondary
        }));
        check('другий колір відновлено після reload', st.secondaryColor === '#d83200', String(st.secondaryColor));
        check('toolSettings.line відновлено після reload', st.lineSecondary === '#d83200', String(st.lineSecondary));

        // ---------- 4. Тема полотна: перший колір + нейтралі ----------
        await page.evaluate(() => window.setBoardTheme('dark'));
        await page.waitForTimeout(300);
        st = await page.evaluate(() => window.WBDebug.getState());
        console.log('  після темної теми:', JSON.stringify({
            boardTheme: st.boardTheme, stroke: st.stroke, secondaryColor: st.secondaryColor
        }));
        check('тега полотна — dark', st.boardTheme === 'dark', String(st.boardTheme));
        check('перший колір став білим на темній дошці', st.stroke === '#ffffff', String(st.stroke));
        check('цветний другий колір тему не змінив', st.secondaryColor === '#d83200', String(st.secondaryColor));

        await page.evaluate(() => window.WBDebug.flushBoardSave());
        st = await page.evaluate(() => window.WBDebug.getState());
        check('чернетка після зміни теми зберегла другий колір',
            !!(st.draft && st.draft.secondaryColor === '#d83200' && st.draft.boardTheme === 'dark'),
            JSON.stringify(st.draft && { secondaryColor: st.draft.secondaryColor, boardTheme: st.draft.boardTheme }));

        // ---------- 5. Обмін кольорів + нормалізація нейтралів при reload ----------
        // Після перезавантаження активний інструмент може бути «select» —
        // у його групи немає перемикача кольорів; повертаємо «Лінію».
        await page.click('[data-tool="line"]');
        await page.waitForTimeout(250);
        // Після обміну: stroke=#d83200, secondary=#ffffff (нейтраль).
        await page.locator('.toolbar-color-swap').locator('visible=true').first().click();
        await page.waitForTimeout(250);
        st = await page.evaluate(() => window.WBDebug.getState());
        check('обмін кольорів виконано',
            st.secondaryColor === '#ffffff' && st.stroke === '#d83200',
            JSON.stringify({ stroke: st.stroke, secondaryColor: st.secondaryColor }));

        await page.evaluate(() => window.WBDebug.flushBoardSave());
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitReady(page);
        st = await page.evaluate(() => window.WBDebug.getState());
        console.log('  після reload з нейтраллю:', JSON.stringify({
            boardTheme: st.boardTheme, stroke: st.stroke, secondaryColor: st.secondaryColor, lineSecondary: st.lineSecondary
        }));
        check('нейтральний другий колір нормалізовано темою (dark -> чорний)',
            st.secondaryColor === '#000000', String(st.secondaryColor));
        check('toolSettings.line нормалізовано разом із кольором',
            st.lineSecondary === '#000000', String(st.lineSecondary));
    } finally {
        await browser.close();
        server.close();
    }

    console.log('\n' + passed + ' пройдено, ' + failed + ' не удалось');
    process.exit(failed ? 1 : 0);
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
