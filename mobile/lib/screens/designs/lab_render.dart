// Draws Design Lab layers in the app exactly as the website saves them
// (client/src/components/lab/LabShape.jsx and labUtils.js in the main
// project): shapes, freehand drawing, lines and arrows, text, and pictures
// with their crop and adjustments.
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/api_client.dart';

Color? labColor(dynamic h) {
  if (h is! String || h.isEmpty) return null;
  final s = h.replaceAll('#', '');
  final full = s.length == 3 ? s.split('').map((c) => '$c$c').join() : s;
  final n = int.tryParse(full, radix: 16);
  return n == null || full.length != 6 ? null : Color(0xFF000000 | n);
}

double _n(dynamic v, [double d = 0]) => v is num ? v.toDouble() : d;

// ---------------------------------------------------------------- fonts

/// Fonts in the same groups as the website's font picker.
const labFontGroups = <(String, List<String>)>[
  ('Serif', ['Playfair Display', 'Cormorant Garamond', 'Cinzel', 'Lora', 'Georgia', 'Times New Roman', 'Palatino Linotype']),
  ('Sans serif', ['Montserrat', 'Poppins', 'Raleway', 'Josefin Sans', 'Arial', 'Verdana', 'Trebuchet MS']),
  ('Script & handwriting', ['Great Vibes', 'Dancing Script', 'Parisienne', 'Pacifico', 'Satisfy', 'Caveat', 'Allura', 'Brush Script MT']),
  ('Display', ['Bebas Neue', 'Lobster', 'Abril Fatface', 'Righteous', 'Courier New']),
  ('Urdu & Arabic', ['Noto Nastaliq Urdu', 'Amiri', 'Reem Kufi']),
];

/// Desktop fonts the website can use have a close Google font on phones.
const _stand = {
  'Georgia': 'Gelasio',
  'Times New Roman': 'Tinos',
  'Palatino Linotype': 'EB Garamond',
  'Arial': 'Arimo',
  'Verdana': 'Open Sans',
  'Trebuchet MS': 'Fira Sans',
  'Brush Script MT': 'Kaushan Script',
  'Courier New': 'Cousine',
};

TextStyle labFont(String? family, TextStyle base) {
  final f = _stand[family] ?? family ?? 'Montserrat';
  try {
    return GoogleFonts.getFont(f, textStyle: base);
  } catch (_) {
    return base;
  }
}

// ---------------------------------------------------------------- shapes

List<List<double>> _regular(int n, [double turn = -math.pi / 2]) =>
    [for (var i = 0; i < n; i++) [math.cos(turn + i * 2 * math.pi / n), math.sin(turn + i * 2 * math.pi / n)]];

final Map<String, List<List<double>> Function()> _raw = {
  'triangle': () => [[0.5, 0], [1, 1], [0, 1]],
  'diamond': () => [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  'pentagon': () => _regular(5),
  'hexagon': () => _regular(6, 0),
  'heart': () => [
        for (var i = 0; i < 72; i++)
          () {
            final t = i / 72 * 2 * math.pi;
            return [16 * math.pow(math.sin(t), 3).toDouble(), -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))];
          }(),
      ],
  'bubble': () => [[0, 0], [1, 0], [1, 0.75], [0.42, 0.75], [0.22, 1], [0.26, 0.75], [0, 0.75]],
  'chevron': () => [[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]],
};

/// The shapes the website calls "poly", in the same order as its shape panel.
const labPolyShapes = ['triangle', 'diamond', 'pentagon', 'hexagon', 'heart', 'bubble', 'chevron'];

/// Points of a closed shape stretched to fill a w x h box.
List<Offset> shapePoints(String? shape, double w, double h) {
  final pts = (_raw[shape] ?? _raw['triangle']!)();
  final xs = pts.map((p) => p[0]);
  final ys = pts.map((p) => p[1]);
  final x0 = xs.reduce(math.min), x1 = xs.reduce(math.max), y0 = ys.reduce(math.min), y1 = ys.reduce(math.max);
  return [for (final p in pts) Offset((p[0] - x0) / ((x1 - x0) == 0 ? 1 : x1 - x0) * w, (p[1] - y0) / ((y1 - y0) == 0 ? 1 : y1 - y0) * h)];
}

/// Freehand brushes, as on the website.
class LabBrush {
  const LabBrush(this.label, this.size, {this.smooth = true, this.round = true, this.opacity = 1, this.dashed = false, this.multiply = false});
  final String label;
  final double size;
  final bool smooth, round, dashed, multiply;
  final double opacity;
}

const labBrushes = {
  'pen': LabBrush('Pen', 8),
  'pencil': LabBrush('Pencil', 3, smooth: false, opacity: 0.85),
  'marker': LabBrush('Marker', 22),
  'highlighter': LabBrush('Highlighter', 34, round: false, opacity: 0.4, multiply: true),
  'dashed': LabBrush('Dashed', 6, dashed: true),
  'eraser': LabBrush('Eraser', 40),
};

List<Offset> _pts(dynamic raw, double k) {
  final l = raw is List ? raw.whereType<num>().map((e) => e.toDouble()).toList() : <double>[];
  return [for (var i = 0; i + 1 < l.length; i += 2) Offset(l[i] * k, l[i + 1] * k)];
}

Path _polyline(List<Offset> p, {bool smooth = false}) {
  final path = Path();
  if (p.isEmpty) return path;
  path.moveTo(p.first.dx, p.first.dy);
  if (!smooth || p.length < 3) {
    for (final o in p.skip(1)) {
      path.lineTo(o.dx, o.dy);
    }
    return path;
  }
  // Through the midpoints, like the website's smoothed lines.
  for (var i = 1; i < p.length - 1; i++) {
    final mid = Offset((p[i].dx + p[i + 1].dx) / 2, (p[i].dy + p[i + 1].dy) / 2);
    path.quadraticBezierTo(p[i].dx, p[i].dy, mid.dx, mid.dy);
  }
  path.lineTo(p.last.dx, p.last.dy);
  return path;
}

Path _dash(Path src, double on, double off) {
  final out = Path();
  for (final m in src.computeMetrics()) {
    var d = 0.0;
    while (d < m.length) {
      out.addPath(m.extractPath(d, math.min(d + on, m.length)), Offset.zero);
      d += on + off;
    }
  }
  return out;
}

/// Paints one shape, line or drawing layer at scale [k].
class LabShapePainter extends CustomPainter {
  LabShapePainter(this.l, this.k, this.background);
  final Map<String, dynamic> l;
  final double k;
  final Color background;

  @override
  void paint(Canvas canvas, Size size) {
    _lastSize = size;
    final type = l['type'];
    final w = size.width, h = size.height;
    final sw = _n(l['strokeWidth']) * k;
    final stroke = labColor(l['stroke']);
    final shadow = l['shadow'] is Map ? Map<String, dynamic>.from(l['shadow'] as Map) : null;

    void drawShadow(Path p, {bool strokeOnly = false, double width = 0}) {
      if (shadow == null) return;
      final c = (labColor(shadow['color']) ?? Colors.black).withValues(alpha: _n(shadow['opacity'], 0.35));
      final paint = Paint()
        ..color = c
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, math.max(0.1, _n(shadow['blur'], 20) * k / 2));
      if (strokeOnly) {
        paint
          ..style = PaintingStyle.stroke
          ..strokeWidth = width
          ..strokeCap = StrokeCap.round;
      }
      canvas.drawPath(p.shift(Offset(_n(shadow['x'], 8) * k, _n(shadow['y'], 8) * k)), paint);
    }

    // Lines, arrows and drawings.
    if (type == 'line' || type == 'arrow' || type == 'draw') {
      final brush = labBrushes[l['brush']] ?? labBrushes['pen']!;
      final width = type == 'draw' ? (sw > 0 ? sw : brush.size * k) : (sw > 0 ? sw : 6 * k);
      var pts = _pts(l['points'], k);
      if (pts.length < 2) pts = [Offset(0, h / 2), Offset(w, h / 2)];
      var path = _polyline(pts, smooth: type == 'draw' && brush.smooth);
      final eraser = l['brush'] == 'eraser';
      final dashed = type == 'draw' ? brush.dashed : l['dash'] == true;
      if (dashed) path = _dash(path, width * 2, width * 1.8);
      final colour = eraser ? background : (stroke ?? labColor(l['fill']) ?? const Color(0xFF1F2A44));
      final paint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = width
        ..strokeCap = brush.round || type != 'draw' ? StrokeCap.round : StrokeCap.square
        ..strokeJoin = StrokeJoin.round
        ..color = colour.withValues(alpha: type == 'draw' ? brush.opacity : 1)
        ..blendMode = type == 'draw' && brush.multiply ? BlendMode.multiply : BlendMode.srcOver;
      if (!eraser) drawShadow(path, strokeOnly: true, width: width);
      canvas.drawPath(path, paint);
      if (type == 'arrow' && pts.length >= 2) {
        final head = Paint()..color = colour;
        void tip(Offset from, Offset to) {
          final a = math.atan2(to.dy - from.dy, to.dx - from.dx);
          final len = width * 3.2;
          final p = Path()
            ..moveTo(to.dx + math.cos(a) * len * 0.35, to.dy + math.sin(a) * len * 0.35)
            ..lineTo(to.dx - math.cos(a - 0.5) * len, to.dy - math.sin(a - 0.5) * len)
            ..lineTo(to.dx - math.cos(a + 0.5) * len, to.dy - math.sin(a + 0.5) * len)
            ..close();
          canvas.drawPath(p, head);
        }

        if (l['headEnd'] != false) tip(pts[pts.length - 2], pts.last);
        if (l['headStart'] == true) tip(pts[1], pts.first);
      }
      return;
    }

    // Closed shapes.
    final rect = Offset.zero & size;
    Path path;
    switch (type) {
      case 'ellipse':
        path = Path()..addOval(rect);
      case 'arch':
        path = Path()..addRRect(RRect.fromRectAndCorners(rect, topLeft: Radius.circular(w / 2), topRight: Radius.circular(w / 2)));
      case 'star':
        final n = _n(l['starPoints'], 5).round().clamp(3, 30);
        final r = math.min(w, h) / 2;
        final inner = r * _n(l['innerRatio'], 0.45);
        final c = Offset(w / 2, h / 2);
        path = Path();
        for (var i = 0; i < n * 2; i++) {
          final rr = i.isEven ? r : inner;
          final a = -math.pi / 2 + i * math.pi / n;
          final o = c + Offset(math.cos(a) * rr, math.sin(a) * rr);
          i == 0 ? path.moveTo(o.dx, o.dy) : path.lineTo(o.dx, o.dy);
        }
        path.close();
      case 'poly':
        path = Path()..addPolygon(shapePoints(l['shape'] as String?, w, h), true);
      default:
        path = Path()..addRRect(RRect.fromRectAndRadius(rect, Radius.circular(_n(l['cornerRadius']) * k)));
    }
    drawShadow(path);
    final fill = labColor(l['fill']);
    if (fill != null) {
      final paint = Paint()..color = fill;
      final fill2 = labColor(l['fill2']);
      if (fill2 != null) paint.shader = labGradient(l['gradient'], fill, fill2).createShader(rect);
      canvas.drawPath(path, paint);
    }
    if (stroke != null && sw > 0) {
      final outline = l['dash'] == true ? _dash(path, sw * 3, sw * 2) : path;
      canvas.drawPath(outline, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = sw
        ..color = stroke);
    }
  }

  /// Taps count only on what is painted (a stroke, or inside a shape), so a
  /// drawing on top does not hide the shapes under its empty corners.
  @override
  bool? hitTest(Offset position) {
    final type = l['type'];
    final size = _lastSize;
    if (size == null) return true;
    if (type == 'line' || type == 'arrow' || type == 'draw') {
      final brush = labBrushes[l['brush']] ?? labBrushes['pen']!;
      final sw = _n(l['strokeWidth']) * k;
      final reach = math.max(12.0, (sw > 0 ? sw : brush.size * k) / 2 + 6);
      var pts = _pts(l['points'], k);
      if (pts.length < 2) pts = [Offset(0, size.height / 2), Offset(size.width, size.height / 2)];
      for (var i = 0; i + 1 < pts.length; i++) {
        if (_segmentDistance(position, pts[i], pts[i + 1]) <= reach) return true;
      }
      return false;
    }
    if (type == 'poly') return Path().also((p) => p.addPolygon(shapePoints(l['shape'] as String?, size.width, size.height), true)).contains(position);
    if (type == 'ellipse') return (Path()..addOval(Offset.zero & size)).contains(position);
    return true;
  }

  Size? _lastSize;

  @override
  bool shouldRepaint(LabShapePainter old) => true;
}

double _segmentDistance(Offset p, Offset a, Offset b) {
  final ab = b - a;
  final len2 = ab.dx * ab.dx + ab.dy * ab.dy;
  if (len2 == 0) return (p - a).distance;
  final t = (((p.dx - a.dx) * ab.dx + (p.dy - a.dy) * ab.dy) / len2).clamp(0.0, 1.0);
  return (p - (a + ab * t)).distance;
}

extension _Also<T> on T {
  T also(void Function(T) f) {
    f(this);
    return this;
  }
}

LinearGradient labGradient(dynamic dir, Color a, Color b) => switch (dir) {
      'right' => LinearGradient(colors: [a, b]),
      'diagonal' => LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [a, b]),
      _ => LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [a, b]),
    };

// ---------------------------------------------------------------- pictures

/// Colour matrix for the website's picture adjustments (Konva's filters).
List<double>? labPictureMatrix(Map? f) {
  if (f == null) return null;
  List<double> m = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  List<double> mul(List<double> a, List<double> b) {
    // a applied after b
    final out = List<double>.filled(20, 0);
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 5; c++) {
        var v = c == 4 ? a[r * 5 + 4] : 0.0;
        for (var i = 0; i < 4; i++) {
          v += a[r * 5 + i] * b[i * 5 + c];
        }
        out[r * 5 + c] = v;
      }
    }
    return out;
  }

  var any = false;
  final br = _n(f['brightness']);
  if (br != 0) {
    any = true;
    m = mul([1, 0, 0, 0, br * 255, 0, 1, 0, 0, br * 255, 0, 0, 1, 0, br * 255, 0, 0, 0, 1, 0], m);
  }
  final ct = _n(f['contrast']);
  if (ct != 0) {
    any = true;
    final a = math.pow((ct + 100) / 100, 2).toDouble();
    final t = 127.5 * (1 - a);
    m = mul([a, 0, 0, 0, t, 0, a, 0, 0, t, 0, 0, a, 0, t, 0, 0, 0, 1, 0], m);
  }
  final sat = _n(f['saturation']);
  if (sat != 0) {
    any = true;
    final s = math.pow(2, sat).toDouble();
    const lr = 0.2126, lg = 0.7152, lb = 0.0722;
    m = mul([
      lr * (1 - s) + s, lg * (1 - s), lb * (1 - s), 0, 0,
      lr * (1 - s), lg * (1 - s) + s, lb * (1 - s), 0, 0,
      lr * (1 - s), lg * (1 - s), lb * (1 - s) + s, 0, 0,
      0, 0, 0, 1, 0,
    ], m);
  }
  if (f['grayscale'] == true) {
    any = true;
    m = mul([0.34, 0.5, 0.16, 0, 0, 0.34, 0.5, 0.16, 0, 0, 0.34, 0.5, 0.16, 0, 0, 0, 0, 0, 1, 0], m);
  }
  if (f['sepia'] == true) {
    any = true;
    m = mul([0.393, 0.769, 0.189, 0, 0, 0.349, 0.686, 0.168, 0, 0, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0], m);
  }
  return any ? m : null;
}

/// A picture layer: its cut-out piece (crop), rounded corners, outline,
/// shadow and adjustments.
class LabPicture extends StatefulWidget {
  const LabPicture({super.key, required this.layer, required this.k});
  final Map<String, dynamic> layer;
  final double k;
  @override
  State<LabPicture> createState() => _LabPictureState();
}

class _LabPictureState extends State<LabPicture> {
  ui.Image? _img;
  ImageStream? _stream;
  ImageStreamListener? _listener;
  String? _src;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _resolve();
  }

  @override
  void didUpdateWidget(LabPicture old) {
    super.didUpdateWidget(old);
    _resolve();
  }

  void _resolve() {
    final src = '${widget.layer['src'] ?? ''}';
    if (src == _src) return;
    _src = src;
    _stop();
    if (src.isEmpty) return;
    _stream = CachedNetworkImageProvider(Api.absolute(src) ?? src).resolve(createLocalImageConfiguration(context));
    _listener = ImageStreamListener((info, _) {
      if (mounted) setState(() => _img = info.image);
    }, onError: (_, _) {});
    _stream!.addListener(_listener!);
  }

  void _stop() {
    if (_stream != null && _listener != null) _stream!.removeListener(_listener!);
  }

  @override
  void dispose() {
    _stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final img = _img;
    if (img == null) return Container(color: const Color(0xFFE5E7EB));
    return CustomPaint(painter: _PicturePainter(img, widget.layer, widget.k), size: Size.infinite);
  }
}

class _PicturePainter extends CustomPainter {
  _PicturePainter(this.img, this.l, this.k);
  final ui.Image img;
  final Map<String, dynamic> l;
  final double k;

  @override
  void paint(Canvas canvas, Size size) {
    final crop = l['crop'] is Map ? Map<String, dynamic>.from(l['crop'] as Map) : null;
    final src = crop == null
        ? Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble())
        : Rect.fromLTWH(_n(crop['x']), _n(crop['y']), _n(crop['width'], img.width.toDouble()), _n(crop['height'], img.height.toDouble()));
    final dst = Offset.zero & size;
    final rr = RRect.fromRectAndRadius(dst, Radius.circular(_n(l['cornerRadius']) * k));
    final shadow = l['shadow'] is Map ? Map<String, dynamic>.from(l['shadow'] as Map) : null;
    if (shadow != null) {
      canvas.drawRRect(
          rr.shift(Offset(_n(shadow['x'], 8) * k, _n(shadow['y'], 8) * k)),
          Paint()
            ..color = (labColor(shadow['color']) ?? Colors.black).withValues(alpha: _n(shadow['opacity'], 0.35))
            ..maskFilter = MaskFilter.blur(BlurStyle.normal, math.max(0.1, _n(shadow['blur'], 20) * k / 2)));
    }
    final f = l['filters'] is Map ? l['filters'] as Map : null;
    final paint = Paint()..filterQuality = FilterQuality.medium;
    final matrix = labPictureMatrix(f);
    if (matrix != null) paint.colorFilter = ColorFilter.matrix(matrix);
    final blur = _n(f?['blur']) * k;
    if (blur > 0) paint.imageFilter = ui.ImageFilter.blur(sigmaX: blur / 2, sigmaY: blur / 2);
    canvas.save();
    canvas.clipRRect(rr);
    canvas.drawImageRect(img, src, dst, paint);
    canvas.restore();
    final stroke = labColor(l['stroke']);
    final sw = _n(l['strokeWidth']) * k;
    if (stroke != null && sw > 0) {
      canvas.drawRRect(rr, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = sw
        ..color = stroke);
    }
  }

  @override
  bool shouldRepaint(_PicturePainter old) => old.img != img || old.l != l || old.k != k;
}

// ---------------------------------------------------------------- text

bool labIsSticker(Map<String, dynamic> l) {
  final t = '${l['text'] ?? ''}';
  return l['type'] == 'text' && (l['sticker'] == true || (t.runes.length <= 2 && t.isNotEmpty && t.codeUnitAt(0) > 0x2000));
}

/// A text layer: font, size, weight, slant, underline, spacing, line height,
/// alignment, colour or gradient, outline and shadow.
Widget labText(Map<String, dynamic> l, double k) {
  final style = '${l['fontStyle'] ?? ''}';
  final deco = '${l['textDecoration'] ?? ''}';
  final shadow = l['shadow'] is Map ? Map<String, dynamic>.from(l['shadow'] as Map) : null;
  final fill = labColor(l['fill']) ?? const Color(0xFF1F2A44);
  final base = TextStyle(
    fontSize: math.max(1, _n(l['fontSize'], 72) * k),
    height: _n(l['lineHeight'], 1.15),
    letterSpacing: _n(l['letterSpacing']) * k,
    fontWeight: style.contains('bold') ? FontWeight.w700 : FontWeight.w400,
    fontStyle: style.contains('italic') ? FontStyle.italic : FontStyle.normal,
    decoration: TextDecoration.combine([
      if (deco.contains('underline')) TextDecoration.underline,
      if (deco.contains('line-through')) TextDecoration.lineThrough,
    ]),
    decorationColor: fill,
    shadows: shadow == null
        ? null
        : [
            Shadow(
              color: (labColor(shadow['color']) ?? Colors.black).withValues(alpha: _n(shadow['opacity'], 0.35)),
              blurRadius: _n(shadow['blur'], 20) * k / 2,
              offset: Offset(_n(shadow['x'], 8) * k, _n(shadow['y'], 8) * k),
            ),
          ],
  );
  final font = labFont(l['fontFamily'] as String?, base);
  final align = switch (l['align']) {
    'center' => TextAlign.center,
    'right' => TextAlign.right,
    'justify' => TextAlign.justify,
    _ => TextAlign.left,
  };
  final text = '${l['text'] ?? ''}';
  final fill2 = labColor(l['fill2']);
  Widget filled = Text(text, textAlign: align, style: font.copyWith(color: fill2 == null ? fill : Colors.white));
  if (fill2 != null) {
    filled = ShaderMask(blendMode: BlendMode.srcIn, shaderCallback: (r) => labGradient(l['gradient'], fill, fill2).createShader(r), child: filled);
  }
  final stroke = labColor(l['stroke']);
  final sw = _n(l['strokeWidth']) * k;
  if (stroke == null || sw <= 0) return filled;
  return Stack(children: [
    Text(text, textAlign: align, style: font.copyWith(shadows: const [], foreground: Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = sw
      ..color = stroke)),
    filled,
  ]);
}
