/*
 * unit-circle-layout.js — разметка единичной окружности.
 *
 * Модуль общий для редактора и менеджера: сторона полотна и радиус круга
 * должны считаться одинаково, иначе превью в менеджере покажет не тот
 * рисунок, что на доске.
 *
 * Главное правило: круг занимает полотно целиком. Вокруг него остаётся
 * ровно столько места, сколько занимают подписи («sin», «cos», дроби π/2 и
 * 3π/2, значения 0, 1, −1) и наконечники осей. Раньше вокруг круга
 * резервировалось фиксированные 160 px, и почти половина объекта пустовала:
 * круг выглядел мелким, а место болталось.
 */
(function (global) {
    'use strict';

    /** Кольцо подписей углов вокруг круга. */
    const LABEL_RING = 26;
    /** Ось выходит за кольцо подписей: наконечник и имя «sin». */
    const AXIS_EXTRA = 32;
    /** Кегль имён осей (sin, cos). */
    const NAME_SIZE = 15;
    /** Кегль дробей углов (π/2, 3π/2). */
    const LABEL_SIZE = 15;
    /** Кегль значений осей (0, 1, −1). */
    const VALUE_SIZE = 14;
    /** Зазор между именем оси и наконечником. */
    const NAME_GAP = 4;
    /** Зазор между кругом и подписью угла сбоку. */
    const SIDE_GAP = 14;
    /** Зазор между дробью и её значением. */
    const PAIR_GAP = 9;
    /** Ширина символов с запасом: подписи не должны выходить за полотно. */
    const WIDTHS = { sin: 24, cos: 28, pi: 15, minusOne: 16, digit: 12 };
    /** Прямые тангенса/котангенса доходят до 1.85 радиуса. */
    const VALUE_LIMIT = 1.85;
    /**
     * Свободное место у края: точка √3 с подписью и имя оси за наконечником.
     * Имя «sin» стоит над концом оси, поэтому запас берём по его высоте
     * (NAME_GAP + NAME_SIZE×1.25), иначе подпись вылезала за полотно.
     */
    const VALUE_EDGE_MARGIN = 26;
    /**
     * Габариты карточки значений sin/cos (с запасом). Карточка стоит в углу
     * полотна, и круг не должен заезжать на неё — считаем по этой оценке,
     * чтобы радиус не зависел от измерения текста.
     */
    const VALUE_TABLE_WIDTH = 150;
    const VALUE_TABLE_HEIGHT = 76;

    /**
     * Место вокруг круга, которое занимают подписи.
     * Считается по настоящим кеглям: сверху имя «sin» над наконечником оси и
     * дробь π/2 над кругом, снизу дробь 3π/2, слева «π −1», справа «cos»
     * у наконечника оси и пара «0 1» у круга.
     */
    function labelMargin() {
        const extent = LABEL_RING + AXIS_EXTRA;
        const top = extent + NAME_GAP + Math.ceil(NAME_SIZE * 1.25);
        const bottom = Math.max(extent, LABEL_RING + 4 + Math.ceil(LABEL_SIZE * 1.5));
        const left = SIDE_GAP + WIDTHS.pi + PAIR_GAP + WIDTHS.minusOne;
        const right = Math.max(
            SIDE_GAP + WIDTHS.digit + PAIR_GAP + WIDTHS.digit,
            extent - 6 + WIDTHS.cos
        );
        return Math.ceil(Math.max(top, bottom, left, right));
    }

    /** Прямые тангенса/котангенса выходят за круг. */
    function hasValueLines(settings) {
        return Boolean(settings && (settings.showTangent || settings.showCotangent));
    }

    /** Сторона полотна под круг заданного радиуса. */
    function canvasSide(radius, settings) {
        let side = 2 * (radius + labelMargin());
        if (hasValueLines(settings)) {
            side = Math.max(side, 2 * (radius * VALUE_LIMIT + VALUE_EDGE_MARGIN));
        }
        return Math.ceil(side);
    }

    /**
     * Радиус круга по размеру полотна: круг занимает объект целиком.
     * Если включены прямые tg/ctg, они должны поместиться в полотно —
     * тогда круг уступает им место.
     */
    function radiusFor(width, height, settings) {
        const halfSize = Math.min(width, height) / 2;
        let radius = halfSize - labelMargin();
        if (hasValueLines(settings)) {
            radius = Math.min(radius, (halfSize - VALUE_EDGE_MARGIN) / VALUE_LIMIT);
        }
        return Math.max(12, radius);
    }

    global.UnitCircleLayout = {
        LABEL_RING,
        AXIS_EXTRA,
        NAME_SIZE,
        LABEL_SIZE,
        VALUE_SIZE,
        NAME_GAP,
        SIDE_GAP,
        PAIR_GAP,
        VALUE_LIMIT,
        VALUE_EDGE_MARGIN,
        VALUE_TABLE_WIDTH,
        VALUE_TABLE_HEIGHT,
        labelMargin,
        hasValueLines,
        canvasSide,
        radiusFor
    };
})(window);
