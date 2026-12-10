import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Konva from 'konva';
import { Stage, Layer, Rect, Group, Transformer } from 'react-konva';
import { toast } from 'react-hot-toast';
import {
    ArrowLeft, Undo2, Redo2, Copy, ClipboardPaste, CopyPlus, Trash2, ChevronUp, ChevronDown, Scissors, Download,
    Save, Loader2, ZoomIn, ZoomOut, Square, Circle, Type, Minus, Star as StarIcon, Eye, EyeOff, Lock, Unlock,
    Image as ImageIcon, Layers as LayersIcon, Shapes, Search, Check, Maximize, MousePointer2, Hand, Pen, Pencil, Highlighter,
    Eraser, Brush, Triangle, Diamond, Hexagon, Pentagon, Heart, MoveUpRight, ImagePlus, Bold, Italic, Underline, Strikethrough,
    AlignLeft, AlignCenter, AlignRight, AlignJustify, AlignStartVertical, AlignCenterVertical, AlignEndVertical,
    AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, FlipHorizontal2, FlipVertical2, CaseUpper, CaseLower,
    CaseSensitive, Frame, MessageSquare, ChevronsRight, Spline,
} from 'lucide-react';
import axios from '../../api/axios';
import InspirationPanel from '../../components/lab/InspirationPanel';
import CropDialog from '../../components/lab/CropDialog';
import ColorField from '../../components/lab/ColorField';
import { LabShape } from '../../components/lab/LabShape';
import { uid, ARTBOARDS, FONT_GROUPS, BRUSHES, loadLabFonts, pictureToDataUrl, isSticker, hasPoints } from '../../components/lab/labUtils';

const STICKERS = ['🌸', '🌼', '🌹', '💐', '🪷', '🌿', '🎈', '🎀', '✨', '🕯️', '🪔', '🏮', '🌙', '⭐', '💍', '🎂', '🪑', '🎉', '❤️', '🕊️', '🦋', '🍃', '🎊', '💒'];
const EMPTY = { artboard: 'stage', width: 1920, height: 1080, background: '#f5efe6', layers: [] };

/** The tools on the left rail. Keys are keyboard shortcuts. */
const TOOLS = [
    { id: 'select', label: 'Select and move', key: 'v', Icon: MousePointer2 },
    { id: 'hand', label: 'Hand: move around the canvas (or hold Space)', key: 'h', Icon: Hand },
    { id: 'rect', label: 'Rectangle: drag to draw', key: 'r', Icon: Square },
    { id: 'ellipse', label: 'Ellipse: drag to draw (Shift for a circle)', key: 'o', Icon: Circle },
    { id: 'line', label: 'Line: drag to draw (Shift for straight angles)', key: 'l', Icon: Minus },
    { id: 'arrow', label: 'Arrow: drag to draw', key: 'a', Icon: MoveUpRight },
    { id: 'pen', label: 'Pen and brushes: draw freehand', key: 'p', Icon: Pen },
    { id: 'eraser', label: 'Eraser: rub out drawing and pictures', key: 'e', Icon: Eraser },
    { id: 'text', label: 'Text: click to type', key: 't', Icon: Type },
];
const DRAG_TOOLS = new Set(['rect', 'ellipse', 'line', 'arrow']);
const BRUSH_ICONS = { pen: Pen, pencil: Pencil, marker: Brush, highlighter: Highlighter, dashed: Spline };

const SHAPES = [
    ['rect', Square, 'Rectangle', {}],
    ['rounded', Square, 'Rounded panel', { cornerRadius: 40 }],
    ['ellipse', Circle, 'Circle', {}],
    ['triangle', Triangle, 'Triangle', {}],
    ['diamond', Diamond, 'Diamond', {}],
    ['pentagon', Pentagon, 'Pentagon', {}],
    ['hexagon', Hexagon, 'Hexagon', {}],
    ['star', StarIcon, 'Star', {}],
    ['heart', Heart, 'Heart', {}],
    ['bubble', MessageSquare, 'Speech bubble', {}],
    ['chevron', ChevronsRight, 'Chevron', {}],
    ['arch', ArchIcon, 'Arch', {}],
    ['frame', Frame, 'Frame (outline only)', {}],
    ['line', Minus, 'Line', {}],
    ['arrow', MoveUpRight, 'Arrow', {}],
];

const TEXT_PRESETS = {
    heading: { label: 'Heading', text: 'Mehndi Night', fontSize: 120, fontFamily: 'Playfair Display', fontStyle: 'bold', width: 1000 },
    sub: { label: 'Subheading', text: 'Ayesha & Ali · 12 December', fontSize: 56, fontFamily: 'Cormorant Garamond', width: 900 },
    script: { label: 'Script', text: 'Welcome', fontSize: 150, fontFamily: 'Great Vibes', width: 800 },
    display: { label: 'DISPLAY', text: 'SAVE THE DATE', fontSize: 110, fontFamily: 'Bebas Neue', width: 1000, letterSpacing: 8 },
    body: { label: 'Body text', text: 'Add your note here', fontSize: 40, fontFamily: 'Montserrat', width: 700 },
    urdu: { label: 'اردو', text: 'خوش آمدید', fontSize: 90, fontFamily: 'Noto Nastaliq Urdu', width: 700, lineHeight: 1.9 },
};

const round = (n) => Math.round(n * 10) / 10;

/* ---------------------------------------------------------------- page */

export default function DesignLab() {
    const { kind, id } = useParams();
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const stageRef = useRef(null);
    const trRef = useRef(null);
    const wrapRef = useRef(null);
    const fileRef = useRef(null);

    const [title, setTitle] = useState('Design lab');
    const [doc, setDoc] = useState(null);
    const [pins, setPins] = useState([]);
    const [selectedIds, setSelectedIds] = useState([]);
    const [tab, setTab] = useState('elements');
    const [zoom, setZoom] = useState(0.4);
    const [saveState, setSaveState] = useState('saved');
    const [cropping, setCropping] = useState(null);
    const [tool, setTool] = useState('select');
    const [brush, setBrush] = useState({ kind: 'pen', color: '#1f2a44', size: 8, eraser: 40 });
    const [draft, setDraft] = useState(null);
    const [marquee, setMarquee] = useState(null);
    const [editing, setEditing] = useState(null);
    const [space, setSpace] = useState(false);
    const [fontTick, setFontTick] = useState(0);
    const [uploading, setUploading] = useState(false);
    // Set when the board cannot be opened (not yours, missing, or offline):
    // show that instead of an empty editor whose work could never be saved.
    const [loadError, setLoadError] = useState('');
    const history = useRef({ past: [], future: [] });
    const clipboard = useRef(null);
    const loaded = useRef(false);
    const drag = useRef(null);
    const pan = useRef(null);
    // The current document is mirrored in a ref so quick successive changes
    // build on each other and the undo history stays outside React updaters.
    const docRef = useRef(null);

    // Web fonts: redraw text once they arrive so it is measured in the right font.
    useEffect(() => { loadLabFonts().then(() => setFontTick((t) => t + 1)); }, []);

    // Load the board.
    useEffect(() => {
        axios.get(`/designs/boards/${kind}/${id}`).then((res) => {
            const b = res.data.data;
            setTitle(b.title || 'Design lab');
            setPins(b.pins || []);
            const start = b.canvas && Array.isArray(b.canvas.layers) ? { ...EMPTY, ...b.canvas } : EMPTY;
            docRef.current = start;
            setDoc(start);
            loaded.current = true;
        }).catch((err) => {
            setLoadError(err.response?.data?.message || (err.response ? 'Could not open this board.' : 'Cannot reach the server. Check your connection and try again.'));
        });
    }, [kind, id]);

    // Fit the artboard into the window.
    const fit = useCallback(() => {
        const el = wrapRef.current;
        const d = docRef.current;
        if (!el || !d) return;
        const k = Math.min((el.clientWidth - 96) / d.width, (el.clientHeight - 48) / d.height);
        setZoom(Math.max(0.1, Math.min(2, Math.round(k * 100) / 100)));
    }, []);
    useEffect(() => { if (doc) fit(); }, [doc?.width, doc?.height]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, [fit]);

    // Changes go through commit(): one undo step each, then autosave.
    const lastEdit = useRef({ key: null, at: 0 });
    const [canUndo, setCanUndo] = useState({ past: 0, future: 0 });
    const show = (value) => {
        docRef.current = value;
        setDoc(value);
        setCanUndo({ past: history.current.past.length, future: history.current.future.length });
    };
    const commit = useCallback((next, { coalesce } = {}) => {
        const prev = docRef.current;
        if (!prev) return;
        // Typing in a field or dragging a slider is one undo step, not one per keystroke.
        const now = Date.now();
        const record = !(coalesce && lastEdit.current.key === coalesce && now - lastEdit.current.at < 800);
        lastEdit.current = { key: coalesce || null, at: now };
        const value = typeof next === 'function' ? next(prev) : next;
        if (record) {
            history.current.past = [...history.current.past.slice(-60), prev];
            history.current.future = [];
        }
        show(value);
        setSaveState('dirty');
    }, []);
    const undo = () => {
        const h = history.current;
        if (!h.past.length) return;
        h.future = [docRef.current, ...h.future];
        show(h.past.pop());
        setSaveState('dirty');
    };
    const redo = () => {
        const h = history.current;
        if (!h.future.length) return;
        h.past = [...h.past, docRef.current];
        show(h.future.shift());
        setSaveState('dirty');
    };

    // Autosave a moment after the last change.
    useEffect(() => {
        if (!loaded.current || saveState !== 'dirty' || !doc) return undefined;
        const t = setTimeout(async () => {
            setSaveState('saving');
            try {
                await axios.put(`/designs/boards/${kind}/${id}`, { canvas: doc });
                setSaveState('saved');
            } catch (err) {
                setSaveState('error');
                toast.error(err.response?.data?.message || 'Could not save the design.');
            }
        }, 1200);
        return () => clearTimeout(t);
    }, [doc, saveState, kind, id]);

    const savePins = async (next) => {
        setPins(next);
        try { await axios.put(`/designs/boards/${kind}/${id}`, { pins: next }); } catch { toast.error('Could not save the pinned pictures.'); }
    };

    const layers = useMemo(() => doc?.layers || [], [doc]);
    const selection = useMemo(() => layers.filter((l) => selectedIds.includes(l.id)), [layers, selectedIds]);
    const sel = selection.length === 1 ? selection[0] : null;
    const select = (ids) => setSelectedIds(Array.isArray(ids) ? ids : ids ? [ids] : []);

    /** Changes every selected layer (a function patch gets each layer). */
    const update = (patch, opts) => commit((d) => ({
        ...d,
        layers: d.layers.map((l) => (selectedIds.includes(l.id) ? { ...l, ...(typeof patch === 'function' ? patch(l) : patch) } : l)),
    }), opts);
    const add = (layer) => {
        const d = docRef.current;
        const l = { id: uid(), x: d.width / 2 - (layer.width || 300) / 2, y: d.height / 2 - (layer.height || 200) / 2, rotation: 0, opacity: 1, visible: true, locked: false, ...layer };
        commit((x) => ({ ...x, layers: [...x.layers, l] }));
        select(l.id);
        return l;
    };

    const addPicture = (r, at) => {
        const w = Math.min(700, doc.width * 0.45);
        const ratio = r.width && r.height ? r.height / r.width : 0.75;
        const layer = { type: 'image', name: r.title?.slice(0, 40) || 'Picture', src: r.full, width: w, height: Math.round(w * ratio), credit: r.creator ? `${r.creator} (${r.license})` : undefined };
        if (at) { layer.x = at.x - w / 2; layer.y = at.y - (w * ratio) / 2; }
        add(layer);
    };

    /** The new layer for a shape button (or a shape drawn by dragging, when a box is given). */
    const shapeLayer = (shape, box) => {
        const base = { fill: '#d4af37', stroke: '#7a1f2b', strokeWidth: 0 };
        const map = {
            rect: { type: 'rect', name: 'Rectangle', width: 420, height: 260, cornerRadius: 0 },
            rounded: { type: 'rect', name: 'Panel', width: 420, height: 260, cornerRadius: 40 },
            frame: { type: 'rect', name: 'Frame', width: 600, height: 420, fill: '', stroke: '#d4af37', strokeWidth: 14, cornerRadius: 8 },
            arch: { type: 'arch', name: 'Arch', width: 360, height: 520, fill: '#7a1f2b' },
            ellipse: { type: 'ellipse', name: 'Circle', width: 300, height: 300, fill: '#f4a6c0' },
            star: { type: 'star', name: 'Star', width: 260, height: 260, fill: '#f2c94c', starPoints: 5 },
            line: { type: 'line', name: 'Line', width: 500, height: 1, stroke: '#1f2a44', strokeWidth: 8, points: [0, 0, 500, 0], fill: undefined },
            arrow: { type: 'arrow', name: 'Arrow', width: 500, height: 1, stroke: '#1f2a44', strokeWidth: 8, points: [0, 0, 500, 0], headEnd: true, fill: undefined },
        };
        const names = { triangle: 'Triangle', diamond: 'Diamond', pentagon: 'Pentagon', hexagon: 'Hexagon', heart: 'Heart', bubble: 'Speech bubble', chevron: 'Chevron' };
        const l = map[shape] || { type: 'poly', shape, name: names[shape] || 'Shape', width: 300, height: 300, fill: shape === 'heart' ? '#c0392b' : '#2e5aac' };
        const out = { ...base, ...l };
        if (box) Object.assign(out, box);
        return out;
    };
    const addShape = (shape) => add(shapeLayer(shape));
    const addText = (preset) => {
        const p = TEXT_PRESETS[preset];
        const { label, ...rest } = p; // eslint-disable-line no-unused-vars
        add({ type: 'text', name: p.text.slice(0, 24), fill: '#1f2a44', align: 'center', height: p.fontSize * (p.lineHeight || 1.15), ...rest });
    };
    const addSticker = (s) => add({ type: 'text', sticker: true, name: `Sticker ${s}`, text: s, fontSize: 160, fontFamily: 'Arial', width: 200, height: 200, align: 'center', fill: '#000000' });

    // Your own pictures: uploaded to the board, then placed (at a point when dropped).
    const uploadPictures = async (files, at) => {
        const list = [...files].filter((f) => f.type.startsWith('image/'));
        if (!list.length) return;
        setUploading(true);
        try {
            for (const [i, f] of list.entries()) {
                if (f.size > 25 * 1024 * 1024) { toast.error(`${f.name} is too large.`); continue; }
                const { dataUrl, width, height } = await pictureToDataUrl(f);
                const res = await axios.post(`/designs/boards/${kind}/${id}/uploads`, { dataUrl });
                const d = docRef.current;
                const w = Math.min(width, d.width * 0.5);
                const h = Math.round((height / width) * w);
                const layer = { type: 'image', name: f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'My picture', src: res.data.data.src, width: w, height: h };
                if (at) { layer.x = at.x - w / 2 + i * 30; layer.y = at.y - h / 2 + i * 30; }
                add(layer);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || err.message || 'Could not upload the picture.');
        } finally {
            setUploading(false);
            if (fileRef.current) fileRef.current.value = '';
        }
    };

    // Clipboard and arrangement (work on everything selected).
    const copy = () => { if (selection.length) { clipboard.current = selection.map((l) => ({ ...l })); toast.success(selection.length > 1 ? `Copied ${selection.length} layers` : 'Copied'); } };
    const paste = () => {
        const c = clipboard.current;
        if (!c?.length) return;
        const fresh = c.map((l) => ({ ...l, id: uid(), x: l.x + 40, y: l.y + 40, locked: false }));
        clipboard.current = fresh;
        commit((d) => ({ ...d, layers: [...d.layers, ...fresh] }));
        select(fresh.map((l) => l.id));
    };
    const duplicate = () => { if (selection.length) { clipboard.current = selection; paste(); } };
    const remove = () => {
        if (!selection.length) return;
        commit((d) => ({ ...d, layers: d.layers.filter((l) => !selectedIds.includes(l.id)) }));
        select([]);
    };
    const move = (dir) => {
        if (!sel) return;
        commit((d) => {
            const i = d.layers.findIndex((l) => l.id === sel.id);
            const j = dir === 'up' ? Math.min(d.layers.length - 1, i + 1) : dir === 'down' ? Math.max(0, i - 1) : dir === 'top' ? d.layers.length - 1 : 0;
            const list = [...d.layers];
            const [it] = list.splice(i, 1);
            list.splice(j, 0, it);
            return { ...d, layers: list };
        });
    };

    /** Lines one layer up with the artboard, or several with each other. */
    const align = (where) => {
        if (!selection.length) return;
        const box = selection.length === 1
            ? { x0: 0, y0: 0, x1: doc.width, y1: doc.height }
            : { x0: Math.min(...selection.map((l) => l.x)), y0: Math.min(...selection.map((l) => l.y)), x1: Math.max(...selection.map((l) => l.x + l.width)), y1: Math.max(...selection.map((l) => l.y + l.height)) };
        update((l) => ({
            left: { x: box.x0 }, hcenter: { x: (box.x0 + box.x1) / 2 - l.width / 2 }, right: { x: box.x1 - l.width },
            top: { y: box.y0 }, vcenter: { y: (box.y0 + box.y1) / 2 - l.height / 2 }, bottom: { y: box.y1 - l.height },
        }[where]));
    };

    /* ------------------------------------------------ drawing on the canvas */

    const pointer = () => stageRef.current.getRelativePointerPosition();
    const panning = tool === 'hand' || space;

    const onStageDown = (e) => {
        if (panning || cropping) return;
        if (e.evt.button === 2) return;
        if (editing) { setEditing(null); return; }
        const p = pointer();
        const onEmpty = e.target === e.target.getStage() || e.target.name() === 'artboard';
        if (tool === 'select') {
            if (!onEmpty) return;
            if (!e.evt.shiftKey) select([]);
            drag.current = { kind: 'marquee', x: p.x, y: p.y, add: e.evt.shiftKey };
            setMarquee({ x: p.x, y: p.y, w: 0, h: 0 });
            return;
        }
        if (tool === 'text') {
            const l = add({ type: 'text', name: 'Text', text: '', fontSize: 64, fontFamily: 'Montserrat', fill: '#1f2a44', align: 'left', width: 600, height: 80, x: p.x, y: p.y - 32 });
            setTool('select');
            setTimeout(() => setEditing(l.id), 0);
            return;
        }
        if (tool === 'pen' || tool === 'eraser') {
            const kindOf = tool === 'eraser' ? 'eraser' : brush.kind;
            drag.current = { kind: 'draw' };
            setDraft({ type: 'draw', brush: kindOf, stroke: brush.color, strokeWidth: tool === 'eraser' ? brush.eraser : brush.size, points: [p.x, p.y] });
            return;
        }
        if (DRAG_TOOLS.has(tool)) {
            drag.current = { kind: 'shape', x: p.x, y: p.y };
            setDraft({ ...shapeLayer(tool), x: p.x, y: p.y, width: 1, height: 1, points: tool === 'line' || tool === 'arrow' ? [0, 0, 0, 0] : undefined, ...(tool === 'line' || tool === 'arrow' ? { stroke: brush.color } : {}) });
        }
    };

    const onStageMove = (e) => {
        const g = drag.current;
        if (!g) return;
        const p = pointer();
        if (g.kind === 'marquee') {
            setMarquee({ x: Math.min(g.x, p.x), y: Math.min(g.y, p.y), w: Math.abs(p.x - g.x), h: Math.abs(p.y - g.y) });
        } else if (g.kind === 'draw') {
            setDraft((d) => {
                if (!d) return d;
                const n = d.points.length;
                // Skip points too close together: smoother lines, smaller saves.
                if (Math.hypot(p.x - d.points[n - 2], p.y - d.points[n - 1]) < 2 / zoom) return d;
                return { ...d, points: [...d.points, round(p.x), round(p.y)] };
            });
        } else if (g.kind === 'shape') {
            let dx = p.x - g.x;
            let dy = p.y - g.y;
            setDraft((d) => {
                if (!d) return d;
                if (d.type === 'line' || d.type === 'arrow') {
                    if (e.evt.shiftKey) { // snap to 45 degrees
                        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
                        const len = Math.hypot(dx, dy);
                        dx = Math.cos(a) * len;
                        dy = Math.sin(a) * len;
                    }
                    return { ...d, x: g.x, y: g.y, points: [0, 0, dx, dy] };
                }
                if (e.evt.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
                return { ...d, x: Math.min(g.x, g.x + dx), y: Math.min(g.y, g.y + dy), width: Math.abs(dx), height: Math.abs(dy) };
            });
        }
    };

    const finishDraft = () => {
        const g = drag.current;
        drag.current = null;
        if (!g) return;
        if (g.kind === 'marquee') {
            const m = marquee;
            setMarquee(null);
            if (!m || (m.w < 4 && m.h < 4)) return;
            const stage = stageRef.current;
            const box = { x: m.x * zoom, y: m.y * zoom, width: m.w * zoom, height: m.h * zoom };
            // Eraser marks are included so they move with what they rub out.
            const hit = layers.filter((l) => l.visible !== false && !l.locked).filter((l) => {
                const node = stage.findOne(`#${l.id}`);
                return node && Konva.Util.haveIntersection(box, node.getClientRect());
            }).map((l) => l.id);
            setSelectedIds((cur) => (g.add ? [...new Set([...cur, ...hit])] : hit));
            return;
        }
        const d = draft;
        setDraft(null);
        if (!d) return;
        if (g.kind === 'draw') {
            let pts = d.points;
            if (pts.length === 2) pts = [...pts, pts[0] + 0.5, pts[1]]; // a single click leaves a dot
            const xs = pts.filter((_, i) => i % 2 === 0);
            const ys = pts.filter((_, i) => i % 2 === 1);
            const x0 = Math.min(...xs);
            const y0 = Math.min(...ys);
            const B = BRUSHES[d.brush] || BRUSHES.pen;
            add({
                type: 'draw', brush: d.brush, name: d.brush === 'eraser' ? 'Eraser' : `${B.label} drawing`, stroke: d.stroke, strokeWidth: d.strokeWidth,
                points: pts.map((v, i) => round(v - (i % 2 === 0 ? x0 : y0))), x: x0, y: y0,
                width: Math.max(1, Math.max(...xs) - x0), height: Math.max(1, Math.max(...ys) - y0),
            });
            if (d.brush === 'eraser') select([]);
            return;
        }
        // A click without dragging places the shape at its usual size.
        if (d.type === 'line' || d.type === 'arrow') {
            let [, , dx, dy] = d.points;
            if (Math.hypot(dx, dy) < 6) { dx = 400; dy = 0; }
            add({ ...d, x: d.x + Math.min(0, dx), y: d.y + Math.min(0, dy), points: [Math.max(0, -dx), Math.max(0, -dy), Math.max(0, dx), Math.max(0, dy)].map(round), width: Math.max(1, Math.abs(dx)), height: Math.max(1, Math.abs(dy)) });
        } else if (d.width < 6 && d.height < 6) {
            const s = shapeLayer(tool);
            add({ ...s, x: d.x - s.width / 2, y: d.y - s.height / 2 });
        } else {
            add({ ...d, width: round(d.width), height: round(d.height), x: round(d.x), y: round(d.y) });
        }
        setTool('select');
    };
    // Letting go outside the canvas still finishes the stroke or shape.
    useEffect(() => {
        const up = () => { if (drag.current) finishDraft(); };
        window.addEventListener('pointerup', up);
        return () => window.removeEventListener('pointerup', up);
    });

    // Hand tool / Space: drag the canvas around. Ctrl + wheel zooms.
    const onWrapDown = (e) => {
        if (!panning) return;
        const el = wrapRef.current;
        pan.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const onWrapMove = (e) => {
        const p = pan.current;
        if (!p) return;
        wrapRef.current.scrollLeft = p.l - (e.clientX - p.x);
        wrapRef.current.scrollTop = p.t - (e.clientY - p.y);
    };
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return undefined;
        const onWheel = (e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            setZoom((z) => Math.max(0.1, Math.min(3, Math.round(z * (e.deltaY < 0 ? 1.1 : 0.9) * 100) / 100)));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [doc === null]); // eslint-disable-line react-hooks/exhaustive-deps

    // Keyboard shortcuts (not while typing in a field).
    useEffect(() => {
        const typing = (e) => /input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable;
        const onKey = (e) => {
            if (typing(e) || cropping) return;
            const mod = e.ctrlKey || e.metaKey;
            const k = e.key.toLowerCase();
            if (e.key === ' ') { e.preventDefault(); setSpace(true); return; }
            if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
            else if (mod && k === 'y') { e.preventDefault(); redo(); }
            else if (mod && k === 'c') { e.preventDefault(); copy(); }
            else if (mod && k === 'v') { if (clipboard.current) { e.preventDefault(); paste(); } } // pictures arrive through the paste event
            else if (mod && k === 'd') { e.preventDefault(); duplicate(); }
            else if (mod && k === 'a') { e.preventDefault(); select(layers.filter((l) => !l.locked && l.visible !== false).map((l) => l.id)); }
            else if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) { e.preventDefault(); remove(); }
            else if (e.key === 'Escape') { select([]); setTool('select'); }
            else if (e.key === 'Enter' && sel?.type === 'text') { e.preventDefault(); setEditing(sel.id); }
            else if (selection.length && e.key.startsWith('Arrow')) {
                e.preventDefault();
                const step = e.shiftKey ? 20 : 2;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
                update((l) => (l.locked ? {} : { x: l.x + dx, y: l.y + dy }), { coalesce: 'nudge' });
            } else if (!mod && (k === '[' || k === ']') && (tool === 'pen' || tool === 'eraser')) {
                const f = k === ']' ? 1.25 : 0.8;
                setBrush((b) => (tool === 'eraser' ? { ...b, eraser: Math.max(2, Math.min(300, Math.round(b.eraser * f))) } : { ...b, size: Math.max(1, Math.min(200, Math.round(b.size * f))) }));
            } else if (!mod && !e.altKey) {
                const t = TOOLS.find((x) => x.key === k);
                if (t) setTool(t.id);
            }
        };
        const onUp = (e) => { if (e.key === ' ') { setSpace(false); pan.current = null; } };
        const onPaste = (e) => {
            if (typing(e)) return;
            const files = [...(e.clipboardData?.files || [])];
            if (files.length) { e.preventDefault(); uploadPictures(files); }
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onUp);
        window.addEventListener('paste', onPaste);
        return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp); window.removeEventListener('paste', onPaste); };
    });

    // Attach the resize/rotate handles to the selected layers.
    useEffect(() => {
        const tr = trRef.current;
        const stage = stageRef.current;
        if (!tr || !stage) return;
        const nodes = tool === 'select' ? selection.filter((l) => !l.locked && l.visible !== false && l.id !== editing).map((l) => stage.findOne(`#${l.id}`)).filter(Boolean) : [];
        tr.nodes(nodes);
        tr.getLayer()?.batchDraw();
    }, [selection, tool, editing]);

    const onTransformEnd = () => {
        const nodes = trRef.current?.nodes() || [];
        const patches = {};
        for (const node of nodes) {
            const layer = layers.find((l) => l.id === node.id());
            if (!layer) continue;
            const sx = node.scaleX();
            const sy = node.scaleY();
            node.scaleX(1);
            node.scaleY(1);
            const patch = { x: node.x(), y: node.y(), rotation: node.rotation(), width: Math.max(1, layer.width * sx), height: Math.max(1, layer.height * sy) };
            if (hasPoints(layer)) patch.points = layer.points.map((v, i) => round(v * (i % 2 === 0 ? sx : sy)));
            if (layer.type === 'text') patch.fontSize = Math.max(6, Math.round(layer.fontSize * (isSticker(layer) ? Math.max(sx, sy) : sy)));
            patches[layer.id] = patch;
        }
        commit((d) => ({ ...d, layers: d.layers.map((l) => (patches[l.id] ? { ...l, ...patches[l.id] } : l)) }));
    };
    // Dragging one selected layer moves the others with it; save where they all ended up.
    const onDragEnd = (layer) => (e) => {
        const stage = stageRef.current;
        const ids = selectedIds.includes(layer.id) ? selectedIds : [layer.id];
        const pos = {};
        for (const lid of ids) {
            const node = lid === layer.id ? e.target : stage.findOne(`#${lid}`);
            if (node) pos[lid] = { x: round(node.x()), y: round(node.y()) };
        }
        commit((d) => ({ ...d, layers: d.layers.map((l) => (pos[l.id] ? { ...l, ...pos[l.id] } : l)) }));
    };
    const onLayerDown = (l) => (e) => {
        if (tool !== 'select' || panning) return;
        e.cancelBubble = true;
        if (e.evt.shiftKey) setSelectedIds((cur) => (cur.includes(l.id) ? cur.filter((x) => x !== l.id) : [...cur, l.id]));
        else if (!selectedIds.includes(l.id)) select(l.id);
    };

    // Drop a picture from the ideas panel, or picture files from the computer.
    const onDrop = (e) => {
        e.preventDefault();
        const stage = stageRef.current;
        stage.setPointersPositions(e);
        const p = stage.getRelativePointerPosition();
        if (e.dataTransfer.files?.length) { uploadPictures(e.dataTransfer.files, p); return; }
        const raw = e.dataTransfer.getData('application/x-lab-picture');
        if (raw) addPicture(JSON.parse(raw), p);
    };

    const exportPng = async (mode) => {
        const stage = stageRef.current;
        select([]);
        setEditing(null);
        trRef.current?.nodes([]);
        await new Promise((r) => setTimeout(r, 50));
        let url;
        try {
            url = stage.toDataURL({ pixelRatio: 1 / zoom, mimeType: mode === 'save' ? 'image/jpeg' : 'image/png', quality: 0.9 });
        } catch {
            toast.error('One of the pictures does not allow export. Remove it and try again.');
            return;
        }
        if (mode === 'download') {
            const a = document.createElement('a');
            a.href = url;
            a.download = `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'design'}.png`;
            a.click();
            return;
        }
        try {
            const res = await axios.put(`/designs/boards/${kind}/${id}/preview`, { dataUrl: url });
            toast.success(res.data.data.designPicture ? 'Saved as the design\'s picture.' : 'Saved as the board picture.');
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not save the picture.');
        }
    };

    const setArtboard = (aid) => {
        const a = ARTBOARDS.find((x) => x.id === aid);
        commit((d) => ({ ...d, artboard: a.id, width: a.width, height: a.height }));
    };

    const credits = useMemo(() => [...new Set(layers.filter((l) => l.type === 'image' && l.credit).map((l) => l.credit))], [layers]);

    if (loadError) {
        return (
            <div className="min-h-screen bg-bg text-fg pt-24 flex flex-col items-center justify-center gap-3 px-4">
                <h1 className="text-2xl font-bold">Design board not available</h1>
                <p className="text-muted text-sm max-w-sm text-center">{loadError}</p>
                <button type="button" onClick={() => navigate(-1)} className="text-brand font-bold hover:underline">Go back</button>
            </div>
        );
    }

    if (!doc) {
        return <div className="min-h-screen bg-bg pt-24 grid place-items-center text-muted"><Loader2 className="animate-spin" aria-hidden="true" /><span className="sr-only">Loading</span></div>;
    }

    const field = 'w-full bg-surface-2 border border-border rounded-lg px-2 py-1.5 text-xs text-fg outline-none focus:border-brand';
    const iconBtn = 'w-8 h-8 grid place-items-center rounded-lg text-muted hover:text-fg hover:bg-fg/5 disabled:opacity-40 disabled:hover:bg-transparent';
    const editingLayer = editing ? layers.find((l) => l.id === editing) : null;
    const cursor = panning ? (pan.current ? 'grabbing' : 'grab') : tool === 'text' ? 'text' : tool === 'select' ? 'default' : 'crosshair';

    return (
        <div className="h-screen bg-bg text-fg pt-20 flex flex-col">
            {/* Top bar */}
            <header className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2 border-b border-border bg-surface">
                <button type="button" onClick={() => navigate(-1)} className="flex items-center gap-1.5 text-xs font-bold text-muted hover:text-fg pr-2"><ArrowLeft size={15} aria-hidden="true" /> Back</button>
                <div className="min-w-0 mr-auto">
                    <h1 className="text-sm font-black truncate">{title}</h1>
                    <p className="text-[10px] text-muted">Design Lab · {saveState === 'saving' ? 'Saving…' : saveState === 'dirty' ? 'Unsaved changes' : saveState === 'error' ? 'Not saved' : 'All changes saved'}</p>
                </div>
                <select value={doc.artboard} onChange={(e) => setArtboard(e.target.value)} aria-label="Canvas size" className="bg-surface-2 border border-border rounded-lg px-2 py-1.5 text-xs">
                    {ARTBOARDS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
                <label className="flex items-center gap-1 text-[10px] font-bold text-muted">Background
                    <input type="color" value={doc.background} onChange={(e) => commit((d) => ({ ...d, background: e.target.value }), { coalesce: 'bg' })} className="w-7 h-7 rounded border border-border bg-transparent" />
                </label>
                <span className="w-px h-6 bg-border" aria-hidden="true" />
                <button type="button" className={iconBtn} onClick={undo} disabled={!canUndo.past} aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)"><Undo2 size={16} /></button>
                <button type="button" className={iconBtn} onClick={redo} disabled={!canUndo.future} aria-label="Redo (Ctrl+Y)" title="Redo (Ctrl+Y)"><Redo2 size={16} /></button>
                <button type="button" className={iconBtn} onClick={copy} disabled={!selection.length} aria-label="Copy (Ctrl+C)" title="Copy (Ctrl+C)"><Copy size={16} /></button>
                <button type="button" className={iconBtn} onClick={paste} aria-label="Paste (Ctrl+V)" title="Paste (Ctrl+V)"><ClipboardPaste size={16} /></button>
                <button type="button" className={iconBtn} onClick={duplicate} disabled={!selection.length} aria-label="Duplicate (Ctrl+D)" title="Duplicate (Ctrl+D)"><CopyPlus size={16} /></button>
                <button type="button" className={iconBtn} onClick={() => sel && setCropping(sel)} disabled={sel?.type !== 'image'} aria-label="Cut a piece from the picture" title="Cut a piece from the picture"><Scissors size={16} /></button>
                <button type="button" className={iconBtn} onClick={() => move('up')} disabled={!sel} aria-label="Bring forward" title="Bring forward"><ChevronUp size={16} /></button>
                <button type="button" className={iconBtn} onClick={() => move('down')} disabled={!sel} aria-label="Send backward" title="Send backward"><ChevronDown size={16} /></button>
                <button type="button" className={iconBtn} onClick={remove} disabled={!selection.length} aria-label="Delete (Del)" title="Delete (Del)"><Trash2 size={16} /></button>
                <span className="w-px h-6 bg-border" aria-hidden="true" />
                <button type="button" className={iconBtn} onClick={() => setZoom((z) => Math.max(0.1, Math.round((z - 0.1) * 10) / 10))} aria-label="Zoom out"><ZoomOut size={16} /></button>
                <span className="text-[11px] font-bold w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
                <button type="button" className={iconBtn} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 10) / 10))} aria-label="Zoom in"><ZoomIn size={16} /></button>
                <button type="button" className={iconBtn} onClick={fit} aria-label="Fit to screen" title="Fit to screen"><Maximize size={16} /></button>
                <span className="w-px h-6 bg-border" aria-hidden="true" />
                <button type="button" onClick={() => exportPng('download')} className="px-3 py-1.5 rounded-lg border border-border text-xs font-bold flex items-center gap-1.5 hover:border-brand"><Download size={14} aria-hidden="true" /> PNG</button>
                <button type="button" onClick={() => exportPng('save')} className="px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-bold flex items-center gap-1.5 hover:opacity-90">
                    {kind === 'design' ? <Check size={14} aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}{kind === 'design' ? 'Use as design picture' : 'Save picture'}
                </button>
            </header>

            <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
                {/* Left: ideas, elements, layers */}
                <aside className="lg:w-80 border-b lg:border-b-0 lg:border-r border-border bg-surface flex flex-col min-h-0 max-h-[45vh] lg:max-h-none">
                    <div role="tablist" aria-label="Lab panels" className="flex gap-1 p-2 border-b border-border">
                        {[['elements', 'Elements', Shapes], ['ideas', 'Ideas', Search], ['layers', 'Layers', LayersIcon]].map(([k, label, Icon]) => (
                            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                                className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 ${tab === k ? 'bg-brand text-white' : 'text-muted hover:text-fg'}`}>
                                <Icon size={13} aria-hidden="true" />{label}
                            </button>
                        ))}
                    </div>
                    <div className="flex-1 min-h-0 p-3 overflow-hidden">
                        {tab === 'ideas' && (
                            <InspirationPanel initial={{ eventType: params.get('eventType'), theme: params.get('theme') }} pins={pins} onPinsChange={savePins} onAdd={(r) => addPicture(r)} />
                        )}
                        {tab === 'elements' && (
                            <div className="h-full overflow-y-auto space-y-4 pr-1">
                                <section>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Your pictures</p>
                                    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple className="hidden" onChange={(e) => uploadPictures(e.target.files)} />
                                    <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                                        className="w-full py-3 rounded-xl border-2 border-dashed border-border text-xs font-bold flex items-center justify-center gap-2 text-muted hover:text-brand hover:border-brand disabled:opacity-60">
                                        {uploading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={15} aria-hidden="true" />}
                                        {uploading ? 'Uploading…' : 'Upload a picture'}
                                    </button>
                                    <p className="text-[10px] text-muted mt-1">Or drop picture files on the canvas, or paste one with Ctrl+V.</p>
                                </section>
                                <section>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Shapes</p>
                                    <div className="grid grid-cols-5 gap-2">
                                        {SHAPES.map(([t, Icon, label]) => (
                                            <button key={t} type="button" onClick={() => addShape(t)} title={label} aria-label={`Add ${label}`} className="aspect-square rounded-xl border border-border grid place-items-center text-muted hover:text-brand hover:border-brand">
                                                <Icon size={18} />
                                            </button>
                                        ))}
                                    </div>
                                </section>
                                <section>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Draw</p>
                                    <div className="grid grid-cols-5 gap-2">
                                        {Object.entries(BRUSHES).filter(([k]) => k !== 'eraser').map(([k, b]) => {
                                            const Icon = BRUSH_ICONS[k];
                                            return (
                                                <button key={k} type="button" onClick={() => { setBrush((x) => ({ ...x, kind: k, size: b.size })); setTool('pen'); }} title={b.label} aria-label={`Draw with the ${b.label.toLowerCase()}`}
                                                    className={`aspect-square rounded-xl border grid place-items-center ${tool === 'pen' && brush.kind === k ? 'border-brand text-brand' : 'border-border text-muted hover:text-brand hover:border-brand'}`}><Icon size={18} /></button>
                                            );
                                        })}
                                    </div>
                                </section>
                                <section>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Text</p>
                                    <div className="space-y-1.5">
                                        {Object.entries(TEXT_PRESETS).map(([k, p]) => (
                                            <button key={k} type="button" onClick={() => addText(k)} className="w-full text-left px-3 py-2 rounded-xl border border-border hover:border-brand truncate"
                                                style={{ fontFamily: `"${p.fontFamily}"`, fontWeight: p.fontStyle === 'bold' ? 800 : 400, fontSize: Math.max(12, Math.min(24, p.fontSize / 5)), letterSpacing: p.letterSpacing ? 2 : undefined }}>
                                                {p.label}
                                            </button>
                                        ))}
                                        <p className="text-[10px] text-muted">Or pick the <Type size={10} className="inline" aria-hidden="true" /> tool (T) and click anywhere to type. Double-click text to edit it.</p>
                                    </div>
                                </section>
                                <section>
                                    <p className="text-[10px] font-black uppercase tracking-widest text-muted mb-2">Decor stickers</p>
                                    <div className="grid grid-cols-6 gap-1.5">
                                        {STICKERS.map((s) => <button key={s} type="button" onClick={() => addSticker(s)} aria-label={`Add ${s}`} className="aspect-square rounded-lg border border-border text-xl hover:border-brand">{s}</button>)}
                                    </div>
                                </section>
                                <p className="text-[10px] text-muted leading-snug">Tip: in Ideas, drag any picture onto the canvas, then use <Scissors size={10} className="inline" aria-hidden="true" /> to cut out the piece you like (an arch, a swing, a flower wall) and copy it into your own design.</p>
                            </div>
                        )}
                        {tab === 'layers' && (
                            <div className="h-full overflow-y-auto space-y-1 pr-1">
                                {layers.length === 0 && <p className="text-xs text-muted text-center py-6">No layers yet. Add pictures, shapes, drawings or text.</p>}
                                {[...layers].reverse().map((l) => (
                                    <div key={l.id} className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border ${selectedIds.includes(l.id) ? 'border-brand bg-brand/10' : 'border-transparent hover:bg-fg/5'}`}>
                                        <button type="button" onClick={(e) => { setTool('select'); if (e.shiftKey) setSelectedIds((c) => (c.includes(l.id) ? c.filter((x) => x !== l.id) : [...c, l.id])); else select(l.id); }} className="flex-1 min-w-0 text-left text-xs truncate flex items-center gap-1.5">
                                            <LayerIcon layer={l} />
                                            <span className="truncate">{l.name || l.type}</span>
                                        </button>
                                        <button type="button" onClick={() => commit((d) => ({ ...d, layers: d.layers.map((x) => (x.id === l.id ? { ...x, visible: x.visible === false } : x)) }))} aria-label={l.visible === false ? 'Show' : 'Hide'} className="text-muted hover:text-fg">{l.visible === false ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                                        <button type="button" onClick={() => commit((d) => ({ ...d, layers: d.layers.map((x) => (x.id === l.id ? { ...x, locked: !x.locked } : x)) }))} aria-label={l.locked ? 'Unlock' : 'Lock'} className="text-muted hover:text-fg">{l.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </aside>

                {/* Canvas */}
                <main className="flex-1 min-h-[50vh] relative flex min-w-0">
                    {/* Tool rail */}
                    <nav aria-label="Drawing tools" className="absolute left-2 top-2 z-10 flex flex-col gap-1 p-1 rounded-2xl bg-surface border border-border shadow-lg">
                        {TOOLS.map(({ id: t, label, key, Icon }) => (
                            <button key={t} type="button" onClick={() => { setTool(t); if (t !== 'select') setEditing(null); }} aria-pressed={tool === t}
                                aria-label={`${label} (${key.toUpperCase()})`} title={`${label} (${key.toUpperCase()})`}
                                className={`w-9 h-9 grid place-items-center rounded-xl ${tool === t ? 'bg-brand text-white' : 'text-muted hover:text-fg hover:bg-fg/5'}`}>
                                <Icon size={17} />
                            </button>
                        ))}
                        <span className="h-px bg-border mx-1" aria-hidden="true" />
                        <button type="button" onClick={() => fileRef.current?.click()} aria-label="Upload a picture" title="Upload a picture" className="w-9 h-9 grid place-items-center rounded-xl text-muted hover:text-fg hover:bg-fg/5"><ImagePlus size={17} /></button>
                    </nav>

                    {/* Brush options while drawing */}
                    {(tool === 'pen' || tool === 'eraser') && (
                        <div className="absolute left-16 top-2 z-10 flex flex-wrap items-center gap-2 p-2 rounded-2xl bg-surface border border-border shadow-lg max-w-[calc(100%-5rem)]" role="toolbar" aria-label="Brush options">
                            {tool === 'pen' && Object.entries(BRUSHES).filter(([k]) => k !== 'eraser').map(([k, b]) => {
                                const Icon = BRUSH_ICONS[k];
                                return (
                                    <button key={k} type="button" onClick={() => setBrush((x) => ({ ...x, kind: k, size: b.size }))} aria-pressed={brush.kind === k} title={b.label}
                                        className={`px-2 h-8 rounded-lg text-[11px] font-bold flex items-center gap-1 ${brush.kind === k ? 'bg-brand text-white' : 'text-muted hover:text-fg hover:bg-fg/5'}`}>
                                        <Icon size={14} aria-hidden="true" />{b.label}
                                    </button>
                                );
                            })}
                            <label className="flex items-center gap-1.5 text-[11px] font-bold text-muted">
                                Size
                                <input type="range" min={1} max={tool === 'eraser' ? 300 : 120} value={tool === 'eraser' ? brush.eraser : brush.size}
                                    onChange={(e) => setBrush((b) => (tool === 'eraser' ? { ...b, eraser: Number(e.target.value) } : { ...b, size: Number(e.target.value) }))} className="w-24 accent-[var(--color-brand,#6366f1)]" />
                                <span className="tabular-nums w-7">{tool === 'eraser' ? brush.eraser : brush.size}</span>
                            </label>
                            {tool === 'pen' && (
                                <>
                                    <div className="flex gap-1">
                                        {['#1f2a44', '#111111', '#7a1f2b', '#c0392b', '#e67e22', '#f2c94c', '#d4af37', '#0f7b4b', '#2e5aac', '#6a3d9a', '#f4a6c0', '#ffffff'].map((c) => (
                                            <button key={c} type="button" onClick={() => setBrush((b) => ({ ...b, color: c }))} aria-label={`Brush colour ${c}`}
                                                className={`w-5 h-5 rounded-full border border-border ${brush.color === c ? 'ring-2 ring-brand ring-offset-1' : ''}`} style={{ background: c }} />
                                        ))}
                                    </div>
                                    <input type="color" value={brush.color} onChange={(e) => setBrush((b) => ({ ...b, color: e.target.value }))} aria-label="Any brush colour" className="w-7 h-7 rounded border border-border bg-transparent" />
                                </>
                            )}
                            {tool === 'eraser' && <span className="text-[10px] text-muted">The eraser rubs out drawing and pictures. Each rub is a layer you can hide or delete.</span>}
                            <span className="text-[10px] text-muted">[ and ] change the size</span>
                        </div>
                    )}

                    <div ref={wrapRef} className="flex-1 overflow-auto bg-surface-2/60 relative touch-none"
                        onPointerDown={onWrapDown} onPointerMove={onWrapMove} onPointerUp={() => { pan.current = null; }}
                        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }} onDrop={onDrop}
                        style={{ cursor, backgroundImage: 'radial-gradient(rgba(127,127,127,.18) 1px, transparent 1px)', backgroundSize: '18px 18px' }}>
                        <div className="min-w-full min-h-full w-max h-max py-6 pl-16 pr-6 grid place-items-center">
                            <div className="shadow-2xl rounded-sm relative" style={{ width: doc.width * zoom, height: doc.height * zoom }}>
                                <Stage ref={stageRef} width={doc.width * zoom} height={doc.height * zoom} scaleX={zoom} scaleY={zoom}
                                    onPointerDown={onStageDown} onPointerMove={onStageMove} onPointerUp={finishDraft}
                                    style={{ cursor }}>
                                    {/* The background has its own layer so the eraser never rubs it out. */}
                                    <Layer listening>
                                        <Rect name="artboard" x={0} y={0} width={doc.width} height={doc.height} fill={doc.background} />
                                    </Layer>
                                    <Layer>
                                        {layers.filter((l) => l.visible !== false).map((l) => (
                                            <Group key={l.id} id={l.id} x={l.x} y={l.y} rotation={l.rotation || 0} opacity={l.opacity ?? 1}
                                                draggable={!l.locked && tool === 'select' && !panning && editing !== l.id}
                                                listening={l.brush !== 'eraser'}
                                                onPointerDown={onLayerDown(l)}
                                                onDblClick={() => { if (l.type === 'text' && !isSticker(l)) setEditing(l.id); else if (l.type === 'image') setCropping(l); }}
                                                onDblTap={() => { if (l.type === 'text' && !isSticker(l)) setEditing(l.id); }}
                                                onDragEnd={onDragEnd(l)}>
                                                <LabShape layer={l} hidden={editing === l.id} fontTick={fontTick} />
                                            </Group>
                                        ))}
                                        {draft && (
                                            <Group x={draft.type === 'draw' ? 0 : draft.x} y={draft.type === 'draw' ? 0 : draft.y} listening={false} opacity={0.9}>
                                                <LabShape layer={{ ...draft, width: Math.max(1, draft.width || 1), height: Math.max(1, draft.height || 1) }} />
                                            </Group>
                                        )}
                                    </Layer>
                                    <Layer>
                                        <Transformer ref={trRef} rotateEnabled keepRatio={false} anchorSize={10} borderStroke="#6366f1" anchorStroke="#6366f1"
                                            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]} onTransformEnd={onTransformEnd}
                                            boundBoxFunc={(o, n) => (Math.abs(n.width) < 4 || Math.abs(n.height) < 4 ? o : n)} />
                                        {marquee && <Rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="rgba(99,102,241,0.08)" stroke="#6366f1" strokeWidth={1 / zoom} dash={[6 / zoom, 4 / zoom]} listening={false} />}
                                    </Layer>
                                </Stage>
                                {editingLayer && <TextEditor layer={editingLayer} zoom={zoom}
                                    onChange={(text) => commit((d) => ({ ...d, layers: d.layers.map((x) => (x.id === editingLayer.id ? { ...x, text, name: text.slice(0, 24) || 'Text' } : x)) }), { coalesce: `text-${editingLayer.id}` })}
                                    onDone={() => {
                                        const l = docRef.current.layers.find((x) => x.id === editingLayer.id);
                                        if (l && !String(l.text).trim()) { commit((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== l.id) })); select([]); }
                                        setEditing(null);
                                    }} />}
                            </div>
                        </div>
                        {layers.length === 0 && !draft && (
                            <div className="absolute inset-0 grid place-items-center pointer-events-none">
                                <p className="text-sm text-muted bg-surface/90 border border-border rounded-2xl px-4 py-3 text-center max-w-xs">Pick a tool on the left to draw, type or add shapes, or add pictures, shapes, text and stickers from <b>Elements</b>.</p>
                            </div>
                        )}
                    </div>
                </main>

                {/* Right: properties */}
                <aside className="lg:w-72 border-t lg:border-t-0 lg:border-l border-border bg-surface p-3 overflow-y-auto max-h-[40vh] lg:max-h-none space-y-4" aria-label="Properties">
                    {selection.length === 0 && (
                        <div className="text-xs text-muted space-y-2">
                            <p className="font-bold text-fg">Nothing selected</p>
                            <p>Click a layer to move, resize, rotate or restyle it. Drag on empty space or Shift-click to select several.</p>
                            <p className="pt-2 font-bold text-fg">Tools</p>
                            <p>V select · H hand (or hold Space) · R rectangle · O ellipse · L line · A arrow · P pen · E eraser · T text · Ctrl + scroll to zoom.</p>
                            <p className="pt-2 font-bold text-fg">Shortcuts</p>
                            <p>Ctrl+C / Ctrl+V copy and paste · Ctrl+D duplicate · Ctrl+A select all · Ctrl+Z / Ctrl+Y undo and redo · Del delete · arrows nudge (Shift for more) · Enter or double-click to edit text · double-click a picture to cut a piece.</p>
                            {credits.length > 0 && <><p className="pt-2 font-bold text-fg">Picture credits</p>{credits.map((c) => <p key={c}>{c}</p>)}</>}
                        </div>
                    )}
                    {selection.length > 1 && (
                        <>
                            <p className="text-xs font-bold">{selection.length} layers selected</p>
                            <AlignButtons align={align} label="Align to each other" />
                            <ColorField label="Fill (all)" value={selection[0].fill || ''} allowNone onChange={(c, o) => update((l) => (['image', 'line', 'arrow', 'draw'].includes(l.type) ? (l.type === 'image' ? {} : { stroke: c }) : { fill: c }), o?.coalesce ? { coalesce: 'fill' } : undefined)} />
                            <Slider label="Opacity" value={selection[0].opacity ?? 1} min={0.05} max={1} step={0.05} pct onChange={(v) => update({ opacity: v }, { coalesce: 'opacity' })} />
                            <div className="grid grid-cols-2 gap-2">
                                <button type="button" onClick={duplicate} className="py-1.5 rounded-lg border border-border text-[11px] font-bold hover:border-brand">Duplicate</button>
                                <button type="button" onClick={remove} className="py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-[11px] font-bold hover:bg-rose-500/10">Delete</button>
                            </div>
                        </>
                    )}
                    {sel && <Properties sel={sel} update={update} field={field} align={align} move={move} duplicate={duplicate} remove={remove} setCropping={setCropping} onEditText={() => setEditing(sel.id)} />}
                </aside>
            </div>

            {cropping && (
                <CropDialog
                    layer={cropping}
                    onClose={() => setCropping(null)}
                    onApply={(crop) => {
                        commit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === cropping.id ? { ...l, crop, height: Math.round((crop.height / crop.width) * l.width) } : l)) }));
                        setCropping(null);
                    }}
                    onCopy={(crop) => {
                        const w = Math.min(500, crop.width);
                        add({ type: 'image', name: `Piece of ${cropping.name || 'picture'}`.slice(0, 40), src: cropping.src, credit: cropping.credit, crop, width: w, height: Math.round((crop.height / crop.width) * w), x: cropping.x + 60, y: cropping.y + 60 });
                        setCropping(null);
                        toast.success('Piece added as a new layer. Drag it where you want it.');
                    }}
                />
            )}
        </div>
    );
}

/* ---------------------------------------------------------------- pieces */

function LayerIcon({ layer: l }) {
    if (l.type === 'image') return <ImageIcon size={12} aria-hidden="true" />;
    if (l.type === 'text') return <Type size={12} aria-hidden="true" />;
    if (l.type === 'draw') return l.brush === 'eraser' ? <Eraser size={12} aria-hidden="true" /> : <Pen size={12} aria-hidden="true" />;
    if (l.type === 'ellipse') return <Circle size={12} aria-hidden="true" />;
    if (l.type === 'line') return <Minus size={12} aria-hidden="true" />;
    if (l.type === 'arrow') return <MoveUpRight size={12} aria-hidden="true" />;
    return <Square size={12} aria-hidden="true" />;
}

/** Types straight onto the canvas: a text box laid over the text layer. */
function TextEditor({ layer, zoom, onChange, onDone }) {
    const ref = useRef(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        el.select();
    }, [layer.id]);
    const lines = String(layer.text || '').split('\n').length;
    const lh = layer.lineHeight || 1.15;
    return (
        <textarea ref={ref} value={layer.text} aria-label="Edit text" spellCheck
            onChange={(e) => onChange(e.target.value)} onBlur={onDone}
            onKeyDown={(e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); onDone(); } e.stopPropagation(); }}
            placeholder="Type here"
            className="absolute m-0 p-0 border-0 outline-2 outline-dashed outline-indigo-500 bg-transparent resize-none overflow-hidden"
            style={{
                left: layer.x * zoom, top: layer.y * zoom, width: Math.max(40, layer.width * zoom),
                height: Math.max(layer.fontSize * lh, lines * layer.fontSize * lh) * zoom + 4,
                transform: `rotate(${layer.rotation || 0}deg)`, transformOrigin: 'top left',
                fontSize: layer.fontSize * zoom, fontFamily: `"${layer.fontFamily}"`, lineHeight: lh,
                fontWeight: /bold/.test(layer.fontStyle || '') ? 700 : 400, fontStyle: /italic/.test(layer.fontStyle || '') ? 'italic' : 'normal',
                letterSpacing: (layer.letterSpacing || 0) * zoom, textAlign: layer.align || 'left', color: layer.fill || '#1f2a44',
                textDecoration: layer.textDecoration || 'none', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }} />
    );
}

function Section({ title, children }) {
    return (
        <section className="space-y-2">
            <p className="text-[10px] font-black uppercase tracking-widest text-muted">{title}</p>
            {children}
        </section>
    );
}

function Slider({ label, value, min, max, step = 1, pct, unit = '', onChange }) {
    return (
        <label className="block">
            <span className="flex justify-between text-[10px] font-bold text-muted"><span>{label}</span><span className="tabular-nums">{pct ? `${Math.round(value * 100)}%` : `${Math.round(value * 10) / 10}${unit}`}</span></span>
            <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-brand,#6366f1)]" />
        </label>
    );
}

function Toggle({ on, onClick, label, children }) {
    return (
        <button type="button" onClick={onClick} aria-pressed={Boolean(on)} aria-label={label} title={label}
            className={`h-8 min-w-8 px-2 grid place-items-center rounded-lg border text-xs font-bold ${on ? 'bg-brand text-white border-brand' : 'border-border text-muted hover:text-fg hover:border-brand'}`}>
            {children}
        </button>
    );
}

function AlignButtons({ align, label }) {
    const items = [['left', AlignStartVertical, 'Align left'], ['hcenter', AlignCenterVertical, 'Centre horizontally'], ['right', AlignEndVertical, 'Align right'],
        ['top', AlignStartHorizontal, 'Align top'], ['vcenter', AlignCenterHorizontal, 'Centre vertically'], ['bottom', AlignEndHorizontal, 'Align bottom']];
    return (
        <Section title={label}>
            <div className="flex gap-1">
                {items.map(([k, Icon, t]) => <Toggle key={k} onClick={() => align(k)} label={t}><Icon size={14} /></Toggle>)}
            </div>
        </Section>
    );
}

/** A number field bound to one property of the selected layer (kept outside render so typing keeps focus). */
function NumField({ label, k, step = 1, min, sel, update, field }) {
    return (
        <label className="block">
            <span className="text-[10px] font-bold text-muted">{label}</span>
            <input type="number" step={step} min={min} value={Math.round((sel[k] ?? 0) * 100) / 100}
                onChange={(e) => update({ [k]: Number(e.target.value) }, { coalesce: `num-${k}` })} className={field} />
        </label>
    );
}

const FILTER_DEFAULTS = { brightness: 0, contrast: 0, saturation: 0, blur: 0, grayscale: false, sepia: false };

/** Everything that can be changed on one selected layer. */
function Properties({ sel, update, field, align, move, duplicate, remove, setCropping, onEditText }) {
    const t = sel.type;
    const isText = t === 'text' && !isSticker(sel);
    const isStroke = t === 'line' || t === 'arrow' || t === 'draw';
    const filled = !['image', 'line', 'arrow', 'draw'].includes(t) && !isSticker(sel);
    const style = sel.fontStyle || 'normal';
    const toggleStyle = (part) => {
        const has = { bold: /bold/.test(style), italic: /italic/.test(style) };
        has[part] = !has[part];
        update({ fontStyle: [has.italic && 'italic', has.bold && 'bold'].filter(Boolean).join(' ') || 'normal' });
    };
    const deco = sel.textDecoration || '';
    const toggleDeco = (part) => {
        const parts = new Set(deco.split(' ').filter(Boolean));
        if (parts.has(part)) parts.delete(part); else parts.add(part);
        update({ textDecoration: [...parts].join(' ') });
    };
    const f = { ...FILTER_DEFAULTS, ...(sel.filters || {}) };
    const setFilter = (patch) => update({ filters: { ...f, ...patch } }, { coalesce: `filter-${Object.keys(patch)[0]}` });
    const sh = sel.shadow;
    const setShadow = (patch) => update({ shadow: { color: '#000000', blur: 20, x: 8, y: 8, opacity: 0.35, ...(sh || {}), ...patch } }, { coalesce: `shadow-${Object.keys(patch)[0]}` });
    const colour = (key) => (c, o) => update({ [key]: c }, o?.coalesce ? { coalesce: key } : undefined);

    return (
        <>
            <label className="block">
                <span className="text-[10px] font-bold text-muted">Layer name</span>
                <input value={sel.name || ''} onChange={(e) => update({ name: e.target.value }, { coalesce: 'name' })} className={field} />
            </label>

            {isText && (
                <Section title="Text">
                    <textarea rows={3} value={sel.text} aria-label="Text" onChange={(e) => update({ text: e.target.value }, { coalesce: 'text' })} className={`${field} resize-y`} />
                    <button type="button" onClick={onEditText} className="w-full py-1.5 rounded-lg border border-border text-[11px] font-bold hover:border-brand">Edit on the canvas</button>
                    <label className="block">
                        <span className="text-[10px] font-bold text-muted">Font</span>
                        <select value={sel.fontFamily} onChange={(e) => update({ fontFamily: e.target.value })} className={field} style={{ fontFamily: `"${sel.fontFamily}"` }}>
                            {FONT_GROUPS.map(([g, list]) => (
                                <optgroup key={g} label={g}>{list.map((fn) => <option key={fn} value={fn} style={{ fontFamily: `"${fn}"` }}>{fn}</option>)}</optgroup>
                            ))}
                        </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                        <NumField sel={sel} update={update} field={field} label="Size" k="fontSize" min={6} />
                        <NumField sel={sel} update={update} field={field} label="Letter spacing" k="letterSpacing" step={0.5} />
                    </div>
                    <Slider label="Line height" value={sel.lineHeight || 1.15} min={0.7} max={3} step={0.05} onChange={(v) => update({ lineHeight: v }, { coalesce: 'lh' })} />
                    <div className="flex flex-wrap gap-1">
                        <Toggle on={/bold/.test(style)} onClick={() => toggleStyle('bold')} label="Bold"><Bold size={14} /></Toggle>
                        <Toggle on={/italic/.test(style)} onClick={() => toggleStyle('italic')} label="Italic"><Italic size={14} /></Toggle>
                        <Toggle on={deco.includes('underline')} onClick={() => toggleDeco('underline')} label="Underline"><Underline size={14} /></Toggle>
                        <Toggle on={deco.includes('line-through')} onClick={() => toggleDeco('line-through')} label="Strikethrough"><Strikethrough size={14} /></Toggle>
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight], ['justify', AlignJustify]].map(([a, Icon]) => (
                            <Toggle key={a} on={(sel.align || 'left') === a} onClick={() => update({ align: a })} label={`Align text ${a}`}><Icon size={14} /></Toggle>
                        ))}
                        <span className="w-px bg-border mx-0.5" aria-hidden="true" />
                        <Toggle onClick={() => update({ text: sel.text.toUpperCase() })} label="UPPER CASE"><CaseUpper size={14} /></Toggle>
                        <Toggle onClick={() => update({ text: sel.text.toLowerCase() })} label="lower case"><CaseLower size={14} /></Toggle>
                        <Toggle onClick={() => update({ text: sel.text.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase()) })} label="Title Case"><CaseSensitive size={14} /></Toggle>
                    </div>
                </Section>
            )}

            {t === 'draw' && sel.brush !== 'eraser' && (
                <Section title="Brush">
                    <select value={sel.brush || 'pen'} onChange={(e) => update({ brush: e.target.value })} className={field} aria-label="Brush">
                        {Object.entries(BRUSHES).filter(([k]) => k !== 'eraser').map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}
                    </select>
                </Section>
            )}

            {filled && (
                <Section title={isText ? 'Text colour' : 'Fill'}>
                    <ColorField value={sel.fill || ''} allowNone={!isText} onChange={colour('fill')} />
                    {sel.fill && (
                        <>
                            <label className="flex items-center gap-2 text-[11px] font-bold">
                                <input type="checkbox" checked={Boolean(sel.fill2)} onChange={(e) => update({ fill2: e.target.checked ? '#ffffff' : null, gradient: sel.gradient || 'down' })} />
                                Gradient
                            </label>
                            {sel.fill2 && (
                                <>
                                    <ColorField label="Second colour" value={sel.fill2} onChange={colour('fill2')} />
                                    <select value={sel.gradient || 'down'} onChange={(e) => update({ gradient: e.target.value })} className={field} aria-label="Gradient direction">
                                        <option value="down">Top to bottom</option><option value="right">Left to right</option><option value="diagonal">Diagonal</option>
                                    </select>
                                </>
                            )}
                        </>
                    )}
                </Section>
            )}

            {!isSticker(sel) && (
                <Section title={isStroke ? 'Line' : 'Outline'}>
                    <ColorField value={sel.stroke || ''} allowNone={!isStroke} onChange={colour('stroke')} />
                    <Slider label={isStroke ? 'Thickness' : 'Outline width'} value={sel.strokeWidth || 0} min={isStroke ? 1 : 0} max={isText ? 20 : 120} onChange={(v) => update({ strokeWidth: v }, { coalesce: 'sw' })} />
                    {t !== 'draw' && (
                        <label className="flex items-center gap-2 text-[11px] font-bold">
                            <input type="checkbox" checked={Boolean(sel.dash)} onChange={(e) => update({ dash: e.target.checked })} /> Dashed
                        </label>
                    )}
                    {t === 'arrow' && (
                        <div className="flex gap-3 text-[11px] font-bold">
                            <label className="flex items-center gap-1.5"><input type="checkbox" checked={Boolean(sel.headStart)} onChange={(e) => update({ headStart: e.target.checked })} /> Start head</label>
                            <label className="flex items-center gap-1.5"><input type="checkbox" checked={sel.headEnd !== false} onChange={(e) => update({ headEnd: e.target.checked })} /> End head</label>
                        </div>
                    )}
                </Section>
            )}

            {(t === 'rect' || t === 'image') && <Slider label="Corner radius" value={sel.cornerRadius || 0} min={0} max={Math.round(Math.min(sel.width, sel.height) / 2)} onChange={(v) => update({ cornerRadius: v }, { coalesce: 'radius' })} />}
            {t === 'star' && (
                <>
                    <Slider label="Points" value={sel.starPoints || 5} min={3} max={16} onChange={(v) => update({ starPoints: v }, { coalesce: 'pts' })} />
                    <Slider label="Inner size" value={sel.innerRatio || 0.45} min={0.1} max={0.95} step={0.05} pct onChange={(v) => update({ innerRatio: v }, { coalesce: 'inner' })} />
                </>
            )}

            {t === 'image' && (
                <Section title="Picture">
                    <button type="button" onClick={() => setCropping(sel)} className="w-full py-2 rounded-lg border border-border text-xs font-bold flex items-center justify-center gap-1.5 hover:border-brand"><Scissors size={13} aria-hidden="true" /> Cut a piece</button>
                    {sel.crop && <button type="button" onClick={() => update({ crop: null })} className="w-full py-1.5 rounded-lg text-xs text-muted hover:text-fg">Show the whole picture</button>}
                    <Slider label="Brightness" value={f.brightness} min={-0.6} max={0.6} step={0.02} onChange={(v) => setFilter({ brightness: v })} />
                    <Slider label="Contrast" value={f.contrast} min={-60} max={60} onChange={(v) => setFilter({ contrast: v })} />
                    <Slider label="Saturation" value={f.saturation} min={-2} max={2} step={0.05} onChange={(v) => setFilter({ saturation: v })} />
                    <Slider label="Blur" value={f.blur} min={0} max={40} onChange={(v) => setFilter({ blur: v })} />
                    <div className="flex gap-3 text-[11px] font-bold">
                        <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.grayscale} onChange={(e) => setFilter({ grayscale: e.target.checked })} /> Black & white</label>
                        <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.sepia} onChange={(e) => setFilter({ sepia: e.target.checked })} /> Sepia</label>
                    </div>
                    {sel.filters && <button type="button" onClick={() => update({ filters: null })} className="w-full py-1.5 rounded-lg text-xs text-muted hover:text-fg">Reset adjustments</button>}
                    {sel.credit && <p className="text-[10px] text-muted">Photo: {sel.credit}</p>}
                </Section>
            )}

            {sel.brush !== 'eraser' && (
                <Section title="Effects">
                    <Slider label="Opacity" value={sel.opacity ?? 1} min={0.05} max={1} step={0.05} pct onChange={(v) => update({ opacity: v }, { coalesce: 'opacity' })} />
                    <label className="flex items-center gap-2 text-[11px] font-bold">
                        <input type="checkbox" checked={Boolean(sh)} onChange={(e) => update({ shadow: e.target.checked ? { color: '#000000', blur: 20, x: 8, y: 8, opacity: 0.35 } : null })} /> Shadow
                    </label>
                    {sh && (
                        <div className="space-y-2 pl-1">
                            <ColorField value={sh.color} onChange={(c) => setShadow({ color: c })} />
                            <Slider label="Blur" value={sh.blur ?? 20} min={0} max={100} onChange={(v) => setShadow({ blur: v })} />
                            <div className="grid grid-cols-2 gap-2">
                                <Slider label="Move right" value={sh.x ?? 8} min={-60} max={60} onChange={(v) => setShadow({ x: v })} />
                                <Slider label="Move down" value={sh.y ?? 8} min={-60} max={60} onChange={(v) => setShadow({ y: v })} />
                            </div>
                            <Slider label="Strength" value={sh.opacity ?? 0.35} min={0.05} max={1} step={0.05} pct onChange={(v) => setShadow({ opacity: v })} />
                        </div>
                    )}
                    <div className="flex gap-1">
                        <Toggle on={sel.flipX} onClick={() => update({ flipX: !sel.flipX })} label="Flip left to right"><FlipHorizontal2 size={14} /></Toggle>
                        <Toggle on={sel.flipY} onClick={() => update({ flipY: !sel.flipY })} label="Flip upside down"><FlipVertical2 size={14} /></Toggle>
                    </div>
                </Section>
            )}

            <Section title="Position and size">
                <div className="grid grid-cols-2 gap-2">
                    <NumField sel={sel} update={update} field={field} label="X" k="x" /><NumField sel={sel} update={update} field={field} label="Y" k="y" />
                    {!hasPoints(sel) && <><NumField sel={sel} update={update} field={field} label="Width" k="width" min={1} /><NumField sel={sel} update={update} field={field} label="Height" k="height" min={1} /></>}
                    <NumField sel={sel} update={update} field={field} label="Rotation" k="rotation" />
                </div>
            </Section>
            <AlignButtons align={align} label="Align on the canvas" />
            <div className="grid grid-cols-2 gap-2 pt-1">
                <button type="button" onClick={() => move('top')} className="py-1.5 rounded-lg border border-border text-[11px] font-bold hover:border-brand">To front</button>
                <button type="button" onClick={() => move('bottom')} className="py-1.5 rounded-lg border border-border text-[11px] font-bold hover:border-brand">To back</button>
                <button type="button" onClick={duplicate} className="py-1.5 rounded-lg border border-border text-[11px] font-bold hover:border-brand">Duplicate</button>
                <button type="button" onClick={remove} className="py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-[11px] font-bold hover:bg-rose-500/10">Delete</button>
            </div>
        </>
    );
}

function ArchIcon({ size = 18 }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M5 21V11a7 7 0 0 1 14 0v10" />
        </svg>
    );
}
