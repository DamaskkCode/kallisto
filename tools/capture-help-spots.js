/* Снимает настоящие элементы интерфейса (панели, меню, диалоги) и сохраняет их
 * отдельными PNG. В руководстве эти куски накладываются поверх полного
 * скриншота приложения — получается «как в жизни», без рисованных копий.
 *
 * Требуется Playwright:
 *   npm install --no-save playwright
 *   node tools/capture-help-spots.js
 *
 * На выходе:
 *   help/ui-*.png               — вырезанные реальные панели (тема × язык)
 *   help/help-spots.json        — прямоугольники элементов по языкам
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { _electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'help');
const MANIFEST = path.join(OUT, 'help-spots.json');
fs.mkdirSync(OUT, { recursive: true });

const MANAGER_HOTSPOTS = {
  menu: '#win-menu-btn',
  header: '.manager-header',
  search: '#board-search-input',
  sidebar: '.folder-nav',
  addCard: '.board-add-card',
  backup: '.backup-widget',
  theme: '#theme-toggle-button',
  lang: '[data-lang-switcher]',
  list: '#boards-list'
};

const BOARD_HOTSPOTS = {
  menu: '#win-menu-btn',
  select: '[data-tool="select"]',
  pen: '[data-tool="pen"]',
  laser: '[data-tool="laser"]',
  // З 1.2.1 кнопки linii/ polyline/ curve — у flyout «Группа линий»:
  // на рельсе лишається лише кнопка-перемикач.
  line: '#line-menu-toggle',
  connector: '[data-tool="connector"]',
  eraser: '[data-tool="eraser"]',
  eyedropper: '[data-tool="eyedropper"]',
  shapes: '#shape-menu-toggle',
  emoji: '#emoji-menu-toggle',
  text: '#text-tool',
  video: '#video-tool',
  image: '#image-tool',
  graph: '#graph-tool',
  shortcuts: '#shortcut-settings-button',
  export: '#export-button',
  layers: '#layers-button',
  theme: '#theme-toggle-button',
  settings: '#board-settings-button',
  undo: '#undo-button',
  redo: '#redo-button',
  history: '#history-button',
  presentation: '#presentation-button',
  zoom: '.zoom-controls',
  zoomFit: '#zoom-fit',
  modeChip: '#board-mode-chip',
  statusbar: '.statusbar',
  rail: '.tool-rail',
  utility: '.utility-rail',
  context: '#context-toolbar',
  work: '.work-area'
};

const MANAGER_PANELS = [
  { key: 'newboard', trigger: '.board-add-card', target: '#new-board-dialog', targets: { title: '#new-board-title', create: '#new-board-create' } }
];

const BOARD_PANELS = [
  {
    // Випадаюче меню групи ліній (1.2.1): одна кнопка — три інструменти.
    key: 'line', trigger: '#line-menu-toggle', target: '#line-menu',
    targets: {
      line: '.line-choice[data-tool="line"]',
      polyline: '.line-choice[data-tool="polyline"]',
      curve: '.line-choice[data-tool="curve"]'
    }
  },
  {
    key: 'shapes', trigger: '#shape-menu-toggle', target: '#shape-menu',
    targets: { catalog: '#shape-catalog', rectangle: '.shape-choice[data-shape-tool="rectangle"]' }
  },
  {
    key: 'emoji', trigger: '#emoji-menu-toggle', target: '#emoji-menu',
    targets: { catalog: '#emoji-catalog', smiley: '#emoji-catalog .emoji-choice[data-emoji="\u{1F600}"]' }
  },
  { key: 'export', trigger: '#export-button', target: '#export-dialog', targets: { formats: '.export-format-choices' } },
  {
    key: 'settings', trigger: '#board-settings-button', target: '#board-settings-dialog',
    targets: {
      canvasTheme: '.theme-choice-grid',
      canvasThemeDark: '.theme-choice[data-board-theme="dark"]',
      surface: '#surface-picker',
      surfaceColor: '#surface-swatches > *',
      surfaceTexture: '#surface-textures > *'
    }
  },
  { key: 'shortcuts', trigger: '#shortcut-settings-button', target: '#shortcut-dialog', targets: { list: '#shortcut-bindings-list' } },
  { key: 'layers', trigger: '#layers-button', target: '#layers-panel', targets: { list: '#layers-list' } },
  { key: 'history', trigger: '#history-button', target: '#version-restore-dialog', targets: { list: '#version-restore-list' } }
];

// Варианты диалога настроек, прокрученные к нужному разделу.
const SETTINGS_VARIANTS = [
  { key: 'settings-mode', scroll: '.settings-segment', targets: { segment: '.settings-segment' } },
  { key: 'settings-format', scroll: '#document-settings-section', document: true, targets: { size: '.page-size-card', count: '#page-count-plus' } },
  { key: 'settings-grid', scroll: '#grid-section', targets: { choice: '.grid-choice' } }
];

/**
 * Возвращает доску в исходный вид: бесконечный лист, масштаб 100 %, камера
 * в центре. Без этого снимок может уехать (например, после переключения
 * режима страницы в настройках) и геометрия сцен перестанет совпадать.
 */
async function resetBoardView(page) {
  await page.evaluate(() => {
    if (typeof state === 'undefined' || !state || !state.camera) return;
    if (typeof setPageMode === 'function' && state.page && state.page.mode !== 'infinite') {
      setPageMode('infinite');
    }
    const stage = document.querySelector('#canvas-container');
    if (stage) {
      state.camera.x = stage.clientWidth / 2;
      state.camera.y = stage.clientHeight / 2;
      state.camera.zoom = 1;
    }
    if (typeof redraw === 'function') redraw();
  });
}

async function cleanup(page) {
  await page.evaluate(() => {
    if (typeof closeAllPopovers === 'function') closeAllPopovers();
    if (typeof closeLayersPanel === 'function') closeLayersPanel();
    document.querySelectorAll('.help-hint, .manager-toast, .draft-banner, .presentation-toast, .toast, #canvas-hint').forEach((node) => node.remove());
    document.querySelectorAll('dialog[open]').forEach((dialog) => { try { dialog.close(); } catch (error) {} });
    document.querySelectorAll('#shape-menu, #emoji-menu, #layers-panel, .tool-flyout').forEach((node) => node.setAttribute('hidden', ''));
    ['help-dialog', 'help-lightbox', 'about-dialog'].forEach((id) => {
      const dialog = document.getElementById(id);
      if (dialog && dialog.open) { try { dialog.close(); } catch (error) {} }
    });
  });
  await resetBoardView(page);
}

async function measure(page, selector) {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) };
  }, selector);
}

async function dump(page, selectors) {
  const result = {};
  for (const [key, selector] of Object.entries(selectors)) {
    const value = await measure(page, selector);
    if (value) result[key] = value;
  }
  return result;
}

async function openTarget(page, item) {
  return page.evaluate(({ trigger, target }) => {
    const button = document.querySelector(trigger);
    if (!button) return false;
    const element = document.querySelector(target);
    const visible = () => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return !element.hasAttribute('hidden') && getComputedStyle(element).display !== 'none' && rect.width > 4;
    };
    button.click();
    if (!visible()) button.click();
    return true;
  }, item);
}

async function captureBase(page, name, theme, lang) {
  await cleanup(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, name + '-' + theme + '-' + lang + '.png') });
  console.log('  ✓', name, theme, lang);
}

/** Ждёт, пока картинки внутри панели (эмодзи Apple) действительно загрузились. */
async function waitPanelImages(page, selector) {
  await page.evaluate(async (sel) => {
    const root = document.querySelector(sel);
    if (!root) return;
    const images = Array.from(root.querySelectorAll('img'));
    images.forEach((image) => { image.loading = 'eager'; });
    const loaded = images.map((image) => (image.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      })));
    await Promise.race([
      Promise.all(loaded),
      new Promise((resolve) => setTimeout(resolve, 4000))
    ]);
  }, selector);
  await page.waitForTimeout(200);
}

async function capturePanel(page, item, theme, lang, manifest) {  await cleanup(page);
  await page.waitForTimeout(200);
  if (!await openTarget(page, item)) {
    console.log('  ! нет триггера', item.key);
    return;
  }
  await page.waitForTimeout(650);
  // Панель всегда снимается сверху: прокрутка из прошлого варианта сбила бы
  // и снимок, и координаты её элементов. Прокрутка живёт во внутреннем
  // контейнере (например, .board-settings-content), а не в самом диалоге.
  await page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return;
    root.scrollTop = 0;
    root.querySelectorAll('*').forEach((element) => {
      if (element.scrollTop) element.scrollTop = 0;
    });
  }, item.target);
  await page.waitForTimeout(150);
  const rect = await measure(page, item.target);
  if (!rect) {
    console.log('  ! не открылся', item.key);
    return;
  }
  await waitPanelImages(page, item.target);
  const file = 'ui-' + item.key + '-' + theme + '-' + lang + '.png';
  await page.locator(item.target).screenshot({ path: path.join(OUT, file) });
  const targets = {};
  for (const [name, selector] of Object.entries(item.targets || {})) {
    const value = await measure(page, selector);
    if (value) targets[name] = value;
  }
  manifest[item.key] = manifest[item.key] || {};
  manifest[item.key][lang] = { rect, targets };
  console.log('  ✓', item.key, theme, lang);
}

async function captureSettingsVariants(page, theme, lang, manifest) {
  await cleanup(page);
  await page.waitForTimeout(200);
  await openTarget(page, { trigger: '#board-settings-button', target: '#board-settings-dialog' });
  await page.waitForTimeout(650);
  for (const variant of SETTINGS_VARIANTS) {
    if (variant.document) {
      const switched = await page.evaluate(() => {
        const button = document.querySelector('#board-settings-dialog [data-page-mode="document"]');
        if (!button) return false;
        button.click();
        return true;
      });
      if (switched) await page.waitForTimeout(500);
    }
    const scrolled = await page.evaluate((selector) => {
      const element = document.querySelector(selector);
      if (!element) return false;
      element.scrollIntoView({ block: 'center' });
      return true;
    }, variant.scroll);
    if (!scrolled) {
      console.log('  ! нет раздела', variant.key);
      continue;
    }
    await page.waitForTimeout(450);
    const rect = await measure(page, '#board-settings-dialog');
    if (!rect) continue;
    const file = 'ui-' + variant.key + '-' + theme + '-' + lang + '.png';
    await page.locator('#board-settings-dialog').screenshot({ path: path.join(OUT, file) });
    const targets = {};
    for (const [name, selector] of Object.entries(variant.targets || {})) {
      const value = await measure(page, selector);
      if (value) targets[name] = value;
    }
    manifest[variant.key] = manifest[variant.key] || {};
    manifest[variant.key][lang] = { rect, targets };
    console.log('  ✓', variant.key, theme, lang);
  }
  await page.evaluate(() => {
    const button = document.querySelector('#board-settings-dialog [data-page-mode="infinite"]');
    if (button) button.click();
  });
  await page.waitForTimeout(300);
}

/**
 * Единичная окружность: создаём её по-настоящему и снимаем прямоугольник
 * объекта на экране. Дальше рамка в демонстрации совпадает с объектом.
 */
async function measureUnitCircle(page) {
  await cleanup(page);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const button = document.querySelector('#graph-menu-caret');
    if (button) button.click();
  });
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    const choice = document.querySelector('.graph-choice[data-graph-mode="unit-circle"]');
    if (choice) choice.click();
  });
  await page.waitForTimeout(600);
  const rect = await page.evaluate(() => {
    const layer = state.layers.find((item) => item.id === state.activeLayerId);
    const object = layer && layer.objects[layer.objects.length - 1];
    if (!object || object.mode !== 'unit-circle') return null;
    const canvas = document.querySelector('#canvas').getBoundingClientRect();
    const zoom = state.camera.zoom || 1;
    return {
      x: Math.round(canvas.left + object.x * zoom + state.camera.x),
      y: Math.round(canvas.top + object.y * zoom + state.camera.y),
      w: Math.round(object.width * zoom),
      h: Math.round(object.height * zoom)
    };
  });
  // Объект нужен только для замера — убираем, чтобы следующий снимок был чистым.
  await page.evaluate(() => {
    const layer = state.layers.find((item) => item.id === state.activeLayerId);
    if (layer && layer.objects.length) layer.objects.pop();
    state.selected = null;
    state.selectedIds.clear();
    redraw();
  });
  await page.waitForTimeout(200);
  return rect;
}

(async () => {
  const profile = path.join(process.env.TEMP || ROOT, 'kallisto-help-ui');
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

  const themes = ['dark', 'light'];
  const langs = ['uk', 'en', 'ru'];
  const manifest = { hotspots: { board: {}, manager: {} }, panels: {} };

  for (const theme of themes) {
    for (const lang of langs) {
      await page.evaluate(({ nextTheme, nextLang }) => {
        window.WBTheme.set(nextTheme);
        setLang(nextLang);
      }, { nextTheme: theme, nextLang: lang });
      await page.waitForTimeout(700);
      await cleanup(page);
      console.log('manager', theme, lang);
      manifest.hotspots.manager[lang] = await dump(page, MANAGER_HOTSPOTS);
      await captureBase(page, 'manager', theme, lang);
      await capturePanel(page, MANAGER_PANELS[0], theme, lang, manifest.panels);
    }
  }

  await page.evaluate(() => { window.location.href = 'index.html'; });
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(2000);

  for (const theme of themes) {
    for (const lang of langs) {
      await page.evaluate(({ nextTheme, nextLang }) => {
        window.WBTheme.set(nextTheme);
        setLang(nextLang);
      }, { nextTheme: theme, nextLang: lang });
      await page.waitForTimeout(700);
      await cleanup(page);
      console.log('board', theme, lang);
      manifest.hotspots.board[lang] = await dump(page, BOARD_HOTSPOTS);
      await captureBase(page, 'board', theme, lang);
      for (const item of BOARD_PANELS) await capturePanel(page, item, theme, lang, manifest.panels);
      await captureSettingsVariants(page, theme, lang, manifest.panels);
      const unitCircle = await measureUnitCircle(page);
      if (unitCircle) manifest.hotspots.board[lang].unitCircle = unitCircle;
    }
  }

  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  console.log('manifest saved:', path.relative(ROOT, MANIFEST));
  await app.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
