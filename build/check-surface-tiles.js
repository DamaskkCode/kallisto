/*
 * Проверка бесшовности готовых тайлов (Electron — canvas без браузера).
 * Сравниваем разницу между краями (последний столбец ↔ первый) с типичной
 * разницей внутри тайла. Если края не «выбиваются» — шва не будет видно.
 *
 * Запуск: npx electron build/check-surface-tiles.js
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'surfaces');

const RENDERER = `
window.analyzeTile = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        const at = (x, y) => {
            const i = (y * c.width + x) * 4;
            return (d[i] + d[i + 1] + d[i + 2]) / 3;
        };
        const colDiff = (x1, x2) => {
            let sum = 0;
            for (let y = 0; y < c.height; y++) sum += Math.abs(at(x1, y) - at(x2, y));
            return sum / c.height;
        };
        const rowDiff = (y1, y2) => {
            let sum = 0;
            for (let x = 0; x < c.width; x++) sum += Math.abs(at(x, y1) - at(x, y2));
            return sum / c.width;
        };
        let innerX = 0;
        for (let x = 0; x < c.width - 1; x++) innerX += colDiff(x, x + 1);
        innerX /= (c.width - 1);
        let innerY = 0;
        for (let y = 0; y < c.height - 1; y++) innerY += rowDiff(y, y + 1);
        innerY /= (c.height - 1);
        resolve({
            size: c.width + 'x' + c.height,
            seamX: colDiff(c.width - 1, 0),
            seamY: rowDiff(c.height - 1, 0),
            innerX, innerY
        });
    };
    img.onerror = reject;
    img.src = src;
});
undefined;
`;

async function run() {
    const win = new BrowserWindow({
        show: false,
        width: 400,
        height: 300,
        webPreferences: { webSecurity: false }
    });
    await win.loadURL('data:text/html,<meta charset="utf-8"><body></body>');
    await win.webContents.executeJavaScript(RENDERER, true);

    const files = fs.readdirSync(DIR).filter(name => /\.jpg$/i.test(name)).sort();
    for (const file of files) {
        const dataUrl = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(DIR, file)).toString('base64');
        const r = await win.webContents.executeJavaScript(`window.analyzeTile(${JSON.stringify(dataUrl)})`, true);
        const kx = r.seamX / (r.innerX || 1);
        const ky = r.seamY / (r.innerY || 1);
        const worst = Math.max(kx, ky);
        const flag = worst < 2.5 ? 'OK  ' : 'ШОВ ';
        console.log(`${flag}${file.padEnd(20)} ${r.size}  шовX=${r.seamX.toFixed(2)} (x${kx.toFixed(2)})  шовY=${r.seamY.toFixed(2)} (x${ky.toFixed(2)})`);
    }
    win.destroy();
}

app.whenReady().then(async () => {
    try {
        await run();
        app.exit(0);
    } catch (error) {
        console.error(error);
        app.exit(1);
    }
});
