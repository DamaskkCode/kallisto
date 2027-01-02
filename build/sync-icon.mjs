// Проверяет build/icon.ico после сборки: все кадры 16..256 на месте.
// Раньше скрипт копировал ICO, пересобранный electron-builder, и мог потерять
// малые размеры; теперь иконка генерируется build/make-icon.ps1 целиком.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(root, 'build', 'icon.ico');
const REQUIRED = [16, 20, 24, 32, 48, 64, 128, 256];

if (!existsSync(target)) {
  console.error('icon.ico не найден:', target);
  process.exit(1);
}
const buf = readFileSync(target);
const count = buf.readUInt16LE(4);
const sizes = [];
for (let i = 0; i < count; i++) {
  const entry = 6 + i * 16;
  const width = buf[entry] === 0 ? 256 : buf[entry];
  sizes.push(width);
}
const missing = REQUIRED.filter(size => !sizes.includes(size));
if (missing.length) {
  console.error('В icon.ico нет размеров:', missing.join(', '), '— есть:', sizes.join(', '));
  process.exit(1);
}
console.log('icon.ico проверен:', sizes.join(', '));
