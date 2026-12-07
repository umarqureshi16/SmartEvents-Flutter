import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:smartevents/screens/designs/lab_render.dart';

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  test('shapes fill their box', () {
    for (final s in labPolyShapes) {
      final pts = shapePoints(s, 200, 100);
      expect(pts.map((p) => p.dx).reduce((a, b) => a < b ? a : b), closeTo(0, 0.001), reason: s);
      expect(pts.map((p) => p.dx).reduce((a, b) => a > b ? a : b), closeTo(200, 0.001), reason: s);
      expect(pts.map((p) => p.dy).reduce((a, b) => a > b ? a : b), closeTo(100, 0.001), reason: s);
    }
  });

  test('picture adjustments become a colour matrix', () {
    expect(labPictureMatrix(null), isNull);
    expect(labPictureMatrix({'brightness': 0, 'grayscale': false}), isNull);
    final m = labPictureMatrix({'grayscale': true})!;
    expect(m.sublist(0, 3), [0.34, 0.5, 0.16]);
    expect(labPictureMatrix({'brightness': 0.2})![4], closeTo(51, 0.001));
  });

  testWidgets('every kind of layer the website saves can be drawn', (tester) async {
    final layers = <Map<String, dynamic>>[
      {'type': 'rect', 'width': 200, 'height': 100, 'fill': '#d4af37', 'fill2': '#ffffff', 'gradient': 'diagonal', 'stroke': '#000000', 'strokeWidth': 4, 'dash': true, 'cornerRadius': 12, 'shadow': {'color': '#000000', 'blur': 10, 'x': 4, 'y': 4, 'opacity': 0.4}},
      {'type': 'rect', 'width': 200, 'height': 100, 'fill': '', 'stroke': '#d4af37', 'strokeWidth': 14},
      {'type': 'ellipse', 'width': 100, 'height': 100, 'fill': '#f4a6c0'},
      {'type': 'arch', 'width': 100, 'height': 160, 'fill': '#7a1f2b'},
      {'type': 'star', 'width': 100, 'height': 100, 'fill': '#f2c94c', 'starPoints': 7, 'innerRatio': 0.3},
      for (final s in labPolyShapes) {'type': 'poly', 'shape': s, 'width': 100, 'height': 100, 'fill': '#2e5aac'},
      {'type': 'line', 'width': 100, 'height': 20},
      {'type': 'line', 'width': 100, 'height': 50, 'points': [0, 0, 100, 50], 'stroke': '#111111', 'strokeWidth': 6, 'dash': true},
      {'type': 'arrow', 'width': 100, 'height': 1, 'points': [0, 0, 100, 0], 'stroke': '#111111', 'strokeWidth': 6, 'headStart': true},
      for (final b in labBrushes.keys) {'type': 'draw', 'brush': b, 'width': 50, 'height': 50, 'points': [0, 0, 10, 20, 30, 10, 50, 50], 'stroke': '#c0392b', 'strokeWidth': 8},
    ];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: Wrap(children: [
          for (final l in layers)
            SizedBox(width: 60, height: 60, child: CustomPaint(painter: LabShapePainter(l, 0.3, Colors.white))),
          SizedBox(
            width: 200,
            child: labText({'type': 'text', 'text': 'Mehndi', 'fontSize': 60, 'fontFamily': 'Arial', 'fontStyle': 'italic bold', 'textDecoration': 'underline line-through', 'letterSpacing': 4, 'lineHeight': 1.4, 'align': 'justify', 'fill': '#7a1f2b', 'fill2': '#d4af37', 'stroke': '#000000', 'strokeWidth': 2, 'shadow': {'blur': 4}}, 0.5),
          ),
        ]),
      ),
    ));
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.byType(CustomPaint), findsWidgets);
    expect(labIsSticker({'type': 'text', 'text': '🌸'}), isTrue);
    expect(labIsSticker({'type': 'text', 'text': 'خوش'}), isFalse);
  });
}
