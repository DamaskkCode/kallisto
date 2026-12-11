/* Собирает help-spots.js из манифеста help/help-spots.json.
 *
 *   node tools/capture-help-spots.js
 *   node tools/generate-help-spots.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const source = path.join(ROOT, 'help', 'help-spots.json');
const target = path.join(ROOT, 'help-spots.js');
const manifest = JSON.parse(fs.readFileSync(source, 'utf8'));
const rect = (item) => '{ x: ' + item.x + ', y: ' + item.y + ', w: ' + item.w + ', h: ' + item.h + ' }';

const lines = [];
lines.push('/* help-spots.js — геометрия настоящего интерфейса для демонстраций.');
lines.push(' *');
lines.push(' * Прямоугольники кнопок и панелей сняты с окна 1440×900. Набор свой для');
lines.push(' * каждого языка: подписи в шапке и на панелях меняют ширину элементов,');
lines.push(' * поэтому «клик сюда» должен указывать точно на кнопку.');
lines.push(' *');
lines.push(' * Файл создаётся автоматически скриптом tools/generate-help-spots.js.');
lines.push(' */');
lines.push('(function (global) {');
lines.push("    'use strict';");
lines.push('');
lines.push('    global.WB_HELP_SPOTS = {');
lines.push('        hotspots: {');

for (const page of Object.keys(manifest.hotspots)) {
  lines.push('            ' + page + ': {');
  for (const lang of Object.keys(manifest.hotspots[page])) {
    const items = manifest.hotspots[page][lang];
    const keys = Object.keys(items);
    lines.push('                ' + lang + ': {');
    keys.forEach((key, index) => {
      lines.push('                    ' + key + ': ' + rect(items[key]) + (index < keys.length - 1 ? ',' : ''));
    });
    lines.push('                },');
  }
  lines.push('            },');
}

lines.push('        },');
lines.push('');
lines.push('        panels: {');
for (const key of Object.keys(manifest.panels)) {
  const entry = manifest.panels[key];
  const langs = Object.keys(entry);
  lines.push('            ' + JSON.stringify(key) + ': {');
  langs.forEach((lang, index) => {
    const item = entry[lang];
    lines.push('                ' + lang + ': { rect: ' + rect(item.rect) + ', targets: {');
    const targetKeys = Object.keys(item.targets || {});
    targetKeys.forEach((targetKey, targetIndex) => {
      lines.push('                    ' + targetKey + ': ' + rect(item.targets[targetKey]) + (targetIndex < targetKeys.length - 1 ? ',' : ''));
    });
    lines.push('                } }' + (index < langs.length - 1 ? ',' : ''));
  });
  lines.push('            },');
}
lines.push('        }');
lines.push('    };');
lines.push("})(typeof window !== 'undefined' ? window : globalThis);");
lines.push('');

fs.writeFileSync(target, lines.join('\n'));
console.log('help-spots.js:', lines.length, 'lines');
