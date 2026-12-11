/*
 * Средний цвет готовых тайлов — базовый цвет поверхности и признак
 * «тёмная/светлая». Считаем один раз, результат вставляем в board-surface.js.
 *
 * Запуск: npx electron build/surface-colors.js
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'surfaces');

const RENDERER = `
window.average = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 16) {
            r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        }
        const rr = Math.round(r / n), gg = Math.round(g / n), bb = Math.round(b / n);
        const hex = '#' + [rr, gg, bb].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
        const lum = (0.2126 * rr + 0.7152 * gg + 0.0722 * bb) / 255;
        resolve({ hex, lum: Number(lum.toFixed(3)) });
    };
    img.onerror = reject;
    img.src = src;
});
undefined;
`;

async function run() {
    const win = new BrowserWindow({ show: false, width: 300, height: 200, webPreferences: { webSecurity: false } });
    await win.loadURL('data:text/html,<meta charset="utf-8"><body></body>');
    await win.webContents.executeJavaScript(RENDERER, true);
    const files = fs.readdirSync(DIR).filter(name => /\.jpg$/i.test(name)).sort();
    for (const file of files) {
        const dataUrl = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(DIR, file)).toString('base64');
        const r = await win.webContents.executeJavaScript(`window.average(${JSON.stringify(dataUrl)})`, true);
        const id = path.basename(file, '.jpg');
        console.log(`${id.padEnd(14)} ${r.hex}  lum=${r.lum}  ${r.lum < 0.42 ? 'dark' : 'light'}`);
    }
    win.destroy();
}

app.whenReady().then(async () => {
    try { await run(); app.exit(0); }
    catch (error) { console.error(error); app.exit(1); }
});
