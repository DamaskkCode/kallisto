/* help-spots.js — геометрия настоящего интерфейса для демонстраций.
 *
 * Прямоугольники кнопок и панелей сняты с окна 1440×900. Набор свой для
 * каждого языка: подписи в шапке и на панелях меняют ширину элементов,
 * поэтому «клик сюда» должен указывать точно на кнопку.
 *
 * Файл создаётся автоматически скриптом tools/generate-help-spots.js.
 */
(function (global) {
    'use strict';

    global.WB_HELP_SPOTS = {
        hotspots: {
            board: {
                uk: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    select: { x: 6, y: 110, w: 44, h: 38 },
                    pen: { x: 6, y: 150, w: 44, h: 38 },
                    laser: { x: 6, y: 190, w: 44, h: 38 },
                    line: { x: 6, y: 230, w: 32, h: 38 },
                    connector: { x: 6, y: 270, w: 44, h: 38 },
                    eraser: { x: 6, y: 310, w: 44, h: 38 },
                    eyedropper: { x: 6, y: 350, w: 44, h: 38 },
                    shapes: { x: 6, y: 409, w: 44, h: 38 },
                    emoji: { x: 6, y: 449, w: 44, h: 38 },
                    text: { x: 6, y: 621, w: 44, h: 38 },
                    video: { x: 6, y: 661, w: 44, h: 38 },
                    image: { x: 6, y: 701, w: 44, h: 38 },
                    graph: { x: 6, y: 741, w: 32, h: 38 },
                    shortcuts: { x: 6, y: 804, w: 44, h: 38 },
                    export: { x: 1409, y: 110, w: 30, h: 30 },
                    layers: { x: 1409, y: 148, w: 30, h: 30 },
                    theme: { x: 1409, y: 186, w: 30, h: 30 },
                    settings: { x: 1409, y: 224, w: 30, h: 30 },
                    undo: { x: 819, y: 53, w: 106, h: 32 },
                    redo: { x: 933, y: 53, w: 109, h: 32 },
                    history: { x: 1050, y: 53, w: 82, h: 32 },
                    presentation: { x: 1140, y: 53, w: 122, h: 32 },
                    zoom: { x: 1241, y: 811, w: 150, h: 38 },
                    zoomFit: { x: 1358, y: 816, w: 28, h: 28 },
                    modeChip: { x: 14, y: 870, w: 122, h: 25 },
                    statusbar: { x: 0, y: 864, w: 1440, h: 36 },
                    rail: { x: 0, y: 98, w: 56, h: 766 },
                    utility: { x: 1406, y: 98, w: 34, h: 766 },
                    context: { x: 56, y: 98, w: 1350, h: 51 },
                    work: { x: 56, y: 98, w: 1350, h: 766 },
                    unitCircle: { x: 490, y: 266, w: 482, h: 482 }
                },
                en: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    select: { x: 6, y: 110, w: 44, h: 38 },
                    pen: { x: 6, y: 150, w: 44, h: 38 },
                    laser: { x: 6, y: 190, w: 44, h: 38 },
                    line: { x: 6, y: 230, w: 32, h: 38 },
                    connector: { x: 6, y: 270, w: 44, h: 38 },
                    eraser: { x: 6, y: 310, w: 44, h: 38 },
                    eyedropper: { x: 6, y: 350, w: 44, h: 38 },
                    shapes: { x: 6, y: 409, w: 44, h: 38 },
                    emoji: { x: 6, y: 449, w: 44, h: 38 },
                    text: { x: 6, y: 621, w: 44, h: 38 },
                    video: { x: 6, y: 661, w: 44, h: 38 },
                    image: { x: 6, y: 701, w: 44, h: 38 },
                    graph: { x: 6, y: 741, w: 32, h: 38 },
                    shortcuts: { x: 6, y: 804, w: 44, h: 38 },
                    export: { x: 1409, y: 110, w: 30, h: 30 },
                    layers: { x: 1409, y: 148, w: 30, h: 30 },
                    theme: { x: 1409, y: 186, w: 30, h: 30 },
                    settings: { x: 1409, y: 224, w: 30, h: 30 },
                    undo: { x: 916, y: 53, w: 68, h: 32 },
                    redo: { x: 992, y: 53, w: 67, h: 32 },
                    history: { x: 1067, y: 53, w: 104, h: 32 },
                    presentation: { x: 1179, y: 53, w: 122, h: 32 },
                    zoom: { x: 1241, y: 811, w: 150, h: 38 },
                    zoomFit: { x: 1358, y: 816, w: 28, h: 28 },
                    modeChip: { x: 14, y: 870, w: 87, h: 25 },
                    statusbar: { x: 0, y: 864, w: 1440, h: 36 },
                    rail: { x: 0, y: 98, w: 56, h: 766 },
                    utility: { x: 1406, y: 98, w: 34, h: 766 },
                    context: { x: 56, y: 98, w: 1350, h: 51 },
                    work: { x: 56, y: 98, w: 1350, h: 766 },
                    unitCircle: { x: 490, y: 266, w: 482, h: 482 }
                },
                ru: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    select: { x: 6, y: 110, w: 44, h: 38 },
                    pen: { x: 6, y: 150, w: 44, h: 38 },
                    laser: { x: 6, y: 190, w: 44, h: 38 },
                    line: { x: 6, y: 230, w: 32, h: 38 },
                    connector: { x: 6, y: 270, w: 44, h: 38 },
                    eraser: { x: 6, y: 310, w: 44, h: 38 },
                    eyedropper: { x: 6, y: 350, w: 44, h: 38 },
                    shapes: { x: 6, y: 409, w: 44, h: 38 },
                    emoji: { x: 6, y: 449, w: 44, h: 38 },
                    text: { x: 6, y: 621, w: 44, h: 38 },
                    video: { x: 6, y: 661, w: 44, h: 38 },
                    image: { x: 6, y: 701, w: 44, h: 38 },
                    graph: { x: 6, y: 741, w: 32, h: 38 },
                    shortcuts: { x: 6, y: 804, w: 44, h: 38 },
                    export: { x: 1409, y: 110, w: 30, h: 30 },
                    layers: { x: 1409, y: 148, w: 30, h: 30 },
                    theme: { x: 1409, y: 186, w: 30, h: 30 },
                    settings: { x: 1409, y: 224, w: 30, h: 30 },
                    undo: { x: 871, y: 53, w: 93, h: 32 },
                    redo: { x: 972, y: 53, w: 99, h: 32 },
                    history: { x: 1079, y: 53, w: 80, h: 32 },
                    presentation: { x: 1166, y: 53, w: 115, h: 32 },
                    zoom: { x: 1241, y: 811, w: 150, h: 38 },
                    zoomFit: { x: 1358, y: 816, w: 28, h: 28 },
                    modeChip: { x: 14, y: 870, w: 114, h: 25 },
                    statusbar: { x: 0, y: 864, w: 1440, h: 36 },
                    rail: { x: 0, y: 98, w: 56, h: 766 },
                    utility: { x: 1406, y: 98, w: 34, h: 766 },
                    context: { x: 56, y: 98, w: 1350, h: 51 },
                    work: { x: 56, y: 98, w: 1350, h: 766 },
                    unitCircle: { x: 490, y: 266, w: 482, h: 482 }
                },
            },
            manager: {
                uk: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    header: { x: 0, y: 40, w: 1440, h: 60 },
                    search: { x: 308, y: 168, w: 1104, h: 38 },
                    sidebar: { x: 0, y: 100, w: 280, h: 800 },
                    addCard: { x: 308, y: 298, w: 264, h: 208 },
                    backup: { x: 1006, y: 59, w: 410, h: 22 },
                    theme: { x: 739, y: 53, w: 34, h: 34 },
                    lang: { x: 843, y: 54, w: 146, h: 32 },
                    list: { x: 308, y: 245, w: 1104, h: 261 }
                },
                en: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    header: { x: 0, y: 40, w: 1440, h: 60 },
                    search: { x: 308, y: 168, w: 1104, h: 38 },
                    sidebar: { x: 0, y: 100, w: 280, h: 800 },
                    addCard: { x: 308, y: 298, w: 264, h: 208 },
                    backup: { x: 1160, y: 59, w: 256, h: 22 },
                    theme: { x: 921, y: 53, w: 34, h: 34 },
                    lang: { x: 1025, y: 54, w: 117, h: 32 },
                    list: { x: 308, y: 245, w: 1104, h: 261 }
                },
                ru: {
                    menu: { x: 8, y: 4, w: 32, h: 32 },
                    header: { x: 0, y: 40, w: 1440, h: 60 },
                    search: { x: 308, y: 169, w: 1104, h: 38 },
                    sidebar: { x: 0, y: 100, w: 280, h: 800 },
                    addCard: { x: 308, y: 299, w: 264, h: 208 },
                    backup: { x: 1040, y: 58, w: 376, h: 23 },
                    theme: { x: 799, y: 53, w: 34, h: 34 },
                    lang: { x: 903, y: 54, w: 119, h: 32 },
                    list: { x: 308, y: 246, w: 1104, h: 261 }
                },
            },
        },

        panels: {
            "newboard": {
                uk: { rect: { x: 360, y: 220, w: 720, h: 459 }, targets: {
                    title: { x: 387, y: 346, w: 666, h: 44 },
                    create: { x: 921, y: 621, w: 132, h: 40 }
                } },
                en: { rect: { x: 360, y: 220, w: 720, h: 459 }, targets: {
                    title: { x: 387, y: 346, w: 666, h: 44 },
                    create: { x: 921, y: 621, w: 132, h: 40 }
                } },
                ru: { rect: { x: 360, y: 220, w: 720, h: 460 }, targets: {
                    title: { x: 387, y: 346, w: 666, h: 44 },
                    create: { x: 921, y: 621, w: 132, h: 40 }
                } }
            },
            "line": {
                uk: { rect: { x: 56, y: 230, w: 224, h: 166 }, targets: {
                    line: { x: 69, y: 267, w: 198, h: 36 },
                    polyline: { x: 69, y: 307, w: 198, h: 36 },
                    curve: { x: 69, y: 347, w: 198, h: 36 }
                } },
                en: { rect: { x: 56, y: 230, w: 224, h: 166 }, targets: {
                    line: { x: 69, y: 267, w: 198, h: 36 },
                    polyline: { x: 69, y: 307, w: 198, h: 36 },
                    curve: { x: 69, y: 347, w: 198, h: 36 }
                } },
                ru: { rect: { x: 56, y: 230, w: 224, h: 166 }, targets: {
                    line: { x: 69, y: 267, w: 198, h: 36 },
                    polyline: { x: 69, y: 307, w: 198, h: 36 },
                    curve: { x: 69, y: 347, w: 198, h: 36 }
                } }
            },
            "shapes": {
                uk: { rect: { x: 56, y: 98, w: 290, h: 741 }, targets: {
                    catalog: { x: 69, y: 171, w: 264, h: 655 },
                    rectangle: { x: 69, y: 202, w: 60, h: 60 }
                } },
                en: { rect: { x: 56, y: 98, w: 290, h: 741 }, targets: {
                    catalog: { x: 69, y: 171, w: 264, h: 655 },
                    rectangle: { x: 69, y: 202, w: 60, h: 60 }
                } },
                ru: { rect: { x: 56, y: 98, w: 290, h: 741 }, targets: {
                    catalog: { x: 69, y: 171, w: 264, h: 655 },
                    rectangle: { x: 69, y: 202, w: 60, h: 60 }
                } }
            },
            "emoji": {
                uk: { rect: { x: 56, y: 449, w: 320, h: 548 }, targets: {
                    catalog: { x: 69, y: 482, w: 294, h: 502 },
                    smiley: { x: 69, y: 505, w: 37, h: 37 }
                } },
                en: { rect: { x: 56, y: 449, w: 320, h: 548 }, targets: {
                    catalog: { x: 69, y: 482, w: 294, h: 502 },
                    smiley: { x: 69, y: 505, w: 37, h: 37 }
                } },
                ru: { rect: { x: 56, y: 449, w: 320, h: 548 }, targets: {
                    catalog: { x: 69, y: 482, w: 294, h: 502 },
                    smiley: { x: 69, y: 505, w: 37, h: 37 }
                } }
            },
            "export": {
                uk: { rect: { x: 300, y: 60, w: 840, h: 780 }, targets: {
                    formats: { x: 325, y: 652, w: 787, h: 59 }
                } },
                en: { rect: { x: 300, y: 60, w: 840, h: 780 }, targets: {
                    formats: { x: 325, y: 652, w: 787, h: 59 }
                } },
                ru: { rect: { x: 300, y: 60, w: 840, h: 780 }, targets: {
                    formats: { x: 325, y: 652, w: 787, h: 59 }
                } }
            },
            "settings": {
                uk: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    canvasTheme: { x: 533, y: 392, w: 600, h: 66 },
                    canvasThemeDark: { x: 838, y: 392, w: 295, h: 66 },
                    surface: { x: 533, y: 503, w: 600, h: 371 },
                    surfaceColor: { x: 533, y: 591, w: 69, h: 69 },
                    surfaceTexture: { x: 533, y: 696, w: 143, h: 84 }
                } },
                en: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    canvasTheme: { x: 533, y: 392, w: 600, h: 66 },
                    canvasThemeDark: { x: 838, y: 392, w: 295, h: 66 },
                    surface: { x: 533, y: 495, w: 600, h: 371 },
                    surfaceColor: { x: 533, y: 584, w: 69, h: 69 },
                    surfaceTexture: { x: 533, y: 689, w: 143, h: 84 }
                } },
                ru: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    canvasTheme: { x: 533, y: 392, w: 600, h: 66 },
                    canvasThemeDark: { x: 838, y: 392, w: 295, h: 66 },
                    surface: { x: 533, y: 495, w: 600, h: 371 },
                    surfaceColor: { x: 533, y: 584, w: 69, h: 69 },
                    surfaceTexture: { x: 533, y: 689, w: 143, h: 84 }
                } }
            },
            "shortcuts": {
                uk: { rect: { x: 340, y: 63, w: 760, h: 774 }, targets: {
                    list: { x: 361, y: 213, w: 718, h: 551 }
                } },
                en: { rect: { x: 340, y: 63, w: 760, h: 774 }, targets: {
                    list: { x: 361, y: 213, w: 718, h: 551 }
                } },
                ru: { rect: { x: 340, y: 63, w: 760, h: 774 }, targets: {
                    list: { x: 361, y: 213, w: 718, h: 551 }
                } }
            },
            "layers": {
                uk: { rect: { x: 1094, y: 110, w: 300, h: 250 }, targets: {
                    list: { x: 1095, y: 162, w: 298, h: 144 }
                } },
                en: { rect: { x: 1094, y: 110, w: 300, h: 250 }, targets: {
                    list: { x: 1095, y: 162, w: 298, h: 144 }
                } },
                ru: { rect: { x: 1094, y: 110, w: 300, h: 250 }, targets: {
                    list: { x: 1095, y: 162, w: 298, h: 144 }
                } }
            },
            "history": {
                uk: { rect: { x: 440, y: 354, w: 560, h: 192 }, targets: {
                } },
                en: { rect: { x: 440, y: 354, w: 560, h: 192 }, targets: {
                } },
                ru: { rect: { x: 440, y: 354, w: 560, h: 192 }, targets: {
                } }
            },
            "settings-mode": {
                uk: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    segment: { x: 533, y: 285, w: 600, h: 70 }
                } },
                en: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    segment: { x: 533, y: 285, w: 600, h: 70 }
                } },
                ru: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    segment: { x: 533, y: 285, w: 600, h: 70 }
                } }
            },
            "settings-format": {
                uk: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    size: { x: 533, y: 318, w: 193, h: 91 },
                    count: { x: 1088, y: 557, w: 28, h: 26 }
                } },
                en: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    size: { x: 533, y: 318, w: 193, h: 91 },
                    count: { x: 1088, y: 557, w: 28, h: 26 }
                } },
                ru: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    size: { x: 533, y: 318, w: 193, h: 91 },
                    count: { x: 1088, y: 557, w: 28, h: 26 }
                } }
            },
            "settings-grid": {
                uk: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    choice: { x: 533, y: 677, w: 143, h: 95 }
                } },
                en: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    choice: { x: 533, y: 676, w: 143, h: 95 }
                } },
                ru: { rect: { x: 270, y: 40, w: 900, h: 820 }, targets: {
                    choice: { x: 533, y: 676, w: 143, h: 95 }
                } }
            },
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
