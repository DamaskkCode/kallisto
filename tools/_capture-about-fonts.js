/* Временный скрипт: съёмка диалога «О программе» для двух рукописных шрифтов.
 *
 * На машине с Propysy он снимает витрину как есть. Имитация «другого ПК без
 * Propysy» делается двумя приёмами сразу: класс brand-font-fallback на <html>
 * (тот самый, который ставит about.js по замеру ширин) плюс принудительный
 * font-family: "Marck Script" у заголовка и монограммы — это те же глифы,
 * которые семейство Propysy получает из последнего источника @font-face.
 * Заодно проверяется алгоритм определения шрифта по ширине measureText.
 *
 * Запуск: node tools/_capture-about-fonts.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(process.env.TEMP || '.', 'opencode', 'about-fonts');
fs.mkdirSync(OUT, { recursive: true });

// Глифы запасного шрифта: на ПК без Propysy их рисует само семейство Propysy.
const MARCK_STYLE = [
    '.about-title, .about-art-stamp-k { font-family: "Marck Script" !important; }'
].join('\n');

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
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
    });
    await page.waitForTimeout(1600);

    await page.evaluate(() => window.WBAbout.open());
    await page.waitForTimeout(1900); // каскад карточек и загрузка шрифтов

    // Зонд определения: о чем сигнал «Propysy» vs «Marck Script» после загрузки
    // и какой класс поставила about.js на этой машине (Propysy установлен).
    const probe = await page.evaluate(async () => {
        if (document.fonts) {
            try {
                await Promise.all([
                    document.fonts.load('72px Propysy'),
                    document.fonts.load('72px "Marck Script"')
                ]);
                await document.fonts.ready;
            } catch (error) { /* ниже замерим и так */ }
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const width = (family, text) => {
            ctx.font = '72px ' + family;
            return ctx.measureText(text).width;
        };
        const texts = ['Kallisto', 'Kallisto Kk 0123'];
        return {
            rows: texts.map((text) => ({
                text,
                propysy: width('Propysy', text),
                marck: width('"Marck Script"', text)
            })),
            htmlClass: document.documentElement.className
        };
    });
    console.log('PROBE ' + JSON.stringify(probe));

    const rects = async (label) => {
        const data = await page.evaluate(() => {
            const pick = (selector) => {
                const element = document.querySelector(selector);
                if (!element) return null;
                const rect = element.getBoundingClientRect();
                return {
                    sel: selector,
                    x: Math.round(rect.x), y: Math.round(rect.y),
                    w: Math.round(rect.width), h: Math.round(rect.height)
                };
            };
            return ['.about-hero', '.about-kicker', '.about-title', '.about-tagline',
                '.about-hero-actions', '.about-art-stamp', '.about-art-stamp-k'].map(pick);
        });
        console.log(label + ' ' + JSON.stringify(data));
    };

    const shot = async (name) => {
        await page.locator('#about-dialog').screenshot({ path: path.join(OUT, name + '.png') });
        console.log('shot ' + name);
    };

    // Как есть на этой машине: Propysy установлен, класса fallback нет.
    await rects('DARK-PROPOSY');
    await shot('dark-proposy');

    // Имитация ПК без Propysy: класс fallback + глифы Marck Script.
    await page.evaluate((css) => {
        document.documentElement.classList.add('brand-font-fallback');
        const style = document.createElement('style');
        style.id = 'force-marck';
        style.textContent = css;
        document.head.appendChild(style);
    }, MARCK_STYLE);
    await page.waitForTimeout(400);
    await rects('DARK-MARCK');
    await shot('dark-marck');

    await page.evaluate(() => window.WBTheme.set('light'));
    await page.waitForTimeout(600);
    await shot('light-marck');

    await page.evaluate(() => {
        document.documentElement.classList.remove('brand-font-fallback');
        const style = document.getElementById('force-marck');
        if (style) style.remove();
    });
    await page.waitForTimeout(400);
    await shot('light-proposy');

    // Узкий экран: медиазапрос 760px — проверяем, что fallback-кегль не
    // переполняет колонку в обоих сценариях.
    await page.evaluate(() => window.WBTheme.set('dark'));
    await page.waitForTimeout(400);
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(720, 900);
    });
    await page.waitForTimeout(500);
    await rects('NARROW-PROPOSY');
    await shot('dark-proposy-narrow');
    await page.evaluate((css) => {
        document.documentElement.classList.add('brand-font-fallback');
        const style = document.createElement('style');
        style.id = 'force-marck';
        style.textContent = css;
        document.head.appendChild(style);
    }, MARCK_STYLE);
    await page.waitForTimeout(400);
    await rects('NARROW-MARCK');
    await shot('dark-marck-narrow');
    await page.evaluate(() => {
        document.documentElement.classList.remove('brand-font-fallback');
        const style = document.getElementById('force-marck');
        if (style) style.remove();
    });
    await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
    });
    await page.waitForTimeout(400);

    // Проверка поведения Chromium: переопределяет ли поздний @font-face с тем
    // же семейством ранний (важно для выбора способа детекции).
    const override = await page.evaluate(async () => {
        const style = document.createElement('style');
        style.textContent = '@font-face { font-family: Propysy; src: url(./fonts/MarckScript-Regular.ttf) format("truetype"); }';
        document.head.appendChild(style);
        try {
            await document.fonts.load('72px Propysy');
            await document.fonts.ready;
        } catch (error) { /* игнорируем */ }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const width = (family, text) => {
            ctx.font = '72px ' + family;
            return ctx.measureText(text).width;
        };
        return {
            propysy: width('Propysy', 'Kallisto Kk 0123'),
            marck: width('"Marck Script"', 'Kallisto Kk 0123')
        };
    });
    console.log('OVERRIDE-TEST ' + JSON.stringify(override));

    await app.close();
})().catch((error) => {
    console.error(error);
    process.exit(1);
});