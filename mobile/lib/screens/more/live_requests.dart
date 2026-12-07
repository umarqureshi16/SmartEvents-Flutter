import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/socket_service.dart';
import '../../core/theme.dart';
import '../../core/validators.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';

/// Live requests, like a ride request in inDrive: an organizer says what they
/// need, where and for how much; nearby vendors of that kind answer at once
/// with the same price or their own, and the organizer picks one, which
/// becomes a confirmed booking. Same rules and messages as the website.
class LiveRequestsScreen extends StatefulWidget {
  const LiveRequestsScreen({super.key});
  @override
  State<LiveRequestsScreen> createState() => _LiveRequestsScreenState();
}

const _categories = {'venue': 'Venue', 'catering': 'Catering', 'decoration': 'Decoration', 'photography': 'Photography', 'music': 'Music', 'makeup': 'Makeup'};

Map<String, dynamic> _m(Object? v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _l(Object? v) => v is List ? v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() : [];

String _timeLeft(Object? until) {
  final d = DateTime.tryParse('$until');
  if (d == null) return '';
  final h = d.difference(DateTime.now()).inMinutes / 60;
  return h >= 1 ? '${h.round()} h left' : 'closing soon';
}

class _LiveRequestsScreenState extends State<LiveRequestsScreen> {
  List<Map<String, dynamic>> _places = [];

  @override
  void initState() {
    super.initState();
    _loadPlaces();
  }

  Future<void> _loadPlaces() async {
    try {
      final r = await Api.instance.get('/live-requests/places');
      if (mounted) setState(() => _places = _l(r['data']));
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final vendor = context.watch<AppState>().user?.isVendor ?? false;
    return Scaffold(
      appBar: AppBar(title: Text(vendor ? 'Requests near you' : 'Live request')),
      body: vendor ? _VendorView(places: _places) : _OrganizerView(places: _places),
    );
  }
}

/// A city from the server's list; vendors and organizers see only its name and distance.
class _PlaceField extends StatelessWidget {
  const _PlaceField({required this.places, required this.value, required this.onChanged});
  final List<Map<String, dynamic>> places;
  final Map<String, dynamic>? value;
  final ValueChanged<Map<String, dynamic>?> onChanged;
  @override
  Widget build(BuildContext context) => DropdownButtonFormField<String>(
    initialValue: value?['name'] as String?,
    decoration: const InputDecoration(labelText: 'Where', prefixIcon: Icon(Icons.place_outlined)),
    items: [for (final p in places) DropdownMenuItem(value: '${p['name']}', child: Text('${p['name']}'))],
    validator: (v) => v == null ? 'Choose a city or use your location' : null,
    onChanged: (v) => onChanged(places.where((p) => p['name'] == v).firstOrNull),
  );
}

// ------------------------------------------------------------------ organizer

class _OrganizerView extends StatefulWidget {
  const _OrganizerView({required this.places});
  final List<Map<String, dynamic>> places;
  @override
  State<_OrganizerView> createState() => _OrganizerViewState();
}

class _OrganizerViewState extends State<_OrganizerView> {
  final _form = GlobalKey<FormState>();
  final _event = TextEditingController();
  final _guests = TextEditingController();
  final _budget = TextEditingController();
  final _notes = TextEditingController();
  String _category = 'catering';
  DateTime? _date;
  Map<String, dynamic>? _place;
  double _radius = 15;
  bool _busy = false;
  List<Map<String, dynamic>>? _list;
  StreamSubscription<LiveEvent>? _live;

  @override
  void initState() {
    super.initState();
    _load();
    _live = SocketService.instance.events.listen((e) {
      if (e.name == 'live-offer') _load();
    });
  }

  @override
  void dispose() {
    _live?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.instance.get('/live-requests/mine');
      if (mounted) setState(() => _list = _l(r['data']));
    } catch (e) {
      if (mounted) setState(() => _list ??= []);
    }
  }

  Future<void> _send() async {
    if (!_form.currentState!.validate()) return;
    if (_date == null) return showMessage(context, 'Choose the event date', error: true);
    setState(() => _busy = true);
    try {
      final r = await Api.instance.post('/live-requests', {
        'category': _category,
        'eventType': _event.text.trim(),
        'date': _date!.toIso8601String(),
        if (_guests.text.trim().isNotEmpty) 'guests': int.parse(_guests.text.trim()),
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        'budget': Money.toBase(num.parse(_budget.text.trim())),
        'radiusKm': _radius.round(),
        'location': {'lat': _place!['lat'], 'lng': _place!['lng'], 'label': _place!['name']},
      });
      final n = _m(r['data'])['vendorsNotified'] as int? ?? 0;
      if (!mounted) return;
      showMessage(context, n > 0 ? 'Sent to $n vendor${n == 1 ? '' : 's'} nearby. Offers will appear here.' : 'Posted. No vendors are in range yet; try a wider distance.');
      _event.clear();
      _notes.clear();
      _budget.clear();
      _guests.clear();
      _load();
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept(Map<String, dynamic> r, Map<String, dynamic> o) async {
    final ok = await confirmDialog(
      context,
      title: 'Book this vendor?',
      message: '${o['vendor']} for ${money(o['price'] as num?)}. The booking is confirmed at once and the payment is held in escrow.',
      confirm: 'Book',
    );
    if (!ok || !mounted) return;
    final id = r['id'];
    final offerId = o['id'];
    try {
      final res = await Api.instance.post('/live-requests/$id/accept/$offerId');
      if (!mounted) return;
      showMessage(context, 'Booked. The vendor has been told.');
      final bookingId = _m(res['data'])['bookingId'];
      context.push('/negotiate/$bookingId');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
    _load();
  }

  Future<void> _cancel(Map<String, dynamic> r) async {
    final ok = await confirmDialog(context, title: 'Close this request?', message: 'Vendors will no longer see it or be able to offer.', confirm: 'Close request', danger: true);
    if (!ok) return;
    final id = r['id'];
    try {
      await Api.instance.post('/live-requests/$id/cancel');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text('Say what you need and the price you offer. Vendors nearby answer within minutes; pick the offer you like and it is booked.', style: TextStyle(color: p.muted)),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    DropdownButtonFormField<String>(
                      initialValue: _category,
                      decoration: const InputDecoration(labelText: 'What do you need?'),
                      items: [for (final e in _categories.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
                      onChanged: (v) => setState(() => _category = v ?? _category),
                    ),
                    const SizedBox(height: 10),
                    TextFormField(
                      controller: _event,
                      maxLength: 60,
                      decoration: const InputDecoration(labelText: 'Event', hintText: 'e.g. Walima, Birthday, Office dinner'),
                      validator: (v) => (v ?? '').trim().length < 2 ? 'Event type must be at least 2 characters' : null,
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            icon: const Icon(Icons.event_rounded),
                            label: Text(_date == null ? 'Date' : shortDate(_date)),
                            onPressed: () async {
                              final now = DateTime.now();
                              final d = await showDatePicker(
                                context: context,
                                firstDate: DateTime(now.year, now.month, now.day),
                                lastDate: now.add(const Duration(days: 730)),
                                initialDate: _date ?? now.add(const Duration(days: 7)),
                              );
                              if (d != null) setState(() => _date = d);
                            },
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: TextFormField(
                            controller: _guests,
                            keyboardType: TextInputType.number,
                            decoration: const InputDecoration(labelText: 'Guests'),
                            validator: (v) {
                              if ((v ?? '').trim().isEmpty) return null;
                              final n = int.tryParse(v!.trim());
                              return n == null || n < 1 ? 'Guests must be at least 1' : null;
                            },
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextFormField(
                      controller: _budget,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: InputDecoration(labelText: 'Your price (${Money.currency})', helperText: 'Vendors can accept it or offer their own price.'),
                      validator: (v) => (num.tryParse((v ?? '').trim()) ?? 0) > 0 ? null : 'Your price must be more than 0',
                    ),
                    const SizedBox(height: 10),
                    _PlaceField(places: widget.places, value: _place, onChanged: (v) => setState(() => _place = v)),
                    const SizedBox(height: 10),
                    Text('How far may vendors come from? ${_radius.round()} km', style: const TextStyle(fontWeight: FontWeight.w600)),
                    Slider(value: _radius, min: 1, max: 100, divisions: 99, label: '${_radius.round()} km', onChanged: (v) => setState(() => _radius = v)),
                    TextFormField(
                      controller: _notes,
                      maxLength: 500,
                      maxLines: 3,
                      minLines: 1,
                      decoration: const InputDecoration(labelText: 'Notes (optional)', hintText: 'Menu, style, timings...'),
                    ),
                    const SizedBox(height: 6),
                    FilledButton.icon(onPressed: _busy ? null : _send, icon: const Icon(Icons.radar_rounded), label: Text(_busy ? 'Sending...' : 'Send to nearby vendors')),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          const SectionTitle('Your requests'),
          if (_list == null)
            const LoadingList(count: 2, height: 120)
          else if (_list!.isEmpty)
            const EmptyState(icon: Icons.radar_rounded, title: 'No requests yet', message: 'Post one and vendors nearby answer with their offers in minutes.')
          else
            for (final r in _list!) _requestCard(r, p),
        ],
      ),
    );
  }

  Widget _requestCard(Map<String, dynamic> r, AppPalette p) {
    final offers = _l(r['offers']);
    final open = r['status'] == 'open';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text('${r['eventType']} · ${_categories[r['category']] ?? r['category']}', style: const TextStyle(fontWeight: FontWeight.w800)),
                ),
                StatusChip('${r['status']}'),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              '${r['placeLabel']}, ${r['radiusKm']} km · ${shortDate(DateTime.tryParse('${r['date']}'))} · Your price ${money(r['budget'] as num?)}${open ? ' · ${_timeLeft(r['expiresAt'])}' : ''}',
              style: TextStyle(color: p.muted, fontSize: 12),
            ),
            const SizedBox(height: 8),
            if (offers.isEmpty && open)
              Row(
                children: [
                  Icon(Icons.radar_rounded, size: 16, color: Theme.of(context).colorScheme.primary),
                  const SizedBox(width: 6),
                  Text('Waiting for offers from vendors nearby...', style: TextStyle(color: p.muted)),
                ],
              ),
            for (final o in offers)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${o['vendor']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(
                  [
                    '${o['distanceKm']} km away',
                    if ((o['reviews'] as num? ?? 0) > 0) '★ ${(o['rating'] as num).toStringAsFixed(1)} (${o['reviews']})',
                    if ((o['message'] ?? '').toString().isNotEmpty) '"${o['message']}"',
                  ].join(' · '),
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      money(o['price'] as num?),
                      style: TextStyle(fontWeight: FontWeight.w900, color: (o['price'] as num) <= (r['budget'] as num) ? p.success : null),
                    ),
                    const SizedBox(width: 8),
                    if (open && o['status'] == 'pending') FilledButton(onPressed: () => _accept(r, o), child: const Text('Accept')) else if (o['status'] != 'pending') StatusChip('${o['status']}'),
                  ],
                ),
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                if (open) TextButton.icon(onPressed: () => _cancel(r), icon: const Icon(Icons.close_rounded), label: const Text('Close')),
                if (r['booking'] != null) TextButton(onPressed: () => context.push('/negotiate/${r['booking']}'), child: const Text('View booking')),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ vendor

class _VendorView extends StatefulWidget {
  const _VendorView({required this.places});
  final List<Map<String, dynamic>> places;
  @override
  State<_VendorView> createState() => _VendorViewState();
}

class _VendorViewState extends State<_VendorView> {
  Map<String, dynamic>? _data;
  bool _editBase = false;
  StreamSubscription<LiveEvent>? _live;

  @override
  void initState() {
    super.initState();
    _load();
    _live = SocketService.instance.events.listen((e) {
      if (e.name == 'live-request' || e.name == 'live-offer-accepted') _load();
    });
  }

  @override
  void dispose() {
    _live?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final r = await Api.instance.get('/live-requests/nearby');
      if (mounted) setState(() => _data = _m(r['data']));
    } catch (e) {
      if (mounted) {
        showMessage(context, Api.messageOf(e), error: true);
        setState(() => _data ??= {'needsLocation': true, 'requests': []});
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    if (d == null) return const LoadingList(count: 3, height: 140);
    final needs = d['needsLocation'] == true;
    final loc = _m(d['location']);
    final list = _l(d['requests']);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (needs || _editBase)
            _VendorBase(
              places: widget.places,
              current: loc,
              onSaved: () {
                setState(() => _editBase = false);
                _load();
              },
            )
          else
            Card(
              child: ListTile(
                leading: Icon(Icons.place_rounded, color: Theme.of(context).colorScheme.primary),
                title: Text('${loc['label']}, up to ${loc['serviceRadiusKm']} km'),
                subtitle: const Text('You see requests around here'),
                trailing: TextButton(onPressed: () => setState(() => _editBase = true), child: const Text('Change')),
              ),
            ),
          const SizedBox(height: 12),
          const SectionTitle('Requests near you'),
          if (needs)
            const EmptyState(icon: Icons.place_outlined, title: 'Set where you work from', message: 'Then requests from organizers nearby appear here as they are posted.')
          else if (list.isEmpty)
            const EmptyState(icon: Icons.radar_rounded, title: 'Nothing nearby right now', message: 'New requests appear here at once, and you get a notification.')
          else
            for (final r in list) _RequestOffer(key: ValueKey('${r['id']}'), r: r, onDone: _load),
        ],
      ),
    );
  }
}

class _VendorBase extends StatefulWidget {
  const _VendorBase({required this.places, required this.current, required this.onSaved});
  final List<Map<String, dynamic>> places;
  final Map<String, dynamic> current;
  final VoidCallback onSaved;
  @override
  State<_VendorBase> createState() => _VendorBaseState();
}

class _VendorBaseState extends State<_VendorBase> {
  final _form = GlobalKey<FormState>();
  Map<String, dynamic>? _place;
  late double _radius = ((widget.current['serviceRadiusKm'] as num?) ?? 25).toDouble();
  bool _busy = false;

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await Api.instance.put('/live-requests/location', {'lat': _place!['lat'], 'lng': _place!['lng'], 'label': _place!['name'], 'serviceRadiusKm': _radius.round()});
      if (!mounted) return;
      showMessage(context, 'Saved. You will now see requests around there.');
      widget.onSaved();
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: Form(
        key: _form,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Where you work from', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 4),
            Text('Organizers see only how far you are, never your address.', style: TextStyle(color: AppPalette.of(context).muted)),
            const SizedBox(height: 10),
            _PlaceField(places: widget.places, value: _place, onChanged: (v) => setState(() => _place = v)),
            const SizedBox(height: 10),
            Text('How far you travel: ${_radius.round()} km', style: const TextStyle(fontWeight: FontWeight.w600)),
            Slider(value: _radius, min: 1, max: 100, divisions: 99, label: '${_radius.round()} km', onChanged: (v) => setState(() => _radius = v)),
            FilledButton.icon(onPressed: _busy ? null : _save, icon: const Icon(Icons.place_rounded), label: const Text('Save')),
          ],
        ),
      ),
    ),
  );
}

class _RequestOffer extends StatefulWidget {
  const _RequestOffer({super.key, required this.r, required this.onDone});
  final Map<String, dynamic> r;
  final VoidCallback onDone;
  @override
  State<_RequestOffer> createState() => _RequestOfferState();
}

class _RequestOfferState extends State<_RequestOffer> {
  // Read from the latest data each build, so a sent or withdrawn offer shows at once.
  Map<String, dynamic> get _mine => _m(widget.r['myOffer']);
  late final _price = TextEditingController(text: '${Money.fromBase((_mine['price'] ?? widget.r['budget']) as num?)}');
  late final _message = TextEditingController(text: '${_mine['message'] ?? ''}');
  bool _busy = false;

  Future<void> _send(num local) async {
    final err = V.positive('$local', label: 'Your price');
    if (local <= 0 || err != null) return showMessage(context, 'Your price must be more than 0', error: true);
    setState(() => _busy = true);
    final id = widget.r['id'];
    try {
      await Api.instance.put('/live-requests/$id/offer', {'price': Money.toBase(local), if (_message.text.trim().isNotEmpty) 'message': _message.text.trim()});
      if (mounted) showMessage(context, 'Offer sent. The organizer sees it now.');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
      widget.onDone();
    }
  }

  Future<void> _withdraw() async {
    final id = widget.r['id'];
    try {
      await Api.instance.delete('/live-requests/$id/offer');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
    widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.r;
    final p = AppPalette.of(context);
    final n = r['offers'] as int? ?? 0;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${r['eventType']} · ${_categories[r['category']] ?? r['category']}', style: const TextStyle(fontWeight: FontWeight.w800)),
                      const SizedBox(height: 2),
                      Text(
                        '${r['placeLabel']} · ${r['distanceKm']} km away · ${shortDate(DateTime.tryParse('${r['date']}'))}${r['guests'] != null ? ' · ${r['guests']} guests' : ''} · ${_timeLeft(r['expiresAt'])}',
                        style: TextStyle(color: p.muted, fontSize: 12),
                      ),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      money(r['budget'] as num?),
                      style: TextStyle(fontWeight: FontWeight.w900, color: p.success),
                    ),
                    Text('${r['organizer']} · $n offer${n == 1 ? '' : 's'}', style: TextStyle(color: p.muted, fontSize: 11)),
                  ],
                ),
              ],
            ),
            if ((r['notes'] ?? '').toString().isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text('${r['notes']}', style: TextStyle(color: p.muted)),
              ),
            if (_mine['status'] == 'pending')
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Your offer: ${money(_mine['price'] as num?)}',
                  style: TextStyle(color: Theme.of(context).colorScheme.primary, fontWeight: FontWeight.w700),
                ),
              ),
            const Divider(height: 20),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                FilledButton.icon(
                  onPressed: _busy ? null : () => _send(Money.fromBase(r['budget'] as num?)),
                  icon: const Icon(Icons.check_rounded),
                  label: Text('Accept ${money(r['budget'] as num?)}'),
                ),
                if (_mine['status'] == 'pending') TextButton.icon(onPressed: _withdraw, icon: const Icon(Icons.undo_rounded), label: const Text('Withdraw my offer')),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                SizedBox(
                  width: 150,
                  child: TextField(
                    controller: _price,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(labelText: 'Your price (${Money.currency})', isDense: true),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: _message,
                    maxLength: 300,
                    decoration: const InputDecoration(labelText: 'Message (optional)', hintText: 'What is included', isDense: true, counterText: ''),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              onPressed: _busy ? null : () => _send(num.tryParse(_price.text.trim()) ?? 0),
              icon: const Icon(Icons.send_rounded),
              label: Text(_mine.isNotEmpty ? 'Update offer' : 'Offer'),
            ),
          ],
        ),
      ),
    );
  }
}
