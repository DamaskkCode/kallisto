/*
 * build/make-surfaces.js — подготовка текстур полотна.
 *
 * Исходники лежат в surfaces/src (квадратные могут быть любыми, jpg/png).
 * Скрипт:
 *   1) обрезает по центру до квадрата и масштабирует;
 *   2) делает тайл бесшовным (два режима: mirror — зеркалирование, offset —
 *      сдвиг с мягким блендингом);
 *   3) сохраняет готовый тайл JPEG в surfaces/<id>.jpg;
 *   4) собирает контрольный лист (2×2 тайла рядом) для визуальной проверки швов.
 *
 * Запуск: npx electron build/make-surfaces.js [--mode=mirror|offset] [--size=1024]
 * Работает в обычном Electron (нужен только для canvas), приложение не запускает.
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'surfaces', 'src');
const OUT_DIR = path.join(ROOT, 'surfaces');

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
    const found = args.find(arg => arg.startsWith(`--${name}=`));
    return found ? found.slice(name.length + 3) : fallback;
};

const MODE = argValue('mode', 'mirror');
const SIZE = Number(argValue('size', 1024)) || 1024;
const QUALITY = 0.86;
const PREVIEW_PATH = process.env.SURFACE_PREVIEW || '';

const RENDERER = `
async function loadImage(url) {
    return await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('не открылась ' + url));
        image.src = url;
    });
}

function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

/** Веса подмешивания сдвинутых копий: 1 у краёв (там рвётся исходник) и 0 в центре. */
function edgeWeights(size) {
    const weights = new Float32Array(size);
    const inner = size * 0.03;   // у самого края вес = 1 (шва не видно)
    const outer = size * 0.20;   // дальше вес = 0 (оригинал не тронут)
    for (let i = 0; i < size; i += 1) {
        // Расстояние до ближайшего края — функция периодическая, поэтому
        // вес одинаков по обе стороны от шва.
        const distance = Math.min(i, size - i);
        let w = (outer - distance) / (outer - inner);
        w = Math.max(0, Math.min(1, w));
        weights[i] = w * w * (3 - 2 * w); // smoothstep — без рваных переходов
    }
    return weights;
}

/**
 * Бесшовный тайл из произвольной картинки.
 *
 * Идея: берём исходник и четыре его копии, сдвинутые на половину тайла
 * по X, по Y и по обеим осям. У краёв тайла подмешиваем сдвинутые копии,
 * поэтому картинка «переезжает» через шов и стыка не видно. В середине
 * тайла остаётся нетронутый оригинал.
 */
function seamlessOffset(source, size) {
    const half = size / 2;
    const base = makeCanvas(size, size);
    const baseCtx = base.getContext('2d');
    baseCtx.drawImage(source, 0, 0, size, size);

    // Копия со сдвигом на половину по X.
    const rollX = makeCanvas(size, size);
    const rollXCtx = rollX.getContext('2d');
    rollXCtx.drawImage(base, half, 0, half, size, 0, 0, half, size);
    rollXCtx.drawImage(base, 0, 0, half, size, half, 0, half, size);

    // Копия со сдвигом на половину по Y.
    const rollY = makeCanvas(size, size);
    const rollYCtx = rollY.getContext('2d');
    rollYCtx.drawImage(base, 0, half, size, half, 0, 0, size, half);
    rollYCtx.drawImage(base, 0, 0, size, half, 0, half, size, half);

    // Копия со сдвигом по обеим осям.
    const rollXY = makeCanvas(size, size);
    const rollXYCtx = rollXY.getContext('2d');
    rollXYCtx.drawImage(base, half, half, half, half, 0, 0, half, half);
    rollXYCtx.drawImage(base, 0, half, half, half, half, 0, half, half);
    rollXYCtx.drawImage(base, half, 0, half, half, 0, half, half, half);
    rollXYCtx.drawImage(base, 0, 0, half, half, half, half, half, half);

    const wx = edgeWeights(size);
    const wy = edgeWeights(size);
    const out = baseCtx.getImageData(0, 0, size, size);
    const dataX = rollXCtx.getImageData(0, 0, size, size).data;
    const dataY = rollYCtx.getImageData(0, 0, size, size).data;
    const dataXY = rollXYCtx.getImageData(0, 0, size, size).data;

    for (let y = 0; y < size; y += 1) {
        const my = wy[y];
        for (let x = 0; x < size; x += 1) {
            const mx = wx[x];
            // Билинейная смесь четырёх копий: в середине — оригинал,
            // у краёв — сдвинутые копии, которые и закрывают шов.
            const kBase = (1 - mx) * (1 - my);
            const kX = mx * (1 - my);
            const kY = (1 - mx) * my;
            const kXY = mx * my;
            const index = (y * size + x) * 4;
            for (let channel = 0; channel < 3; channel += 1) {
                const value = out.data[index + channel] * kBase
                    + dataX[index + channel] * kX
                    + dataY[index + channel] * kY
                    + dataXY[index + channel] * kXY;
                out.data[index + channel] = Math.round(value);
            }
        }
    }
    baseCtx.putImageData(out, 0, 0);
    return base;
}

/** Бесшовный тайл зеркалированием: швов нет по построению. */
function seamlessMirror(source, size) {
    const half = size / 2;
    const quadrant = makeCanvas(half, half);
    quadrant.getContext('2d').drawImage(source, 0, 0, half, half);
    const out = makeCanvas(size, size);
    const ctx = out.getContext('2d');
    ctx.save();
    ctx.translate(0, 0);
    ctx.drawImage(quadrant, 0, 0);
    ctx.translate(half * 2, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(quadrant, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.translate(0, half * 2);
    ctx.scale(1, -1);
    ctx.drawImage(quadrant, 0, 0);
    ctx.translate(half * 2, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(quadrant, 0, 0);
    ctx.restore();
    return out;
}

window.processSurface = async (url, size, mode) => {
    const image = await loadImage(url);
    const side = Math.min(image.width, image.height);
    const sx = (image.width - side) / 2;
    const sy = (image.height - side) / 2;
    const square = makeCanvas(size, size);
    square.getContext('2d').drawImage(image, sx, sy, side, side, 0, 0, size, size);
    const tile = mode === 'offset' ? seamlessOffset(square, size) : seamlessMirror(square, size);
    return {
        tile: tile.toDataURL('image/jpeg', ${QUALITY}),
        preview: tile.toDataURL('image/png')
    };
};
undefined;
`;

async function run() {
    if (!fs.existsSync(SRC_DIR)) {
        throw new Error('нет папки ' + SRC_DIR);
    }
    const files = fs.readdirSync(SRC_DIR).filter(name => /\.(png|jpe?g)$/i.test(name));
    if (!files.length) throw new Error('в ' + SRC_DIR + ' нет картинок');

    const win = new BrowserWindow({
        show: false,
        width: 400,
        height: 300,
        webPreferences: { webSecurity: false, contextIsolation: true, nodeIntegration: false }
    });
    await win.loadURL('data:text/html,<meta charset="utf-8"><body></body>');
    await win.webContents.executeJavaScript(RENDERER, true);

    const previews = [];
    for (const file of files) {
        const id = path.basename(file).replace(/\.(png|jpe?g)$/i, '');
        const source = path.join(SRC_DIR, file).replace(/\\/g, '/');
        const result = await win.webContents.executeJavaScript(
            `window.processSurface('file:///${source}', ${SIZE}, '${MODE}')`,
            true
        );
        const tilePath = path.join(OUT_DIR, id + '.jpg');
        fs.writeFileSync(tilePath, Buffer.from(result.tile.split(',')[1], 'base64'));
        previews.push({ id, data: result.preview });
        console.log('готово:', id, '→', path.relative(ROOT, tilePath));
    }

    if (PREVIEW_PATH) {
        // Контрольный лист: каждый тайл показан квадратом 2×2, чтобы швы были видны.
        const sheet = await win.webContents.executeJavaScript(`
            (async () => {
                const items = ${JSON.stringify(previews.map(item => ({ id: item.id, data: item.data })))};
                const cell = 320;
                const cols = 4;
                const rows = Math.ceil(items.length / cols);
                const canvas = document.createElement('canvas');
                canvas.width = cols * cell;
                canvas.height = rows * cell;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#20242c';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                for (let index = 0; index < items.length; index += 1) {
                    const item = items[index];
                    const image = await new Promise((resolve, reject) => {
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = reject;
                        img.src = item.data;
                    });
                    const x = (index % cols) * cell;
                    const y = Math.floor(index / cols) * cell;
                    ctx.drawImage(image, x, y, cell / 2, cell / 2);
                    ctx.drawImage(image, x + cell / 2, y, cell / 2, cell / 2);
                    ctx.drawImage(image, x, y + cell / 2, cell / 2, cell / 2);
                    ctx.drawImage(image, x + cell / 2, y + cell / 2, cell / 2, cell / 2);
                    ctx.fillStyle = '#e2e8f0';
                    ctx.font = '16px sans-serif';
                    ctx.fillText(item.id, x + 8, y + cell - 8);
                }
                return canvas.toDataURL('image/png');
            })()
        `, true);
        fs.writeFileSync(PREVIEW_PATH, Buffer.from(String(sheet).split(',')[1], 'base64'));
        console.log('контрольный лист:', PREVIEW_PATH);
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
