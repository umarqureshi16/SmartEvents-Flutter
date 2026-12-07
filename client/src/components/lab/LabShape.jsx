import React, { useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import { Rect, Ellipse, Text, Image as KImage, Group, Line, Star, Arrow } from 'react-konva';
import { loadImage, shapePoints, BRUSHES, isSticker } from './labUtils';

const GRADIENT_ENDS = {
    down: (_w, h) => [{ x: 0, y: 0 }, { x: 0, y: h }],
    right: (w) => [{ x: 0, y: 0 }, { x: w, y: 0 }],
    diagonal: (w, h) => [{ x: 0, y: 0 }, { x: w, y: h }],
};

/** Solid fill, two-colour gradient, or none. */
function fillOf(layer, w, h) {
    if (!layer.fill) return { fillEnabled: false };
    if (!layer.fill2) return { fill: layer.fill };
    const [start, end] = (GRADIENT_ENDS[layer.gradient] || GRADIENT_ENDS.down)(w, h);
    return { fillLinearGradientStartPoint: start, fillLinearGradientEndPoint: end, fillLinearGradientColorStops: [0, layer.fill, 1, layer.fill2], fillPriority: 'linear-gradient' };
}

function shadowOf(layer) {
    const s = layer.shadow;
    if (!s) return {};
    return { shadowEnabled: true, shadowColor: s.color || '#000000', shadowBlur: s.blur ?? 20, shadowOffsetX: s.x ?? 8, shadowOffsetY: s.y ?? 8, shadowOpacity: s.opacity ?? 0.35 };
}

function outlineOf(layer) {
    const w = layer.strokeWidth || 0;
    if (!layer.stroke || !w) return { strokeEnabled: false };
    return { stroke: layer.stroke, strokeWidth: w, dash: layer.dash ? [w * 3, w * 2] : undefined };
}

const hasFilters = (f) => f && (f.brightness || f.contrast || f.blur || f.grayscale || f.saturation || f.sepia);

function LabImage({ layer, shadow }) {
    const [img, setImg] = useState(null);
    const ref = useRef(null);
    useEffect(() => {
        let live = true;
        loadImage(layer.src).then((i) => live && setImg(i)).catch(() => live && setImg(null));
        return () => { live = false; };
    }, [layer.src]);

    // Picture adjustments need the picture drawn into a cache first.
    const f = layer.filters;
    useEffect(() => {
        const node = ref.current;
        if (!node || !img) return;
        if (!hasFilters(f)) {
            node.clearCache();
            node.filters([]);
        } else {
            const list = [];
            if (f.brightness) list.push(Konva.Filters.Brighten);
            if (f.contrast) list.push(Konva.Filters.Contrast);
            if (f.saturation) list.push(Konva.Filters.HSL);
            if (f.blur) list.push(Konva.Filters.Blur);
            if (f.grayscale) list.push(Konva.Filters.Grayscale);
            if (f.sepia) list.push(Konva.Filters.Sepia);
            node.cache({ pixelRatio: 1 });
            node.filters(list);
            node.brightness(f.brightness || 0);
            node.contrast(f.contrast || 0);
            node.saturation(f.saturation || 0);
            node.blurRadius(f.blur || 0);
        }
        node.getLayer()?.batchDraw();
    }, [img, f, layer.width, layer.height, layer.crop, layer.cornerRadius]);

    if (!img) return <Rect width={layer.width} height={layer.height} fill="#e5e7eb" stroke="#cbd5e1" dash={[8, 6]} />;
    return (
        <KImage ref={ref} image={img} width={layer.width} height={layer.height} crop={layer.crop || undefined} cornerRadius={layer.cornerRadius || 0}
            {...outlineOf(layer)} {...shadow} />
    );
}

function Freehand({ layer, shadow }) {
    const b = BRUSHES[layer.brush] || BRUSHES.pen;
    const w = layer.strokeWidth || b.size;
    return (
        <Line points={layer.points} stroke={layer.stroke || '#1f2a44'} strokeWidth={w} tension={b.tension} lineCap={b.cap} lineJoin="round"
            opacity={b.opacity ?? 1} globalCompositeOperation={b.op || 'source-over'} dash={b.dash ? [w * 2, w * 1.8] : undefined}
            hitStrokeWidth={Math.max(20, w)} listening={layer.brush !== 'eraser'} {...(layer.brush === 'eraser' ? {} : shadow)} />
    );
}

/** Draws one layer at its own origin (the page places and transforms it). */
export function LabShape({ layer, hidden = false, fontTick = 0 }) {
    const w = layer.width;
    const h = layer.height;
    const shadow = shadowOf(layer);
    const paint = { ...fillOf(layer, w, h), ...outlineOf(layer), ...shadow };
    let node = null;
    switch (layer.type) {
        case 'image': node = <LabImage layer={layer} shadow={shadow} />; break;
        case 'rect': node = <Rect width={w} height={h} cornerRadius={layer.cornerRadius || 0} {...paint} />; break;
        case 'arch': node = <Rect width={w} height={h} cornerRadius={[w / 2, w / 2, 0, 0]} {...paint} />; break;
        case 'ellipse': node = <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2} {...paint} />; break;
        case 'star': {
            const r = Math.min(w, h) / 2;
            node = <Star x={w / 2} y={h / 2} numPoints={layer.starPoints || 5} innerRadius={r * (layer.innerRatio || 0.45)} outerRadius={r} {...paint} />;
            break;
        }
        case 'poly': node = <Line points={shapePoints(layer.shape, w, h)} closed lineJoin="round" {...paint} />; break;
        case 'line': {
            const sw = layer.strokeWidth || 6;
            node = <Line points={layer.points || [0, h / 2, w, h / 2]} stroke={layer.stroke || layer.fill} strokeWidth={sw} lineCap="round" dash={layer.dash ? [sw * 2, sw * 2] : undefined} hitStrokeWidth={Math.max(24, sw)} {...shadow} />;
            break;
        }
        case 'arrow': {
            const sw = layer.strokeWidth || 6;
            node = <Arrow points={layer.points || [0, h / 2, w, h / 2]} stroke={layer.stroke || '#1f2a44'} fill={layer.stroke || '#1f2a44'} strokeWidth={sw} pointerLength={sw * 3.2} pointerWidth={sw * 3.2}
                pointerAtBeginning={Boolean(layer.headStart)} pointerAtEnding={layer.headEnd !== false} lineCap="round" lineJoin="round" dash={layer.dash ? [sw * 2, sw * 2] : undefined} hitStrokeWidth={Math.max(24, sw)} {...shadow} />;
            break;
        }
        case 'draw': node = <Freehand layer={layer} shadow={shadow} />; break;
        case 'text': {
            const sticker = isSticker(layer);
            node = (
                // Stickers (a single emoji) size to their glyph: a fixed width makes the canvas drop the emoji.
                <Text key={`${fontTick}-${layer.fontFamily}`} text={layer.text} width={sticker ? undefined : w} fontSize={layer.fontSize} fontFamily={layer.fontFamily}
                    fontStyle={layer.fontStyle || 'normal'} textDecoration={layer.textDecoration || ''} align={layer.align || 'left'}
                    letterSpacing={layer.letterSpacing || 0} lineHeight={layer.lineHeight || 1.15} fillAfterStrokeEnabled
                    {...(sticker ? { fill: '#000000' } : fillOf(layer, w, h))} {...outlineOf(layer)} {...shadow} />
            );
            break;
        }
        default: return null;
    }
    // Flipping mirrors the drawing inside its box, so the box itself stays put.
    return (
        <Group scaleX={layer.flipX ? -1 : 1} x={layer.flipX ? w : 0} scaleY={layer.flipY ? -1 : 1} y={layer.flipY ? h : 0} opacity={hidden ? 0 : 1}>
            {node}
        </Group>
    );
}
