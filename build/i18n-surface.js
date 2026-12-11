/*
 * build/i18n-surface.js — точечная правка словаря локализации.
 *
 * Добавляет новые ключи (тема полотна, поверхность, текстуры) и убирает
 * ключи удалённых блоков настроек («Тема інтерфейсу», «Колір штриха»).
 * Формат файла не меняется — правки вносятся точечно.
 *
 * Запуск: node build/i18n-surface.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'i18n-dict.js');

const ADD = {
    'Тема полотна': {
        uk: 'Тема полотна',
        en: 'Canvas theme',
        ru: 'Тема полотна'
    },
    'Впливає на колір штрихів, на розмітку й на тло навколо сторінок.': {
        uk: 'Впливає на колір штрихів, на розмітку й на тло навколо сторінок.',
        en: 'Affects stroke color, markup and the area around pages.',
        ru: 'Влияет на цвет штрихов, на разметку и на фон вокруг страниц.'
    },
    'Білий фон, темні штрихи': {
        uk: 'Білий фон, темні штрихи',
        en: 'White background, dark strokes',
        ru: 'Белый фон, тёмные штрихи'
    },
    'Темний фон, світлі штрихи': {
        uk: 'Темний фон, світлі штрихи',
        en: 'Dark background, light strokes',
        ru: 'Тёмный фон, светлые штрихи'
    },
    'Фон полотна': {
        uk: 'Фон полотна',
        en: 'Canvas background',
        ru: 'Фон полотна'
    },
    'Колір або текстура. На кольорі й текстурі розмітка недоступна.': {
        uk: 'Колір або текстура. На кольоровому та текстурному тлі розмітка недоступна.',
        en: 'A color or a texture. Markup is not available on colors and textures.',
        ru: 'Цвет или текстура. На цветном и текстурном фоне разметка недоступна.'
    },
    'Простий колір': {
        uk: 'Простий колір',
        en: 'Plain color',
        ru: 'Простой цвет'
    },
    'Текстури': {
        uk: 'Текстури',
        en: 'Textures',
        ru: 'Текстуры'
    },
    'Звичайний фон': {
        uk: 'Звичайний фон',
        en: 'Plain background',
        ru: 'Обычный фон'
    },
    'Білий або чорний, з розміткою': {
        uk: 'Білий або чорний, з розміткою',
        en: 'White or black, with markup',
        ru: 'Белый или чёрный, с разметкой'
    },
    'Розмітка': {
        uk: 'Розмітка',
        en: 'Markup',
        ru: 'Разметка'
    },
    'Сітка доступна лише на білому або чорному полотні.': {
        uk: 'Сітка доступна лише на білому або чорному полотні.',
        en: 'The grid is only available on a white or black canvas.',
        ru: 'Сетка доступна только на белом или чёрном полотне.'
    },
    'На кольорі й текстурі розмітка недоступна.': {
        uk: 'На кольоровому та текстурному тлі розмітка недоступна.',
        en: 'Markup is not available on colors and textures.',
        ru: 'На цветном и текстурном фоне разметка недоступна.'
    },
    'Не знайдено файли текстур: {files}. Скопіюйте їх у папку surfaces поруч із програмою.': {
        uk: 'Не знайдено файли текстур: {files}. Скопіюйте їх у папку surfaces поруч із програмою.',
        en: 'Texture files not found: {files}. Copy them into the surfaces folder next to the app.',
        ru: 'Не найдены файлы текстур: {files}. Скопируйте их в папку surfaces рядом с программой.'
    },
    'Стара папер': {
        uk: 'Пергамент',
        en: 'Old paper',
        ru: 'Пергамент'
    },
    'Школьна дошка': {
        uk: 'Школьна дошка',
        en: 'School blackboard',
        ru: 'Школьная доска'
    },
    'Папер холодного відтінку': {
        uk: 'Холодний папір',
        en: 'Cool-toned paper',
        ru: 'Холодная бумага'
    },
    'Папер теплого відтінку': {
        uk: 'Теплий папір',
        en: 'Warm-toned paper',
        ru: 'Тёплая бумага'
    },
    'Полотно': {
        uk: 'Полотно',
        en: 'Canvas',
        ru: 'Полотно'
    },
    'Корок': {
        uk: 'Корок',
        en: 'Cork',
        ru: 'Пробка'
    },
    'Світлий камінь': {
        uk: 'Світлий камінь',
        en: 'Light stone',
        ru: 'Светлый камень'
    },
    'Темний сланець': {
        uk: 'Темний сланець',
        en: 'Dark slate',
        ru: 'Тёмный сланец'
    },
    'Сірий': {
        uk: 'Сірий',
        en: 'Gray',
        ru: 'Серый'
    },
    'Рожевий': {
        uk: 'Рожевий',
        en: 'Pink',
        ru: 'Розовый'
    },
    'Жовтий': {
        uk: 'Жовтий',
        en: 'Yellow',
        ru: 'Жёлтый'
    },
    'Зелений': {
        uk: 'Зелений',
        en: 'Green',
        ru: 'Зелёный'
    },
    'Блакитний': {
        uk: 'Блакитний',
        en: 'Sky blue',
        ru: 'Голубой'
    },
    'Синій': {
        uk: 'Синій',
        en: 'Blue',
        ru: 'Синий'
    },
    'Фіолетовий': {
        uk: 'Фіолетовий',
        en: 'Violet',
        ru: 'Фиолетовый'
    },
    'Блакитний фон': {
        uk: 'Блакитний фон',
        en: 'Sky blue background',
        ru: 'Голубой фон'
    }
};

const REMOVE = [
    'Стиль фону',
    'Сітка не залежить від теми інтерфейсу.',
    'Тема інтерфейсу',
    'Сітка й аркуш зберігають свій вигляд.',
    'Світло-сірий інтерфейс',
    'Стандартна тема',
    'Колір штриха',
    'Реверсувати колір штриха під фон дошки',
    'Чорні штрихи стануть білими, кольорові не зміняться',
    'Кольори штрихів відповідають поточному фону.',
    'Дошка намальована для іншого фону. Увімкніть реверс, щоб штрихи було видно.'
];

function escapeKey(key) {
    return key.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

let text = fs.readFileSync(FILE, 'utf8');

// --- Удаление ключей ---
for (const key of REMOVE) {
    const pattern = new RegExp(
        '\\r?\\n    "' + escapeKey(key) + '": \\{[\\s\\S]*?\\r?\\n    \\},(?=\\r?\\n    "|$)',
        ''
    );
    const before = text;
    text = text.replace(pattern, '');
    if (before === text) console.warn('не найдено ключ для удаления:', key);
}

// --- Добавление ключей ---
const existing = new Set();
for (const match of text.matchAll(/^    "(.+?)": \{$/gm)) existing.add(match[1]);

const eol = text.includes('\r\n') ? '\r\n' : '\n';
const blocks = [];
for (const [key, values] of Object.entries(ADD)) {
    if (existing.has(key)) continue;
    blocks.push([
        '    "' + escapeKey(key) + '": {',
        '        "uk": ' + JSON.stringify(values.uk) + ',',
        '        "en": ' + JSON.stringify(values.en) + ',',
        '        "ru": ' + JSON.stringify(values.ru),
        '    },'
    ].join(eol));
}

if (blocks.length) {
    // Ключи добавляем в WB_I18N_DICT, а не в WB_I18N_PLURAL: в словаре
    // множественных форм t() их не найдёт.
    const anchor = eol + '};' + eol + '    global.WB_I18N_PLURAL = {';
    const index = text.indexOf(anchor);
    if (index === -1) throw new Error('не найдено границу словарей');
    text = text.slice(0, index) + ',' + eol + blocks.join(eol) + text.slice(index);
}

fs.writeFileSync(FILE, text, 'utf8');
console.log('добавлено ключей:', blocks.length);
