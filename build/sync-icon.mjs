// Обновляет build/icon.ico результатом конвертации electron-builder.
// Запускается автоматически после npm run dist: electron-builder кладёт
// сконвертированный .ico в dist\.icon-ico\icon.ico.
import { existsSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'dist', '.icon-ico', 'icon.ico');
const target = join(root, 'build', 'icon.ico');

if (existsSync(source)) {
  copyFileSync(source, target);
  console.log('icon.ico обновлён:', target);
} else {
  console.warn('ico не найден (сборка не дошла до упаковки):', source);
}
