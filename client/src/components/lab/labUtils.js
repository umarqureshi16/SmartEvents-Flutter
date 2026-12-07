import API_BASE_URL from '../../apiConfig';

/** Stored picture paths start with /api/v1; point them at the configured API. */
export const resolveSrc = (src) => (src && src.startsWith('/api/v1/') ? API_BASE_URL + src.slice('/api/v1'.length) : src);

export const uid = () => Math.random().toString(36).slice(2, 10);

const images = new Map();
/** Loads a picture once (CORS-enabled so the canvas can be exported). */
export function loadImage(src) {
    const url = resolveSrc(src);
    if (!images.has(url)) {
        images.set(url, new Promise((resolve, reject) => {
            const img = new window.Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = () => { images.delete(url); reject(new Error('picture failed to load')); };
            img.src = url;
        }));
    }
    return images.get(url);
}

export const ARTBOARDS = [
    { id: 'stage', label: 'Stage backdrop 16:9', width: 1920, height: 1080 },
    { id: 'square', label: 'Square post 1:1', width: 1080, height: 1080 },
    { id: 'portrait', label: 'Portrait 4:5', width: 1080, height: 1350 },
    { id: 'a4', label: 'A4 landscape', width: 1754, height: 1240 },
];

/** Fonts in groups for the font picker. Web fonts come from Google Fonts (loaded by loadLabFonts). */
export const FONT_GROUPS = [
    ['Serif', ['Playfair Display', 'Cormorant Garamond', 'Cinzel', 'Lora', 'Georgia', 'Times New Roman', 'Palatino Linotype']],
    ['Sans serif', ['Montserrat', 'Poppins', 'Raleway', 'Josefin Sans', 'Arial', 'Verdana', 'Trebuchet MS']],
    ['Script & handwriting', ['Great Vibes', 'Dancing Script', 'Parisienne', 'Pacifico', 'Satisfy', 'Caveat', 'Allura', 'Brush Script MT']],
    ['Display', ['Bebas Neue', 'Lobster', 'Abril Fatface', 'Righteous', 'Courier New']],
    ['Urdu & Arabic', ['Noto Nastaliq Urdu', 'Amiri', 'Reem Kufi']],
];
export const FONTS = FONT_GROUPS.flatMap(([, list]) => list);
const SYSTEM_FONTS = new Set(['Georgia', 'Times New Roman', 'Palatino Linotype', 'Arial', 'Verdana', 'Trebuchet MS', 'Brush Script MT', 'Courier New']);
export const WEB_FONTS = FONTS.filter((f) => !SYSTEM_FONTS.has(f));
const ONLY_REGULAR = new Set(['Great Vibes', 'Parisienne', 'Pacifico', 'Satisfy', 'Allura', 'Bebas Neue', 'Lobster', 'Abril Fatface', 'Righteous']);

let fontsPromise = null;
/** Adds the web fonts to the page once and resolves when they can be drawn on the canvas. */
export function loadLabFonts() {
    if (fontsPromise) return fontsPromise;
    fontsPromise = new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        // Only ask for the weights each font has: Google Fonts refuses the whole list otherwise.
        const spec = (f) => `family=${f.replace(/ /g, '+')}${ONLY_REGULAR.has(f) ? '' : ':wght@400;700'}`;
        link.href = `https://fonts.googleapis.com/css2?${WEB_FONTS.map(spec).join('&')}&display=swap`;
        const done = () => Promise.all(WEB_FONTS.flatMap((f) => [document.fonts.load(`40px "${f}"`), document.fonts.load(`bold 40px "${f}"`)]))
            .catch(() => null).then(() => resolve(true));
        link.onload = done;
        link.onerror = () => resolve(false);
        document.head.appendChild(link);
    });
    return fontsPromise;
}

/* ---------------------------------------------------------------- shapes */

const regular = (n, turn = -Math.PI / 2) => Array.from({ length: n }, (_, i) => [Math.cos(turn + (i * 2 * Math.PI) / n), Math.sin(turn + (i * 2 * Math.PI) / n)]);
const heart = () => Array.from({ length: 72 }, (_, i) => {
    const t = (i / 72) * 2 * Math.PI;
    return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
});
const RAW = {
    triangle: () => [[0.5, 0], [1, 1], [0, 1]],
    diamond: () => [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
    pentagon: () => regular(5),
    hexagon: () => regular(6, 0),
    heart,
    bubble: () => [[0, 0], [1, 0], [1, 0.75], [0.42, 0.75], [0.22, 1], [0.26, 0.75], [0, 0.75]],
    chevron: () => [[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]],
};
export const POLY_SHAPES = Object.keys(RAW);

/** Points of a closed shape stretched to fill a w x h box. */
export function shapePoints(shape, w, h) {
    const pts = (RAW[shape] || RAW.triangle)();
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return pts.flatMap(([x, y]) => [((x - x0) / (x1 - x0 || 1)) * w, ((y - y0) / (y1 - y0 || 1)) * h]);
}

/** Freehand brushes: how each one draws. */
export const BRUSHES = {
    pen: { label: 'Pen', tension: 0.45, cap: 'round', size: 8 },
    pencil: { label: 'Pencil', tension: 0, cap: 'round', size: 3, opacity: 0.85 },
    marker: { label: 'Marker', tension: 0.4, cap: 'round', size: 22 },
    highlighter: { label: 'Highlighter', tension: 0.3, cap: 'square', size: 34, opacity: 0.4, op: 'multiply' },
    dashed: { label: 'Dashed', tension: 0.35, cap: 'round', size: 6, dash: true },
    eraser: { label: 'Eraser', tension: 0.4, cap: 'round', size: 40, op: 'destination-out' },
};

/**
 * Shrinks a picture file so it is at most `max` pixels on its longest side and
 * returns it as a data URL (PNG for pictures that may be see-through, else JPEG).
 */
export async function pictureToDataUrl(file, max = 1800) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const i = new window.Image();
            i.onload = () => resolve(i);
            i.onerror = () => reject(new Error('This file is not a picture.'));
            i.src = url;
        });
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const clear = /png|webp|gif|svg/.test(file.type);
        return { dataUrl: c.toDataURL(clear ? 'image/png' : 'image/jpeg', 0.88), width: c.width, height: c.height };
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** A sticker is a short emoji-only text layer (also ones saved before the "sticker" flag existed). */
export const isSticker = (l) => l.type === 'text' && (l.sticker || (String(l.text || '').length <= 4 && /^\p{Extended_Pictographic}/u.test(String(l.text || ''))));

/** Layers whose geometry is a list of points (scaled when resized). */
export const hasPoints = (l) => Array.isArray(l.points) && ['draw', 'line', 'arrow'].includes(l.type);
