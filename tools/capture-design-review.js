/* Снимает кадры дизайн-обзора «до/после» (пункты 3–5 плана) в Electron:
 * курсоры на светлом/тёмном фоне, поповер толщины, контекстная панель,
 * панель масштаба интерфейса и диалог «Нова дошка» — в тёмной и светлой
 * темах, язык uk.
 * Запуск: node tools/capture-design-review.js before|after
 * Кадры: verification/design-review/<phase>/*.png
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const PHASE = process.argv[2] === 'after' ? 'after' : 'before';
const OUT = path.join(ROOT, 'verification', 'design-review', PHASE);
fs.mkdirSync(OUT, { recursive: true });

function cleanup(page) {
  return page.evaluate(() => {
    if (typeof closeAllPopovers === 'function') closeAllPopovers();
    if (typeof closeLayersPanel === 'function') closeLayersPanel();
    document.querySelectorAll('.help-hint, .manager-toast, .draft-banner, .presentation-toast, .toast, #canvas-hint').forEach((node) => node.remove());
    document.querySelectorAll('dialog[open]').forEach((dialog) => { try { dialog.close(); } catch (error) { /* уже закрыт */ } });
  });
}

/** Оверлей курсоров: половина фона белая, половина — цвет тёмного холста. */
async function captureCursors(page, theme) {
  await page.evaluate(async () => {
    const combos = [
      { tool: 'pen', brushType: 'paint' },
      { tool: 'pen', brushType: 'pencil' },
      { tool: 'pen', brushType: 'marker' },
      { tool: 'pen', brushType: 'soft' },
      { tool: 'eraser' },
      { tool: 'eyedropper' }
    ];
    const overlay = document.createElement('div');
    overlay.id = 'design-review-cursors-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;grid-template-columns:1fr 1fr;';
    const columns = ['#FFFFFF', '#0B0B0B'].map((surface) => {
      const column = document.createElement('div');
      column.style.cssText = `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:${surface};`;
      overlay.append(column);
      return { column, surface };
    });
    for (const combo of combos) {
      for (const { column, surface } of columns) {
        const dark = surface === '#0B0B0B';
        const options = { tool: combo.tool, lineStyle: 'solid', color: dark ? '#ffffff' : '#000000', surface };
        if (combo.brushType) options.brushType = combo.brushType;
        const img = document.createElement('img');
        img.src = window.WBCursor.previewUrl(options);
        img.width = 96;
        img.height = 96;
        img.style.cssText = 'width:96px;height:96px;';
        column.append(img);
      }
    }
    document.body.append(overlay);
    const images = Array.from(overlay.querySelectorAll('img'));
    await Promise.all(images.map((img) => (img.complete && img.naturalWidth > 0
      ? Promise.resolve()
      : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }))));
  });
  await page.screenshot({ path: path.join(OUT, 'cursors.png') });
  console.log('captured cursors', theme);
  await page.evaluate(() => {
    const overlay = document.getElementById('design-review-cursors-overlay');
    if (overlay) overlay.remove();
  });
}

(async () => {
  const profile = path.join(process.env.TEMP || ROOT, 'mirvella-design-review');
  fs.rmSync(profile, { recursive: true, force: true });
  const app = await _electron.launch({
    cwd: ROOT,
    args: ['.'],
    env: { ...process.env, MIRVELLA_USER_DATA_DIR: profile }
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 900);
  });
  await page.waitForTimeout(1500);

  // Язык uk.
  await page.evaluate(() => { try { window.WBI18N.setLang('uk'); } catch (error) { /* нет словаря */ } });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { try { sessionStorage.setItem('whiteboard-entry-update-checked', '1'); } catch (e) {} });
  await cleanup(page);

  // Менеджер: панель масштаба интерфейса и диалог новой доски (обе темы).
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => { window.WBTheme.set(next); }, theme);
    await page.waitForTimeout(500);
    await cleanup(page);

    await page.click('summary.ui-scale-trigger');
    await page.waitForSelector('.ui-scale-panel', { state: 'visible', timeout: 5000 });
    // Панель позиционирована absolute, поэтому рамка .ui-scale-manager —
    // только кнопка: снимаем clip по объединению триггера и панели.
    const clip = await page.evaluate(() => {
      const a = document.querySelector('.ui-scale-manager').getBoundingClientRect();
      const b = document.querySelector('.ui-scale-panel').getBoundingClientRect();
      const left = Math.min(a.left, b.left);
      const top = Math.min(a.top, b.top);
      return {
        x: left,
        y: top,
        width: Math.max(a.right, b.right) - left,
        height: Math.max(a.bottom, b.bottom) - top
      };
    });
    await page.screenshot({ path: path.join(OUT, `manager-ui-scale-${theme}.png`), clip });
    console.log('captured manager-ui-scale', theme);
    await page.click('summary.ui-scale-trigger');
    await page.waitForTimeout(250);

    await page.click('.board-add-card');
    await page.waitForSelector('#new-board-dialog[open]', { timeout: 5000 });
    await page.waitForTimeout(300);
    await page.locator('#new-board-dialog').screenshot({ path: path.join(OUT, `new-board-dialog-${theme}.png`) });
    console.log('captured new-board-dialog', theme);
    await page.evaluate(() => { document.querySelectorAll('dialog[open]').forEach((dialog) => { try { dialog.close(); } catch (error) { /* уже закрыт */ } }); });
    await page.waitForTimeout(250);
  }

  // Доска.
  const boardId = await page.evaluate(() => {
    const pm = window.ProjectManager;
    const board = pm.createBoard(pm.projects.projects[0].id, { title: 'Mirvella', render: false });
    pm.saveToStorage();
    return board.id;
  });
  await page.evaluate((id) => window.ProjectManager.openBoard(id), boardId);
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => typeof boardReady !== 'undefined' && boardReady, null, { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);

  // Курсоры на фоне половины белого и половины тёмного холста.
  await page.evaluate(() => { window.WBTheme.set('dark'); setBoardTheme('dark'); });
  await page.waitForTimeout(400);
  await cleanup(page);
  await captureCursors(page, 'dark');

  // Поповер толщины и контекстная панель (обе темы, выбран «Кисть»).
  await page.click('[data-tool="pen"]');
  await page.waitForTimeout(400);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => { window.WBTheme.set(next); setBoardTheme(next); }, theme);
    await page.waitForTimeout(500);
    await cleanup(page);

    await page.click('#thickness-trigger-pen');
    await page.waitForSelector('#thickness-popover:not([hidden])', { timeout: 5000 });
    await page.waitForTimeout(250);
    await page.locator('#thickness-popover').screenshot({ path: path.join(OUT, `thickness-popover-${theme}.png`) });
    console.log('captured thickness-popover', theme);
    await page.evaluate(() => { if (typeof closeAllPopovers === 'function') closeAllPopovers(); });
    await page.waitForTimeout(250);

    await page.locator('.context-toolbar').screenshot({ path: path.join(OUT, `toolbar-${theme}.png`) });
    console.log('captured toolbar', theme);
  }

  await app.close();
  console.log('done', PHASE);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
