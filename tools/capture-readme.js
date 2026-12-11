/* Снимает скриншоты для README: доска и менеджер в тёмной и светлой теме,
 * интерфейс на английском, с настоящим содержимым на досках.
 *
 * Требуется Playwright (только для запуска Electron, браузер не нужен):
 *   npm install --no-save playwright
 *   node tools/capture-readme.js
 *
 * На выходе: docs/screenshots/shot_board_dark.png, shot_board_light.png,
 *            shot_manager_dark.png, shot_manager_light.png
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

/** Убирает всплывающие подсказки, тосты и открытые панели перед снимком. */
async function cleanup(page) {
  await page.evaluate(() => {
    if (typeof closeAllPopovers === 'function') closeAllPopovers();
    if (typeof closeLayersPanel === 'function') closeLayersPanel();
    document.querySelectorAll('.help-hint, .manager-toast, .draft-banner, .presentation-toast, .toast, #canvas-hint').forEach((node) => node.remove());
    document.querySelectorAll('dialog[open]').forEach((dialog) => { try { dialog.close(); } catch (error) { /* уже закрыт */ } });
    document.querySelectorAll('#shape-menu, #emoji-menu, #layers-panel, .tool-flyout').forEach((node) => node.setAttribute('hidden', ''));
  });
  await page.waitForTimeout(250);
}

/** Сиджит содержимое доски прямо в текущий слой. */
const SEED_SCRIPT = `(kind) => {
  const uid = () => 'seed-' + Math.random().toString(36).slice(2, 10);
  const layer = activeLayer();
  const push = (object) => layer.objects.push(object);
  const text = (value, x, y, options) => {
    const opts = options || {};
    push({
      id: uid(), type: 'text', text: value, x, y, width: 240, height: 0,
      size: opts.size || 32, color: opts.color || '#1E293B', autoWidth: true,
      font: 'Times New Roman', align: 'left', rotation: 0,
      handwriting: opts.handwriting !== false, lineHeight: 1,
      snapLines: false, lineRows: 1, textFillColor: 'transparent',
      textFillEnabled: false, textCorners: 'sharp', hyphenate: false
    });
  };
  const shape = (kindName, x, y, w, h, color, fillColor) => push({
    id: uid(), type: 'shape', shape: kindName,
    points: [{ x, y }, { x: x + w, y: y + h }], rotation: 0,
    color, fillColor, fill: Boolean(fillColor), width: 3, style: 'solid'
  });
  const stroke = (points, color, width) => push({
    id: uid(), type: 'stroke', points, color, fillColor: color,
    fill: false, width: width || 4, style: 'solid'
  });
  const emoji = (char, x, y, size) => push({
    id: uid(), type: 'emoji', emoji: char, x, y,
    width: size || 72, height: size || 72, rotation: 0
  });
  const graph = (mode, options) => {
    const object = createGraphObject(mode);
    const opts = options || {};
    if (opts.x !== undefined) { object.x = opts.x; object.y = opts.y; }
    if (opts.width !== undefined) { object.width = opts.width; object.height = opts.height; }
    if (opts.functions) object.functions = opts.functions;
    return object;
  };

  if (kind === 'trig') {
    text('Unit circle & the sine wave', -560, -330, { size: 44, color: '#7C3AED' });
    stroke([{ x: -560, y: -268 }, { x: -380, y: -282 }, { x: -200, y: -266 }, { x: -60, y: -280 }], '#7C3AED', 5);
    const circle = graph('unit-circle', { x: -600, y: -180 });
    circle.unitCircle.showAngle = true;
    const wave = graph('plane', { x: 40, y: -170, width: 500, height: 300 });
    wave.functions = [{ expression: 'sin(x)', ast: parseExpression('sin(x)'), color: '#2563EB' }];
    wave.showExpression = true;
    text('θ = π/6  →  sin θ = 1/2', -560, 260, { size: 30, color: '#0F766E' });
    text('period = 2π', 120, 200, { size: 30, color: '#B45309' });
    shape('rectangle', -620, -200, 540, 430, '#94A3B8', null);
  } else if (kind === 'func') {
    text('Two waves, one picture', -420, -300, { size: 40, color: '#1D4ED8' });
    const sin = graph('plane', { x: -460, y: -180, width: 430, height: 280 });
    sin.functions = [{ expression: 'sin(x)', ast: parseExpression('sin(x)'), color: '#2563EB' }];
    const cos = graph('plane', { x: 20, y: -180, width: 430, height: 280 });
    cos.functions = [{ expression: 'cos(x)', ast: parseExpression('cos(x)'), color: '#E11D48' }];
    text('sin(x) is blue, cos(x) is red', -420, 180, { size: 30, color: '#334155' });
  } else if (kind === 'lesson') {
    text('Lesson plan: trigonometry', -420, -300, { size: 40, color: '#0F172A', handwriting: false });
    text('1. Radians and degrees', -420, -200, { size: 32 });
    text('2. The unit circle', -420, -120, { size: 32 });
    text('3. Sine and cosine waves', -420, -40, { size: 32 });
    stroke([{ x: -420, y: -160 }, { x: -140, y: -168 }], '#0EA5E9', 4);
    shape('ellipse', 60, -260, 360, 300, '#F59E0B', '#FEF3C7');
    text('homework!', 150, -120, { size: 36, color: '#B45309' });
  } else if (kind === 'ideas') {
    text('Brainstorm', -300, -280, { size: 44, color: '#DB2777' });
    emoji('💡', -280, -160, 96);
    emoji('📐', -120, -140, 96);
    emoji('🎯', 40, -120, 96);
    shape('rectangle', -320, 20, 300, 160, '#DB2777', '#FCE7F3');
    shape('rectangle', 20, 60, 300, 160, '#0EA5E9', '#E0F2FE');
    text('demo', -240, 80, { size: 34, color: '#9D174D' });
    text('quiz', 120, 120, { size: 34, color: '#075985' });
  }

  state.camera = { x: 720, y: 450, zoom: 1 };
  state.selected = null;
  state.selectedIds = new Set();
  setTool('select');
  redraw();
}`;

(async () => {
  const profile = path.join(process.env.TEMP || ROOT, 'kallisto-readme-ui');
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
  await page.waitForTimeout(1500);

  // 1. Английский интерфейс + папки и доски в менеджере.
  const ids = await page.evaluate(() => {
    setLang('en');
    const pm = window.ProjectManager;
    if (pm.projects && pm.projects.projects.length) pm.projects.projects[0].name = 'My notes';
    const math = pm.createFolder();
    math.name = 'Math & Physics';
    const classroom = pm.createFolder();
    classroom.name = 'Classroom';
    const trig = pm.createBoard(math.id, { title: 'Trigonometry', render: false });
    const func = pm.createBoard(math.id, { title: 'Functions lab', render: false });
    const lesson = pm.createBoard(classroom.id, { title: 'Lesson plan', render: false });
    const ideas = pm.createBoard(classroom.id, { title: 'Brainstorm', render: false });
    pm.saveToStorage();
    pm.render();
    return { trig: trig.id, func: func.id, lesson: lesson.id, ideas: ideas.id };
  });
  console.log('boards seeded:', JSON.stringify(ids));

  // 2. Открываем каждую доску, сеем содержимое, сохраняем.
  for (const [kind, id] of Object.entries(ids)) {
    await page.evaluate((boardId) => window.ProjectManager.openBoard(boardId), id);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => typeof boardReady !== 'undefined' && boardReady, null, { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await page.evaluate(({ src, arg }) => { (0, eval('(' + src + ')'))(arg); }, { src: SEED_SCRIPT, arg: kind });
    await page.waitForTimeout(300);
    await page.evaluate(() => persistCurrentBoard());
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.location.href = 'manager.html'; });
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(900);
    console.log('saved board:', kind);
  }

  // 3. Менеджер: тёмная и светлая темы.
  await page.evaluate(() => {
    const pm = window.ProjectManager;
    pm.activeFolderId = null;
    pm.selectedItem = null;
    pm.render();
  });
  await page.waitForTimeout(1600);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => { window.WBTheme.set(next); }, theme);
    await page.waitForTimeout(700);
    await cleanup(page);
    await page.screenshot({ path: path.join(OUT, `shot_manager_${theme}.png`) });
    console.log('captured manager', theme);
  }

  // 4. Доска: тёмная и светлая темы.
  await page.evaluate((boardId) => window.ProjectManager.openBoard(boardId), ids.trig);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof boardReady !== 'undefined' && boardReady, null, { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => {
      window.WBTheme.set(next);
      setBoardTheme(next);
    }, theme);
    await page.waitForTimeout(700);
    await cleanup(page);
    await page.screenshot({ path: path.join(OUT, `shot_board_${theme}.png`) });
    console.log('captured board', theme);
  }

  await app.close();
  console.log('done');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});