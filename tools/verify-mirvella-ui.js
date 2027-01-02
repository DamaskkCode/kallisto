/* Снимает проверочные кадры Mirvella 2.0.0 в Electron:
 * менеджер (пустое состояние), меню окна, «О программе», пустая доска —
 * в тёмной и светлой темах; затем кадровый цикл по языкам uk/en/ru
 * (менеджер и «О программе» в обеих темах).
 * Запуск: node tools/verify-mirvella-ui.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'verification', 'mirvella');
fs.mkdirSync(OUT, { recursive: true });

function cleanup(page) {
  return page.evaluate(() => {
    if (typeof closeAllPopovers === 'function') closeAllPopovers();
    if (typeof closeLayersPanel === 'function') closeLayersPanel();
    document.querySelectorAll('.help-hint, .manager-toast, .draft-banner, .presentation-toast, .toast, #canvas-hint').forEach((node) => node.remove());
    document.querySelectorAll('dialog[open]').forEach((dialog) => { try { dialog.close(); } catch (error) { /* уже закрыт */ } });
  });
}

(async () => {
  const profile = path.join(process.env.TEMP || ROOT, 'mirvella-verify-ui');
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
  await page.evaluate(() => { try { sessionStorage.setItem('whiteboard-entry-update-checked', '1'); } catch (e) {} });
  await cleanup(page);

  // 1. Менеджер, пустое состояние.
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => { window.WBTheme.set(next); }, theme);
    await page.waitForTimeout(500);
    await cleanup(page);
    await page.screenshot({ path: path.join(OUT, `manager-empty-${theme}.png`) });
    console.log('captured manager-empty', theme);
  }

  // 2. Меню окна (тёмная тема).
  await page.evaluate(() => { window.WBTheme.set('dark'); });
  await page.waitForTimeout(300);
  await page.click('#win-menu-btn');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'window-menu-dark.png') });
  console.log('captured window-menu');
  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await page.waitForTimeout(250);

  // 3. «О программе» в обеих темах.
  for (const theme of ['dark', 'light']) {
    await page.evaluate(async (next) => {
      window.WBTheme.set(next);
      if (!window.WBAbout) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'about.js';
          s.onload = resolve;
          s.onerror = reject;
          document.body.appendChild(s);
        });
      }
      window.WBAbout.open();
    }, theme);
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, `about-${theme}.png`) });
    console.log('captured about', theme);
    await page.evaluate(() => { window.WBAbout.close(); });
    await page.waitForTimeout(300);
  }

  // 4. Пустая доска в обеих темах.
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
  for (const theme of ['dark', 'light']) {
    await page.evaluate((next) => { window.WBTheme.set(next); setBoardTheme(next); }, theme);
    await page.waitForTimeout(500);
    await cleanup(page);
    await page.screenshot({ path: path.join(OUT, `board-empty-${theme}.png`) });
    console.log('captured board-empty', theme);
  }

  // 5. Все четыре сочетания темы интерфейса и темы полотна.
  for (const ui of ['dark', 'light']) {
    for (const board of ['dark', 'light']) {
      await page.evaluate(({ uiTheme, boardTheme }) => {
        window.WBTheme.set(uiTheme);
        setBoardTheme(boardTheme);
      }, { uiTheme: ui, boardTheme: board });
      await page.waitForTimeout(450);
      await cleanup(page);
      await page.screenshot({ path: path.join(OUT, `board-combo-${ui}-${board}.png`) });
      console.log('captured combo', ui, board);
    }
  }

  // 6. Языковые кадры: uk/en/ru — менеджер (пустое состояние) и «О программе»
  // в обеих темах. Доску из шага 4 удаляем, чтобы менеджер снова показал
  // welcome-панель; после setLang менеджер перерисовывается не всегда — reload.
  await page.evaluate(() => {
    const pm = window.ProjectManager;
    pm.projects.projects.forEach((folder) => {
      folder.boards.slice().forEach((board) => pm.deleteBoard(folder.id, board.id));
    });
    pm.saveToStorage();
  });
  await page.evaluate(() => { window.location.href = 'manager.html'; });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1200);

  for (const lang of ['uk', 'en', 'ru']) {
    await page.evaluate((next) => { window.WBI18N.setLang(next); }, lang);
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1200);
    await cleanup(page);
    for (const theme of ['dark', 'light']) {
      await page.evaluate((next) => { window.WBTheme.set(next); }, theme);
      await page.waitForTimeout(400);
      await cleanup(page);
      await page.screenshot({ path: path.join(OUT, `manager-empty-${theme}-${lang}.png`) });
      console.log('captured manager-empty', theme, lang);
    }
    for (const theme of ['dark', 'light']) {
      await page.evaluate(async (next) => {
        window.WBTheme.set(next);
        if (!window.WBAbout) {
          await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'about.js';
            s.onload = resolve;
            s.onerror = reject;
            document.body.appendChild(s);
          });
        }
        window.WBAbout.open();
      }, theme);
      await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(OUT, `about-${theme}-${lang}.png`) });
      console.log('captured about', theme, lang);
      await page.evaluate(() => { window.WBAbout.close(); });
      await page.waitForTimeout(300);
    }
  }

  await app.close();
  console.log('done');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
