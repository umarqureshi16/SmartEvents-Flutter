import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:go_router/go_router.dart';

import '../core/theme.dart';
import '../models/models.dart';

/// The website's hero ("Your Event. Your Price." with the rotating green
/// word, the green glow and two clear actions) at the top of the signed-in
/// home screen, with the actions each role uses most.
class HomeHero extends StatefulWidget {
  const HomeHero({super.key, required this.user});
  final AppUser? user;
  @override
  State<HomeHero> createState() => _HomeHeroState();
}

// Same colours as the website's hero (client/src/pages/Home.jsx).
const _slate900 = Color(0xFF0F172A);
const _slate800 = Color(0xFF1E293B);
const _glow = Color(0xFF0ABF53);
const _emerald400 = Color(0xFF34D399);
const _slate300 = Color(0xFFCBD5E1);

class _Action {
  const _Action(this.icon, this.label, this.path, {this.tab = false});
  final IconData icon;
  final String label;
  final String path;
  final bool tab; // a bottom-bar tab: go, not push
}

class _HomeHeroState extends State<HomeHero> {
  static const _words = ['Counter-Offer Bids.', 'Offers From Nearby.', 'Escrow Payments.', 'Verified Vendors.'];
  int _i = 0;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(milliseconds: 2800), (_) {
      if (mounted) setState(() => _i = (_i + 1) % _words.length);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _open(_Action a) => a.tab ? context.go(a.path) : context.push(a.path);

  @override
  Widget build(BuildContext context) {
    final u = widget.user;
    final role = u?.role ?? 'customer';
    // "Super Admin" would read "Welcome back, Super": the Super Admin gets the title.
    final first = role == 'superadmin' ? 'Super Admin' : (u?.name ?? '').split(' ').first;
    final brand = Theme.of(context).colorScheme.primary;

    final (String line, _Action main, _Action second, List<_Action> quick) = switch (role) {
      'provider' => (
          'Organizers near you post what they need. Answer with their price or yours, and win the booking.',
          const _Action(Icons.radar_rounded, 'Requests near you', '/live-requests'),
          const _Action(Icons.palette_outlined, 'Design studio', '/designs'),
          const [
            _Action(Icons.handshake_outlined, 'Offers', '/bookings', tab: true),
            _Action(Icons.brush_rounded, 'Design Lab', '/design-lab/user/me'),
            _Action(Icons.calendar_month_outlined, 'Availability', '/availability'),
            _Action(Icons.payments_outlined, 'Revenue', '/revenue'),
          ],
        ),
      'admin' || 'superadmin' => (
          'Keep the marketplace safe: accounts, listings, disputes and announcements in one place.',
          _Action(Icons.shield_outlined, 'Admin console', role == 'superadmin' ? '/super-admin' : '/admin'),
          const _Action(Icons.auto_awesome_rounded, 'Ask Smartie', '/smartie', tab: true),
          const [
            _Action(Icons.storefront_outlined, 'Vendors', '/vendors', tab: true),
            _Action(Icons.event_rounded, 'Events', '/', tab: true),
            _Action(Icons.notifications_none_rounded, 'Alerts', '/notifications'),
            _Action(Icons.settings_outlined, 'Settings', '/settings'),
          ],
        ),
      _ => (
          'Say what you need and your price. Vendors nearby send offers in minutes, and the one you pick is booked with escrow.',
          const _Action(Icons.radar_rounded, 'Get offers nearby', '/live-requests'),
          const _Action(Icons.auto_awesome_rounded, 'Ask Smartie', '/smartie', tab: true),
          const [
            _Action(Icons.event_note_rounded, 'My events', '/events'),
            _Action(Icons.brush_rounded, 'Design Lab', '/design-lab/user/me'),
            _Action(Icons.calculate_outlined, 'Planning', '/planning'),
            _Action(Icons.qr_code_2_rounded, 'Passes', '/tickets'),
          ],
        ),
    };

    final w = MediaQuery.sizeOf(context).width;
    final h1 = w < 360 ? 28.0 : 32.0;

    final card = ClipRRect(
      borderRadius: BorderRadius.circular(28),
      child: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(colors: [_slate900, _slate800], begin: Alignment.topLeft, end: Alignment.bottomRight),
        ),
        child: Stack(children: [
          // The website's green glow, top right, and a softer one bottom left.
          Positioned(
            right: -90,
            top: -110,
            child: Container(
              width: 260,
              height: 260,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [_glow.withValues(alpha: 0.32), _glow.withValues(alpha: 0)])),
            ),
          ),
          Positioned(
            left: -70,
            bottom: -90,
            child: Container(
              width: 200,
              height: 200,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [brand.withValues(alpha: 0.28), brand.withValues(alpha: 0)])),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Container(width: 8, height: 8, decoration: const BoxDecoration(color: _glow, shape: BoxShape.circle))
                    .animate(onPlay: (c) => c.repeat(reverse: true))
                    .fade(begin: 1, end: 0.35, duration: 900.ms),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(first.isEmpty ? 'Welcome back' : 'Welcome back, $first',
                      maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: _slate300, fontSize: 13, fontWeight: FontWeight.w600)),
                ),
              ]),
              const SizedBox(height: 12),
              Text('Your Event. Your Price.', style: TextStyle(color: Colors.white, fontSize: h1, height: 1.08, fontWeight: FontWeight.w900, letterSpacing: -1)),
              SizedBox(
                height: h1 * 1.3,
                child: AnimatedSwitcher(
                  // Old word out first, then the new one in, so they never overlap.
                  duration: 700.ms,
                  switchInCurve: const Interval(0.5, 1, curve: Curves.easeOut),
                  switchOutCurve: const Interval(0.5, 1, curve: Curves.easeIn),
                  transitionBuilder: (child, a) => FadeTransition(
                    opacity: a,
                    child: SlideTransition(position: Tween(begin: const Offset(0, 0.35), end: Offset.zero).animate(a), child: child),
                  ),
                  layoutBuilder: (cur, prev) => Stack(alignment: Alignment.centerLeft, children: [...prev, ?cur]),
                  child: FittedBox(
                    key: ValueKey(_i),
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(_words[_i], style: TextStyle(color: _emerald400, fontSize: h1, fontWeight: FontWeight.w800, letterSpacing: -0.8)),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              Text(line, style: const TextStyle(color: _slate300, fontSize: 14, height: 1.45)),
              const SizedBox(height: 18),
              Row(children: [
                Expanded(
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: _glow,
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(48),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      shape: const StadiumBorder(),
                      textStyle: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                    ),
                    onPressed: () => _open(main),
                    icon: Icon(main.icon, size: 17),
                    label: FittedBox(child: Text(main.label)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      minimumSize: const Size.fromHeight(48),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      shape: const StadiumBorder(),
                      side: BorderSide(color: Colors.white.withValues(alpha: 0.28)),
                      textStyle: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
                    ),
                    onPressed: () => _open(second),
                    icon: Icon(second.icon, size: 17),
                    label: FittedBox(child: Text(second.label)),
                  ),
                ),
              ]),
            ]),
          ),
        ]),
      ),
    ).animate().fadeIn(duration: 400.ms).slideY(begin: 0.06);

    final p = AppPalette.of(context);
    final tiles = Row(children: [
      for (final (i, a) in quick.indexed) ...[
        if (i > 0) const SizedBox(width: 10),
        Expanded(
          child: Material(
            color: Theme.of(context).colorScheme.surface,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: p.border)),
            child: InkWell(
              borderRadius: BorderRadius.circular(18),
              onTap: () => _open(a),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 4),
                child: Column(children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: brand.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
                    child: Icon(a.icon, color: brand, size: 21),
                  ),
                  const SizedBox(height: 7),
                  FittedBox(child: Text(a.label, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700))),
                ]),
              ),
            ),
          ),
        ).animate().fadeIn(delay: (120 + i * 60).ms, duration: 350.ms).slideY(begin: 0.2),
      ],
    ]);

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      child: Column(children: [card, const SizedBox(height: 12), tiles]),
    );
  }
}
