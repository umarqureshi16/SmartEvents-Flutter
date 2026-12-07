/// Where a notification leads. The API gives each notification a `link`: the
/// website path of what it is about (see server/services/notificationLinks.js
/// in the main project). This maps those paths to the app's own screens.
library;

/// The app route for a website [link], or null when there is nothing to open.
String? appRouteFor(String? link) {
  if (link == null || !link.startsWith('/') || link.startsWith('//')) return null;
  final uri = Uri.tryParse(link);
  if (uri == null) return null;
  final parts = uri.pathSegments.where((s) => s.isNotEmpty).toList();
  if (parts.isEmpty) return null;
  final id = parts.length > 1 ? parts[1] : null;
  switch (parts.first) {
    case 'negotiate':
      if (id == null) return null;
      return uri.queryParameters['view'] == 'design' ? '/booking-design/$id' : '/negotiate/$id';
    case 'events':
      return id == null ? null : '/event/$id';
    case 'my-events':
      return '/listings';
    case 'design-studio':
      return '/designs';
    case 'live-requests':
    case 'tickets':
    case 'services':
    case 'reviews':
      return '/${parts.first}';
    default:
      return null;
  }
}

/// What tapping it opens, e.g. "Open the booking".
String? openLabelFor(String? link) {
  final route = appRouteFor(link);
  if (route == null) return null;
  if (route.startsWith('/booking-design/')) return 'Open the design';
  if (route.startsWith('/negotiate/')) return 'Open the booking';
  if (route.startsWith('/event/')) return 'Open the event';
  return switch (route) {
    '/live-requests' => 'Open live requests',
    '/tickets' => 'Open my tickets',
    '/listings' => 'Open my events',
    '/services' => 'Open my packages',
    '/designs' => 'Open Design Studio',
    '/reviews' => 'Open my reviews',
    _ => 'Open',
  };
}
