/* Проверка рукописного текста доски в двух сценариях: Propysy и запасной Marck Script.
 *
 * На машине с Propysy снимает доску как есть. Сценарий «ПК без Propysy»
 * включается тем же приёмом, что и профиль в app.js:
 * window.__KALLISTO_HANDWRITING_FONT__ = 'marck'; затем профиль и раскладка
 * пересчитываются, поэтому на снимке видны настоящие глифы Marck Script с
 * калиброванным кеглем, а не уменьшенная копия.
 *
 * Запуск: node tools/_capture-handwriting-fallback.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(process.env.TEMP || '.', 'opencode', 'handwriting-fallback');
fs.mkdirSync(OUT, { recursive: true });

// Сетка «Коса»: период 75 px, рабочий рядок 18 px — главный тест посадки.
const PROBE_OBJECTS = [
    {
        id: 'probe-title', type: 'text', text: 'Каліграфія на косій лінійці',
        x: 80, y: 96, width: 900, height: 0, size: 26, align: 'left', rotation: 0,
        autoWidth: true, handwriting: true, lineHeight: 1, lineRows: 1,
        snapLines: true, color: '#1f2937'
    },
    {
        id: 'probe-row2', type: 'text', text: 'Прописи 0123 — робочий рядок 18 px',
        x: 80, y: 246, width: 900, height: 0, size: 26, align: 'left', rotation: 0,
        autoWidth: true, handwriting: true, lineHeight: 1, lineRows: 1,
        snapLines: true, color: '#1f2937'
    },
    {
        id: 'probe-row3', type: 'text', text: 'Українська мова: ґ, є, і, ї',
        x: 80, y: 321, width: 900, height: 0, size: 26, align: 'left', rotation: 0,
        autoWidth: true, handwriting: true, lineHeight: 1, lineRows: 1,
        snapLines: true, color: '#1f2937'
    }
];

(async () => {
    const profile = path.join(OUT, 'profile');
    fs.rmSync(profile, { recursive: true, force: true });
    const app = await _electron.launch({
        cwd: ROOT,
        args: ['.'],
        env: { ...process.env, KALLISTO_USER_DATA_DIR: profile }
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    // Приложение стартует с менеджера досок: для доски открываем index.html.
    await page.goto('app://kallisto/index.html');
    await page.waitForLoadState('domcontentloaded');
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
    });
    await page.waitForTimeout(2200);

    const metrics = await page.evaluate(async () => {
        if (document.fonts) {
            try {
                await Promise.all([
                    document.fonts.load('26px Propysy'),
                    document.fonts.load('26px "Marck Script"')
                ]);
                await document.fonts.ready;
            } catch (error) { /* міряємо як є */ }
        }
        resetHandwritingFontProfile();
        const make = (handwriting) => ({ handwriting, size: 26 });
        const snapshot = () => {
            const p = handwritingFontProfile();
            return {
                fallback: p.fallback,
                scale: p.scale,
                xHeight: p.xHeight,
                baselineRatio: p.baselineRatio,
                render: textRenderSize(make(true)),
                topPad: textTopPadding(make(true)),
                baseline: textTopPadding(make(true)) + textBaselineOffset(make(true)),
                printed: textRenderSize(make(false))
            };
        };
        return { propysy: snapshot() };
    });
    console.log('PROPYSY ' + JSON.stringify(metrics.propysy));

    const setupBoard = async (grid) => page.evaluate(({ grid, objects }) => {
        state.grid = grid;
        state.layers = [{ id: 'probe-layer', name: 'probe', visible: true, objects: [] }];
        for (const object of objects) state.layers[0].objects.push({ ...object });
        state.camera = { x: 0, y: 0, zoom: 1 };
        state.selected = null;
        state.selectedIds = new Set();
        invalidateAllObjectBounds();
        for (const entry of allObjectEntries()) snapTextToRuling(entry.object);
        redraw();
        return state.layers[0].objects.map(object => ({
            id: object.id, y: object.y, size: object.size,
            width: object.width,
            font: textCssFont(object, object.size),
            natural: naturalTextWidth(object),
            baseline: object.y + textTopPadding(object) + textBaselineOffset(object)
        }));
    }, { grid, objects: PROBE_OBJECTS });

    const shot = async (name) => {
        await page.screenshot({ path: path.join(OUT, name + '.png') });
        console.log('shot ' + name);
    };

    const rowsPropysy = await setupBoard('oblique');
    console.log('ROWS-PROPYSY ' + JSON.stringify(rowsPropysy));
    await shot('oblique-propysy');

    const marck = await page.evaluate(async () => {
        window.__KALLISTO_HANDWRITING_FONT__ = 'marck';
        resetHandwritingFontProfile();
        refreshTextLayoutAfterFontLoad();
        const p = handwritingFontProfile();
        return { fallback: p.fallback, scale: p.scale, xHeight: p.xHeight, baselineRatio: p.baselineRatio };
    });
    console.log('MARCK ' + JSON.stringify(marck));

    const rowsMarck = await setupBoard('oblique');
    console.log('ROWS-MARCK ' + JSON.stringify(rowsMarck));
    await shot('oblique-marck');

    await setupBoard('line');
    await shot('line-marck');

    await page.evaluate(() => { window.__KALLISTO_HANDWRITING_FONT__ = 'propysy'; resetHandwritingFontProfile(); });
    await setupBoard('line');
    await shot('line-propysy');

    await app.close();
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
