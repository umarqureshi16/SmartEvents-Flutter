import 'package:flutter_test/flutter_test.dart';
import 'package:smartevents/core/notification_links.dart';

void main() {
  test('website links map to app screens', () {
    expect(appRouteFor('/negotiate/abc'), '/negotiate/abc');
    expect(appRouteFor('/negotiate/abc?view=design'), '/booking-design/abc');
    expect(appRouteFor('/events/e1'), '/event/e1');
    expect(appRouteFor('/my-events'), '/listings');
    expect(appRouteFor('/design-studio'), '/designs');
    for (final p in ['/live-requests', '/tickets', '/services', '/reviews']) {
      expect(appRouteFor(p), p);
    }
  });

  test('nothing to open', () {
    for (final l in [null, '', '//evil.com/x', 'https://x.com', '/unknown', '/negotiate']) {
      expect(appRouteFor(l), isNull, reason: '$l');
      expect(openLabelFor(l), isNull);
    }
  });

  test('labels', () {
    expect(openLabelFor('/negotiate/a'), 'Open the booking');
    expect(openLabelFor('/negotiate/a?view=design'), 'Open the design');
    expect(openLabelFor('/tickets'), 'Open my tickets');
  });
}
