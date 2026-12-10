import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/socket_service.dart';
import '../../core/theme.dart';
import '../../models/models.dart' show idOf;
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import 'lab_render.dart';

Map<String, dynamic> _m(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _l(dynamic v) => v is List ? v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList() : [];

Color? hexColor(String? h) {
  if (h == null) return null;
  final s = h.replaceAll('#', '');
  final full = s.length == 3 ? s.split('').map((c) => '$c$c').join() : s;
  final n = int.tryParse(full, radix: 16);
  return n == null || full.length != 6 ? null : Color(0xFF000000 | n);
}

String colorHex(Color c) => '#${(c.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}';

// ================================================================ booking design studio

/// Both sides of an agreed booking shape the decor together: the brief
/// (theme, style, colours, budget, guests, notes, reference links), three
/// concepts drafted within budget, choosing one, and a design chat.
class BookingDesignScreen extends StatefulWidget {
  const BookingDesignScreen({super.key, required this.bookingId});
  final String bookingId;
  @override
  State<BookingDesignScreen> createState() => _BookingDesignScreenState();
}

class _BookingDesignScreenState extends State<BookingDesignScreen> {
  static final _hex = RegExp(r'^#[0-9a-fA-F]{6}$');
  Map<String, dynamic>? _d;
  String? _error;
  final _theme = TextEditingController();
  final _style = TextEditingController();
  final _colors = TextEditingController();
  final _budget = TextEditingController();
  final _guests = TextEditingController();
  final _notes = TextEditingController();
  final _refUrl = TextEditingController();
  final _refCaption = TextEditingController();
  final _msg = TextEditingController();
  List<Map<String, dynamic>> _refs = [];
  String? _busy;
  StreamSubscription<LiveEvent>? _live;

  @override
  void initState() {
    super.initState();
    _load();
    // The other side's changes arrive live (the brief being edited here is kept).
    SocketService.instance.joinBooking(widget.bookingId);
    final me = context.read<AppState>().user?.id;
    _live = SocketService.instance.events.listen((e) {
      if (e.name == 'design-updated' && '${e.data['bookingId']}' == widget.bookingId && '${e.data['actorId']}' != me) {
        _load(keepBrief: true);
      }
    });
  }

  @override
  void dispose() {
    _live?.cancel();
    super.dispose();
  }

  void _apply(Map<String, dynamic> d, {bool keepBrief = false}) {
    setState(() {
      _d = d;
      _error = null;
    });
    if (keepBrief) return;
    final b = _m(d['brief']);
    _theme.text = '${b['theme'] ?? ''}';
    _style.text = '${b['style'] ?? ''}';
    _colors.text = ((b['colors'] as List?) ?? []).join(', ');
    final budget = (b['budget'] ?? d['agreedPrice']) as num?;
    _budget.text = budget == null ? '' : '${Money.fromBase(budget)}';
    _guests.text = b['guestCount'] == null ? '' : '${b['guestCount']}';
    _notes.text = '${b['notes'] ?? ''}';
    _refs = _l(b['references']).map((r) => {'url': r['url'], 'caption': r['caption'] ?? ''}).toList();
  }

  Future<void> _load({bool keepBrief = false}) async {
    try {
      final r = await Api.instance.get('/bookings/${widget.bookingId}/design');
      if (mounted) _apply(_m(r['data']), keepBrief: keepBrief);
    } catch (e) {
      if (mounted) setState(() => _error = Api.messageOf(e));
    }
  }

  String? _briefError() {
    final colors = _colors.text.split(RegExp(r'[\s,]+')).where((s) => s.isNotEmpty).toList();
    if (colors.length > 8 || !colors.every(_hex.hasMatch)) return 'Colours must be up to 8 hex values such as #c9a227.';
    if (_budget.text.trim().isNotEmpty && (num.tryParse(_budget.text.trim()) ?? -1) < 0) return 'Budget must be a positive number.';
    if (_guests.text.trim().isNotEmpty && (int.tryParse(_guests.text.trim()) ?? -1) < 0) return 'Guests must be a positive number.';
    if (_refs.length > 12) return 'Up to 12 reference images.';
    return null;
  }

  Future<bool> _saveBrief() async {
    final err = _briefError();
    if (err != null) {
      showMessage(context, err, error: true);
      return false;
    }
    setState(() => _busy = 'brief');
    try {
      final r = await Api.instance.put('/bookings/${widget.bookingId}/design/brief', {
        'theme': _theme.text.trim(),
        'style': _style.text.trim(),
        'colors': _colors.text.split(RegExp(r'[\s,]+')).where((s) => s.isNotEmpty).toList(),
        'notes': _notes.text.trim(),
        if (_budget.text.trim().isNotEmpty) 'budget': Money.toBase(num.parse(_budget.text.trim())),
        if (_guests.text.trim().isNotEmpty) 'guestCount': int.parse(_guests.text.trim()),
        'references': _refs,
      });
      if (!mounted) return false;
      _apply(_m(r['data']));
      showMessage(context, 'Design brief saved and shared.');
      return true;
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
      return false;
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _draft() async {
    if (!await _saveBrief()) return;
    setState(() => _busy = 'draft');
    try {
      final r = await Api.instance.post('/bookings/${widget.bookingId}/design/concepts');
      if (mounted) {
        _apply(_m(r['data']), keepBrief: true);
        showMessage(context, 'Three concepts drafted within your budget.');
      }
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _choose(String conceptId) async {
    setState(() => _busy = conceptId);
    try {
      final r = await Api.instance.put('/bookings/${widget.bookingId}/design/concepts/$conceptId/select');
      if (mounted) {
        _apply(_m(r['data']), keepBrief: true);
        showMessage(context, 'Concept chosen. Both of you will follow this design.');
      }
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _send() async {
    final t = _msg.text.trim();
    if (t.isEmpty) return;
    try {
      final r = await Api.instance.post('/bookings/${widget.bookingId}/design/messages', {'text': t});
      _msg.clear();
      if (mounted) _apply(_m(r['data']), keepBrief: true);
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
  }

  void _addRef() {
    final u = _refUrl.text.trim();
    if (!RegExp(r'^https?://\S+$', caseSensitive: false).hasMatch(u)) {
      showMessage(context, 'Each reference must be a web link starting with http.', error: true);
      return;
    }
    if (_refs.length >= 12) return showMessage(context, 'Up to 12 reference images.', error: true);
    setState(() => _refs.add({'url': u, 'caption': _refCaption.text.trim()}));
    _refUrl.clear();
    _refCaption.clear();
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) return Scaffold(appBar: AppBar(), body: ErrorState(message: _error!, onRetry: _load));
    final d = _d;
    if (d == null) return Scaffold(appBar: AppBar(), body: const LoadingList(count: 3, height: 120));
    final p = AppPalette.of(context);
    final event = _m(d['event']);
    final concepts = _l(d['concepts']);
    final me = context.watch<AppState>().user?.id;
    return Scaffold(
      appBar: AppBar(title: const Text('Design studio'), actions: [
        IconButton(
          tooltip: 'Open in Design Lab',
          onPressed: () => context.push('/design-lab/booking/${widget.bookingId}?eventType=${Uri.encodeComponent('${event['category'] ?? ''}')}&theme=${Uri.encodeComponent(_theme.text)}'),
          icon: const Icon(Icons.brush_rounded),
        ),
      ]),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 24), children: [
        if (event.isNotEmpty) Text('${event['title']} · ${shortDate(parseDate(event['date']))}', style: TextStyle(color: p.muted)),
        Text('Agreed price ${money(d['agreedPrice'] as num?)}', style: const TextStyle(fontWeight: FontWeight.w800)),
        const SectionTitle('The brief'),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(children: [
              TextField(controller: _theme, maxLength: 120, decoration: const InputDecoration(labelText: 'Theme', hintText: 'Royal Mughal', counterText: '')),
              const SizedBox(height: 10),
              TextField(controller: _style, maxLength: 120, decoration: const InputDecoration(labelText: 'Style', hintText: 'Elegant, floral', counterText: '')),
              const SizedBox(height: 10),
              TextField(
                controller: _colors,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(labelText: 'Colours', hintText: '#c9a227, #2f3e46'),
              ),
              const SizedBox(height: 6),
              Row(children: [
                for (final c in _colors.text.split(RegExp(r'[\s,]+')).map(hexColor).whereType<Color>())
                  Container(width: 26, height: 26, margin: const EdgeInsets.only(right: 6), decoration: BoxDecoration(color: c, shape: BoxShape.circle, border: Border.all(color: p.border))),
              ]),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: TextField(controller: _budget, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], decoration: InputDecoration(labelText: 'Decor budget', prefixText: '${Money.symbol} ')),
                ),
                const SizedBox(width: 10),
                Expanded(child: TextField(controller: _guests, keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly], decoration: const InputDecoration(labelText: 'Guests'))),
              ]),
              const SizedBox(height: 10),
              TextField(controller: _notes, maxLines: 3, maxLength: 2000, decoration: const InputDecoration(labelText: 'Notes', alignLabelWithHint: true)),
              Align(alignment: Alignment.centerLeft, child: Text('Reference pictures (${_refs.length}/12)', style: const TextStyle(fontWeight: FontWeight.w700))),
              for (final (i, r) in _refs.indexed)
                ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: ClipRRect(borderRadius: BorderRadius.circular(8), child: SizedBox(width: 44, height: 44, child: NetImage('${r['url']}'))),
                  title: Text('${r['caption'] ?? ''}'.isEmpty ? '${r['url']}' : '${r['caption']}', maxLines: 1, overflow: TextOverflow.ellipsis),
                  trailing: IconButton(onPressed: () => setState(() => _refs.removeAt(i)), icon: const Icon(Icons.close_rounded, size: 18)),
                ),
              Row(children: [
                Expanded(flex: 3, child: TextField(controller: _refUrl, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Picture link', hintText: 'https://…'))),
                const SizedBox(width: 6),
                Expanded(flex: 2, child: TextField(controller: _refCaption, maxLength: 160, decoration: const InputDecoration(labelText: 'Caption', counterText: ''))),
                IconButton(onPressed: _addRef, icon: const Icon(Icons.add_circle_rounded)),
              ]),
              const SizedBox(height: 12),
              Row(children: [
                Expanded(child: OutlinedButton(onPressed: _busy != null ? null : _saveBrief, child: Text(_busy == 'brief' ? 'Saving…' : 'Save brief'))),
                const SizedBox(width: 8),
                Expanded(
                  child: FilledButton.icon(
                    onPressed: _busy != null ? null : _draft,
                    icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                    label: Text(_busy == 'draft' ? 'Drafting…' : 'Draft 3 concepts'),
                  ),
                ),
              ]),
            ]),
          ),
        ),
        if (concepts.isNotEmpty) ...[
          const SectionTitle('Concepts'),
          for (final c in concepts)
            Card(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(20),
                side: BorderSide(color: c['selected'] == true ? p.success : p.border, width: c['selected'] == true ? 2 : 1),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                AspectRatio(aspectRatio: 16 / 9, child: NetImage(Api.absolute('/api/v1/designs/concepts/${widget.bookingId}/${idOf(c)}/image'), icon: Icons.palette_rounded)),
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text('${c['title']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
                      Text(money(c['totalCost'] as num?), style: const TextStyle(fontWeight: FontWeight.w900)),
                    ]),
                    if ((c['summary'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${c['summary']}', style: TextStyle(color: p.muted))),
                    const SizedBox(height: 8),
                    Row(children: [
                      for (final h in (c['palette'] as List? ?? []).map((e) => hexColor('$e')).whereType<Color>())
                        Container(width: 22, height: 22, margin: const EdgeInsets.only(right: 5), decoration: BoxDecoration(color: h, shape: BoxShape.circle, border: Border.all(color: p.border))),
                    ]),
                    for (final e in _l(c['elements']).take(6))
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Row(children: [
                          Expanded(child: Text('${e['item'] ?? ''}')),
                          Text(money(e['cost'] as num?), style: TextStyle(color: p.muted)),
                        ]),
                      ),
                    const SizedBox(height: 10),
                    c['selected'] == true
                        ? Row(children: [Icon(Icons.check_circle_rounded, color: p.success), const SizedBox(width: 6), const Text('Chosen design', style: TextStyle(fontWeight: FontWeight.w800))])
                        : FilledButton(onPressed: _busy != null ? null : () => _choose(idOf(c)!), child: Text(_busy == idOf(c) ? 'Choosing…' : 'Choose this concept')),
                  ]),
                ),
              ]),
            ),
        ],
        const SectionTitle('Design chat'),
        for (final msg in _l(d['messages']))
          Align(
            alignment: msg['authorId'] == me ? Alignment.centerRight : Alignment.centerLeft,
            child: Container(
              constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.75),
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: msg['authorId'] == me ? Theme.of(context).colorScheme.primary.withValues(alpha: 0.12) : p.surface2,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${msg['author']} · ${timeAgo(parseDate(msg['createdAt']))}', style: TextStyle(fontSize: 11, color: p.muted)),
                const SizedBox(height: 2),
                Text('${msg['text']}'),
              ]),
            ),
          ),
        Row(children: [
          Expanded(child: TextField(controller: _msg, maxLength: 1000, decoration: const InputDecoration(hintText: 'Message about the design', counterText: ''), onSubmitted: (_) => _send())),
          IconButton(onPressed: _send, icon: const Icon(Icons.send_rounded)),
        ]),
      ]),
    );
  }
}

// ================================================================ Design Lab

/// The Design Lab on a phone: culture-aware inspiration pictures, pinning,
/// and a canvas of pictures, text and shapes, saved to the same board as the
/// website's editor and exported as the board's picture.
class DesignLabScreen extends StatefulWidget {
  const DesignLabScreen({super.key, required this.kind, required this.id, this.eventType, this.theme});
  final String kind; // user | design | booking
  final String id;
  final String? eventType;
  final String? theme;
  @override
  State<DesignLabScreen> createState() => _DesignLabScreenState();
}

const _artboards = {'stage': (1920, 1080, 'Stage (16:9)'), 'square': (1080, 1080, 'Square'), 'story': (1080, 1920, 'Story (9:16)'), 'a4': (1240, 1754, 'A4 page')};

class _DesignLabScreenState extends State<DesignLabScreen> with SingleTickerProviderStateMixin {
  late final _tabs = TabController(length: 4, vsync: this);
  final _canvasKey = GlobalKey();
  String _title = 'Design lab';
  List<Map<String, dynamic>> _pins = [];
  Map<String, dynamic> _doc = {'artboard': 'stage', 'width': 1920, 'height': 1080, 'background': '#f5efe6', 'layers': <Map<String, dynamic>>[]};
  bool _loaded = false;
  // Set when the board cannot be opened (not yours, missing, offline): an
  // empty board there could never be saved, so say why instead.
  String? _loadError;
  bool _dirty = false;
  bool _saving = false;
  String? _selected;
  final List<String> _undo = [];

  // inspiration
  late final _eventType = TextEditingController(text: widget.eventType ?? '');
  late final _themeQ = TextEditingController(text: widget.theme ?? '');
  final _q = TextEditingController();
  List<Map<String, dynamic>>? _results;
  List<String> _queries = [];
  int _page = 1;
  bool _searching = false;

  // AI kit: the AI suggests pieces, a palette and tips; pictures per piece load on their own.
  final _kitForm = GlobalKey<FormState>();
  final _idea = TextEditingController();
  Map<String, dynamic>? _kit;
  final Map<String, List<Map<String, dynamic>>> _kitPics = {};
  final Set<String> _kitFailed = {}; // picture search did not answer: offer to try again
  bool _kitLoading = false;

  String get _base => '/designs/boards/${widget.kind}/${widget.id}';
  List<Map<String, dynamic>> get _layers => (_doc['layers'] as List).cast<Map<String, dynamic>>();
  double get _w => ((_doc['width'] as num?) ?? 1920).toDouble();
  double get _h => ((_doc['height'] as num?) ?? 1080).toDouble();

  @override
  void initState() {
    super.initState();
    _load();
    _search();
  }

  Future<void> _load() async {
    if (_loadError != null) setState(() => _loadError = null);
    try {
      final r = await Api.instance.get(_base);
      final b = _m(r['data']);
      final c = _m(b['canvas']);
      setState(() {
        _title = '${b['title'] ?? 'Design lab'}';
        _pins = _l(b['pins']);
        if (c['layers'] is List) _doc = {..._doc, ...c, 'layers': _l(c['layers'])};
        _loaded = true;
      });
    } catch (e) {
      if (mounted) setState(() => _loadError = Api.messageOf(e));
    }
  }

  Future<void> _search({bool more = false}) async {
    setState(() => _searching = true);
    final page = more ? _page + 1 : 1;
    try {
      final r = await Api.instance.get('/designs/inspiration', query: {
        if (_eventType.text.trim().isNotEmpty) 'eventType': _eventType.text.trim(),
        if (_themeQ.text.trim().isNotEmpty) 'theme': _themeQ.text.trim(),
        if (_q.text.trim().isNotEmpty) 'q': _q.text.trim(),
        'page': page,
      });
      final d = _m(r['data']);
      final res = _l(d['results']);
      setState(() {
        _queries = (d['queries'] as List? ?? []).map((e) => '$e').toList();
        _page = page;
        _results = more ? [...?_results, ...res.where((x) => !(_results ?? []).any((y) => y['id'] == x['id']))] : res;
      });
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  Future<void> _makeKit() async {
    if (!_kitForm.currentState!.validate()) return;
    setState(() => _kitLoading = true);
    try {
      final r = await Api.instance.post('/designs/kit', {
        'eventType': _eventType.text.trim(),
        if (_themeQ.text.trim().isNotEmpty) 'theme': _themeQ.text.trim(),
        if (_idea.text.trim().isNotEmpty) 'idea': _idea.text.trim(),
      });
      final kit = _m(r['data']);
      setState(() {
        _kit = kit;
        _kitPics.clear();
        _kitFailed.clear();
      });
      for (final piece in _l(kit['pieces'])) {
        _loadKitPictures('${piece['query']}');
      }
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _kitLoading = false);
    }
  }

  /// Each piece's pictures load on their own, so the suggestions show at once.
  Future<void> _loadKitPictures(String q) async {
    if (_kitPics.containsKey(q) || _kitFailed.contains(q)) {
      setState(() {
        _kitPics.remove(q);
        _kitFailed.remove(q);
      });
    }
    List<Map<String, dynamic>> pics = [];
    var failed = false;
    try {
      final data = _m((await Api.instance.get('/designs/kit/pictures', query: {'q': q}))['data']);
      pics = _l(data['pictures']);
      failed = data['unavailable'] == true;
    } catch (_) {
      failed = true;
    }
    if (!mounted) return;
    setState(() {
      if (failed) {
        _kitFailed.add(q);
      } else {
        _kitPics[q] = pics;
      }
    });
  }

  bool _pinned(Map<String, dynamic> r) => _pins.any((p) => p['id'] == r['id']);

  Future<void> _togglePin(Map<String, dynamic> r) async {
    final next = _pinned(r) ? _pins.where((p) => p['id'] != r['id']).toList() : [r, ..._pins];
    if (next.length > 80) return showMessage(context, 'Up to 80 pinned pictures.', error: true);
    setState(() => _pins = next);
    try {
      await Api.instance.put(_base, {'pins': next});
    } catch (_) {
      if (mounted) showMessage(context, 'Could not save the pinned pictures.', error: true);
    }
  }

  // ---- canvas editing
  void _commit(void Function() change) {
    _undo.add(jsonEncode(_doc));
    if (_undo.length > 50) _undo.removeAt(0);
    setState(() {
      change();
      _dirty = true;
    });
  }

  void _undoLast() {
    if (_undo.isEmpty) return;
    setState(() {
      _doc = Map<String, dynamic>.from(jsonDecode(_undo.removeLast()) as Map);
      _doc['layers'] = _l(_doc['layers']);
      _dirty = true;
    });
  }

  String _uid() => (DateTime.now().microsecondsSinceEpoch % 0xFFFFFFFF).toRadixString(36) + math.Random().nextInt(999).toString();

  void _add(Map<String, dynamic> layer) {
    final w = ((layer['width'] as num?) ?? 300).toDouble();
    final h = ((layer['height'] as num?) ?? 200).toDouble();
    final l = {'id': _uid(), 'x': _w / 2 - w / 2, 'y': _h / 2 - h / 2, 'rotation': 0, 'opacity': 1, 'visible': true, 'locked': false, ...layer};
    if (_layers.length >= 400) return showMessage(context, 'A canvas holds up to 400 layers.', error: true);
    _commit(() => _layers.add(l));
    setState(() => _selected = '${l['id']}');
    _tabs.animateTo(3);
  }

  void _addPicture(Map<String, dynamic> r) {
    final w = math.min(700.0, _w * 0.45);
    final ratio = (r['width'] is num && r['height'] is num && (r['width'] as num) > 0) ? (r['height'] as num) / (r['width'] as num) : 0.75;
    _add({'type': 'image', 'name': '${r['title'] ?? 'Picture'}'.substring(0, math.min(40, '${r['title'] ?? 'Picture'}'.length)), 'src': r['full'], 'width': w, 'height': (w * ratio).round(), 'credit': '${r['creator'] ?? ''} (${r['license'] ?? ''})'});
  }

  Future<void> _addText() async {
    final c = TextEditingController();
    final t = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Add text'),
        content: TextField(controller: c, autofocus: true, maxLength: 500, minLines: 1, maxLines: 5, decoration: const InputDecoration(hintText: 'Ayesha & Bilal')),
        actions: [TextButton(onPressed: () => Navigator.pop(d), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(d, c.text.trim()), child: const Text('Add'))],
      ),
    );
    if (t == null || t.isEmpty) return;
    _add({'type': 'text', 'name': t.substring(0, math.min(24, t.length)), 'text': t, 'fontSize': 96, 'fontFamily': 'Montserrat', 'fill': '#1f2a44', 'align': 'center', 'width': 900, 'height': 125});
  }

  Map<String, dynamic>? get _sel => _layers.where((l) => '${l['id']}' == _selected).firstOrNull;

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      await Api.instance.put(_base, {'canvas': _doc});
      setState(() => _dirty = false);
      if (mounted) showMessage(context, 'Design saved.');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Exports the canvas as a PNG and saves it as the board's picture (for a
  /// vendor design it also becomes the design's picture), like the website.
  Future<void> _export() async {
    setState(() {
      _selected = null;
      _saving = true;
    });
    await Future<void>.delayed(const Duration(milliseconds: 80));
    try {
      final boundary = _canvasKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final img = await boundary.toImage(pixelRatio: (1600 / boundary.size.width).clamp(1, 4));
      final bytes = await img.toByteData(format: ui.ImageByteFormat.png);
      final data = 'data:image/png;base64,${base64Encode(bytes!.buffer.asUint8List())}';
      if (_dirty) await Api.instance.put(_base, {'canvas': _doc});
      final r = await Api.instance.put('$_base/preview', {'dataUrl': data});
      if (mounted) {
        setState(() => _dirty = false);
        showMessage(context, _m(r['data'])['designPicture'] == true ? 'Saved. This is now the design\'s picture.' : 'Saved with a picture of the design.');
      }
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<bool> _confirmLeave() async {
    if (!_dirty) return true;
    return confirmDialog(context, title: 'Leave without saving?', message: 'Your latest changes to the canvas are not saved.', confirm: 'Leave', danger: true);
  }

  @override
  Widget build(BuildContext context) {
    if (_loadError != null) {
      return Scaffold(appBar: AppBar(title: const Text('Design lab')), body: ErrorState(message: _loadError!, onRetry: _load));
    }
    return PopScope(
      canPop: !_dirty,
      onPopInvokedWithResult: (popped, _) async {
        if (!popped && await _confirmLeave() && context.mounted) Navigator.of(context).pop();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(_title, overflow: TextOverflow.ellipsis),
          actions: [
            IconButton(tooltip: 'Undo', onPressed: _undo.isEmpty ? null : _undoLast, icon: const Icon(Icons.undo_rounded)),
            IconButton(tooltip: 'Save', onPressed: _saving ? null : _save, icon: Icon(_dirty ? Icons.save_rounded : Icons.cloud_done_rounded)),
            IconButton(tooltip: 'Save with picture', onPressed: _saving ? null : _export, icon: const Icon(Icons.image_rounded)),
          ],
          bottom: TabBar(controller: _tabs, isScrollable: true, tabAlignment: TabAlignment.start, tabs: [const Tab(text: 'AI kit'), const Tab(text: 'Ideas'), Tab(text: 'Pinned (${_pins.length})'), const Tab(text: 'Canvas')]),
        ),
        body: !_loaded
            ? const LoadingList(count: 3, height: 120)
            : TabBarView(controller: _tabs, physics: const NeverScrollableScrollPhysics(), children: [_kitView(), _ideas(), _pinnedView(), _canvasView()]),
      ),
    );
  }

  Widget _pictureGrid(List<Map<String, dynamic>> items) => GridView.builder(
        padding: const EdgeInsets.all(12),
        gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: 220, mainAxisSpacing: 10, crossAxisSpacing: 10, childAspectRatio: 0.9),
        itemCount: items.length,
        itemBuilder: (_, i) => _pictureTile(items[i]),
      );

  Widget _pictureTile(Map<String, dynamic> r) {
          final pinned = _pinned(r);
          return ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: Stack(fit: StackFit.expand, children: [
              NetImage(Api.absolute('${r['thumb']}'), icon: Icons.image_outlined),
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.fromLTRB(8, 14, 8, 6),
                  decoration: const BoxDecoration(gradient: LinearGradient(colors: [Colors.transparent, Colors.black87], begin: Alignment.topCenter, end: Alignment.bottomCenter)),
                  child: Text('${r['creator'] ?? ''} · ${r['license'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 10)),
                ),
              ),
              Positioned(
                top: 4,
                right: 4,
                child: Column(children: [
                  IconButton.filledTonal(
                    tooltip: pinned ? 'Unpin' : 'Pin',
                    onPressed: () => _togglePin(r),
                    icon: Icon(pinned ? Icons.push_pin_rounded : Icons.push_pin_outlined, size: 18),
                  ),
                  IconButton.filledTonal(tooltip: 'Add to canvas', onPressed: () => _addPicture(r), icon: const Icon(Icons.add_photo_alternate_rounded, size: 18)),
                ]),
              ),
            ]),
          );
  }

  Widget _kitPieceRow(String q) {
    final p = AppPalette.of(context);
    final pics = _kitPics[q];
    if (_kitFailed.contains(q)) {
      return Align(
        alignment: Alignment.centerLeft,
        child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 4, children: [
          Text('The picture search is busy right now.', style: TextStyle(color: p.muted)),
          TextButton.icon(onPressed: () => _loadKitPictures(q), icon: const Icon(Icons.refresh_rounded, size: 18), label: const Text('Try again')),
        ]),
      );
    }
    if (pics == null) {
      return ListView(scrollDirection: Axis.horizontal, children: const [ShimmerBox(width: 160, height: 150, radius: 16), SizedBox(width: 10), ShimmerBox(width: 160, height: 150, radius: 16)]);
    }
    if (pics.isEmpty) {
      return Align(alignment: Alignment.centerLeft, child: Text('No pictures found for this piece. Try Ideas with other words.', style: TextStyle(color: p.muted, fontStyle: FontStyle.italic)));
    }
    return ListView.separated(
      scrollDirection: Axis.horizontal,
      itemCount: pics.length,
      separatorBuilder: (_, _) => const SizedBox(width: 10),
      itemBuilder: (_, i) => SizedBox(width: 160, child: _pictureTile(pics[i])),
    );
  }

  /// The AI kit: the AI suggests the pieces to build for the theme, its colours
  /// and tips, with pictures of each piece; the designer builds the design.
  Widget _kitView() {
    final p = AppPalette.of(context);
    final kit = _kit;
    return ListView(padding: const EdgeInsets.all(12), children: [
      Form(
        key: _kitForm,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: TextFormField(
                controller: _eventType,
                maxLength: 40,
                decoration: const InputDecoration(labelText: 'Event', hintText: 'Mehndi', isDense: true, counterText: ''),
                validator: (v) => (v ?? '').trim().length < 2 ? 'Choose the event' : null,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: TextFormField(
                controller: _themeQ,
                maxLength: 60,
                decoration: const InputDecoration(labelText: 'Theme', hintText: 'Mughal royal', isDense: true, counterText: ''),
                validator: (v) => (v ?? '').trim().length > 60 ? 'Theme can be at most 60 characters' : null,
              ),
            ),
          ]),
          const SizedBox(height: 8),
          TextFormField(
            controller: _idea,
            maxLength: 200,
            decoration: const InputDecoration(labelText: 'Your idea (optional)', hintText: 'outdoor, swings, lots of marigold', isDense: true, counterText: ''),
            validator: (v) => (v ?? '').trim().length > 200 ? 'Your idea can be at most 200 characters' : null,
          ),
          const SizedBox(height: 8),
          FilledButton.icon(
            onPressed: _kitLoading ? null : _makeKit,
            icon: _kitLoading ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.auto_awesome_rounded),
            label: Text(kit == null ? 'Suggest pieces and pictures' : 'Suggest again'),
          ),
          const SizedBox(height: 4),
          Text('The AI only suggests. Add the pictures to the canvas as reference pieces and build your own design.', style: TextStyle(fontSize: 11, color: p.muted)),
        ]),
      ),
      if (kit == null && !_kitLoading)
        const Padding(
          padding: EdgeInsets.only(top: 24),
          child: EmptyState(icon: Icons.auto_awesome_rounded, title: 'Your design kit', message: 'Choose the event and a theme. You get the pieces a decorator would build, its colours, and pictures of each piece.'),
        ),
      if (kit != null) ...[
        const SizedBox(height: 14),
        if ('${kit['summary'] ?? ''}'.isNotEmpty) Text('${kit['summary']}', style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Row(children: [
          for (final c in (kit['palette'] as List? ?? []).map((e) => '$e'))
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(right: 6),
                child: Tooltip(
                  message: 'Use $c as the canvas background',
                  child: InkWell(
                    onTap: () => _commit(() => _doc['background'] = c),
                    child: Container(height: 32, decoration: BoxDecoration(color: hexColor(c), borderRadius: BorderRadius.circular(8), border: Border.all(color: p.border))),
                  ),
                ),
              ),
            ),
        ]),
        const SizedBox(height: 4),
        Text('Tap a colour to use it as the canvas background.', style: TextStyle(fontSize: 11, color: p.muted)),
        for (final t in (kit['tips'] as List? ?? []).map((e) => '$e'))
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.lightbulb_outline_rounded, size: 14, color: p.warning),
              const SizedBox(width: 6),
              Expanded(child: Text(t, style: TextStyle(fontSize: 12, color: p.muted))),
            ]),
          ),
        for (final piece in _l(kit['pieces'])) ...[
          const SizedBox(height: 16),
          Text('${piece['name']}'.toUpperCase(), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 12, letterSpacing: 1)),
          Text('${piece['tip']}', style: TextStyle(fontSize: 12, color: p.muted)),
          const SizedBox(height: 8),
          SizedBox(height: 150, child: _kitPieceRow('${piece['query']}')),
        ],
        const SizedBox(height: 14),
        Text(
          kit['pictureSource'] == 'google'
              ? 'Pictures come from Google Images and belong to their owners: use them as reference while you design, and do not publish them as your own work.'
              : 'Pictures are openly licensed photos from Openverse and Wikimedia Commons; each links to its creator and licence. Credit them if you publish a design built from them.',
          style: TextStyle(fontSize: 11, color: p.muted),
        ),
      ],
    ]);
  }

  Widget _ideas() => Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
          child: Row(children: [
            Expanded(child: TextField(controller: _eventType, decoration: const InputDecoration(labelText: 'Event', isDense: true))),
            const SizedBox(width: 8),
            Expanded(child: TextField(controller: _themeQ, decoration: const InputDecoration(labelText: 'Theme', isDense: true))),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: TextField(
            controller: _q,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _search(),
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search_rounded),
              hintText: 'Search ideas, e.g. marigold stage',
              isDense: true,
              suffixIcon: IconButton(onPressed: _search, icon: const Icon(Icons.arrow_forward_rounded)),
            ),
          ),
        ),
        if (_queries.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
            child: Text('Looking for: ${_queries.join(' · ')}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppPalette.of(context).muted)),
          ),
        Expanded(
          child: _results == null
              ? const Center(child: CircularProgressIndicator())
              : _results!.isEmpty
                  ? const EmptyState(icon: Icons.image_search_rounded, title: 'No pictures found', message: 'Try other words.')
                  : NotificationListener<ScrollEndNotification>(
                      onNotification: (n) {
                        if (n.metrics.extentAfter < 300 && !_searching && _page < 10) _search(more: true);
                        return false;
                      },
                      child: _pictureGrid(_results!),
                    ),
        ),
      ]);

  Widget _pinnedView() => _pins.isEmpty
      ? const EmptyState(icon: Icons.push_pin_outlined, title: 'Nothing pinned yet', message: 'Pin pictures you like under Ideas to keep them with this board.')
      : _pictureGrid(_pins);

  // ---- drawing, shapes, pictures

  /// The new layer for a shape, as the website makes it.
  Map<String, dynamic> _shapeLayer(String shape) {
    const names = {'triangle': 'Triangle', 'diamond': 'Diamond', 'pentagon': 'Pentagon', 'hexagon': 'Hexagon', 'heart': 'Heart', 'bubble': 'Speech bubble', 'chevron': 'Chevron'};
    final base = <String, dynamic>{'fill': '#d4af37', 'stroke': '#7a1f2b', 'strokeWidth': 0};
    final m = switch (shape) {
      'rect' => {'type': 'rect', 'name': 'Rectangle', 'width': 420, 'height': 260, 'cornerRadius': 0},
      'rounded' => {'type': 'rect', 'name': 'Panel', 'width': 420, 'height': 260, 'cornerRadius': 40},
      'frame' => {'type': 'rect', 'name': 'Frame', 'width': 600, 'height': 420, 'fill': '', 'stroke': '#d4af37', 'strokeWidth': 14, 'cornerRadius': 8},
      'arch' => {'type': 'arch', 'name': 'Arch', 'width': 360, 'height': 520, 'fill': '#7a1f2b'},
      'ellipse' => {'type': 'ellipse', 'name': 'Circle', 'width': 300, 'height': 300, 'fill': '#f4a6c0'},
      'star' => {'type': 'star', 'name': 'Star', 'width': 260, 'height': 260, 'fill': '#f2c94c', 'starPoints': 5},
      'line' => {'type': 'line', 'name': 'Line', 'width': 500, 'height': 1, 'stroke': '#1f2a44', 'strokeWidth': 8, 'points': [0, 0, 500, 0], 'fill': null},
      'arrow' => {'type': 'arrow', 'name': 'Arrow', 'width': 500, 'height': 1, 'stroke': '#1f2a44', 'strokeWidth': 8, 'points': [0, 0, 500, 0], 'headEnd': true, 'fill': null},
      _ => {'type': 'poly', 'shape': shape, 'name': names[shape] ?? 'Shape', 'width': 300, 'height': 300, 'fill': shape == 'heart' ? '#c0392b' : '#2e5aac'},
    };
    return {...base, ...m};
  }

  void _addShape(String shape) => _add(_shapeLayer(shape));

  static const _shapeMenu = [
    ('rect', 'Rectangle', Icons.crop_square_rounded),
    ('rounded', 'Rounded panel', Icons.rounded_corner_rounded),
    ('ellipse', 'Circle', Icons.circle_outlined),
    ('triangle', 'Triangle', Icons.change_history_rounded),
    ('diamond', 'Diamond', Icons.diamond_outlined),
    ('pentagon', 'Pentagon', Icons.pentagon_outlined),
    ('hexagon', 'Hexagon', Icons.hexagon_outlined),
    ('star', 'Star', Icons.star_outline_rounded),
    ('heart', 'Heart', Icons.favorite_border_rounded),
    ('bubble', 'Speech bubble', Icons.chat_bubble_outline_rounded),
    ('chevron', 'Chevron', Icons.double_arrow_rounded),
    ('arch', 'Arch', Icons.door_front_door_outlined),
    ('frame', 'Frame (outline only)', Icons.crop_free_rounded),
    ('line', 'Line', Icons.horizontal_rule_rounded),
    ('arrow', 'Arrow', Icons.north_east_rounded),
  ];

  // Freehand drawing: on while the Draw tool is picked.
  bool _drawing = false;
  String _brush = 'pen';
  double _brushSize = 8;
  double _eraserSize = 40;
  String _brushColor = '#1f2a44';
  List<double>? _stroke;
  bool _uploading = false;

  void _strokeStart(Offset p, double k) => setState(() => _stroke = [p.dx / k, p.dy / k]);

  void _strokeMove(Offset p, double k) {
    final s = _stroke;
    if (s == null) return;
    final x = p.dx / k, y = p.dy / k;
    if ((Offset(x, y) - Offset(s[s.length - 2], s[s.length - 1])).distance < 2 / k) return;
    setState(() => _stroke = [...s, (x * 10).roundToDouble() / 10, (y * 10).roundToDouble() / 10]);
  }

  void _strokeEnd() {
    var pts = _stroke;
    setState(() => _stroke = null);
    if (pts == null) return;
    if (pts.length == 2) pts = [...pts, pts[0] + 0.5, pts[1]];
    final xs = [for (var i = 0; i < pts.length; i += 2) pts[i]];
    final ys = [for (var i = 1; i < pts.length; i += 2) pts[i]];
    final x0 = xs.reduce(math.min), y0 = ys.reduce(math.min);
    final eraser = _brush == 'eraser';
    final l = <String, dynamic>{
      'id': _uid(), 'type': 'draw', 'brush': _brush, 'name': eraser ? 'Eraser' : '${labBrushes[_brush]!.label} drawing',
      'stroke': _brushColor, 'strokeWidth': eraser ? _eraserSize : _brushSize,
      'points': [for (var i = 0; i < pts.length; i++) ((pts[i] - (i.isEven ? x0 : y0)) * 10).roundToDouble() / 10],
      'x': x0, 'y': y0, 'width': math.max(1, xs.reduce(math.max) - x0), 'height': math.max(1, ys.reduce(math.max) - y0),
      'rotation': 0, 'opacity': 1, 'visible': true, 'locked': false,
    };
    if (_layers.length >= 400) return showMessage(context, 'A canvas holds up to 400 layers.', error: true);
    _commit(() => _layers.add(l));
  }

  /// Your own picture from the phone, uploaded to this board, then placed.
  Future<void> _uploadPicture() async {
    final XFile? file;
    try {
      file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1800, maxHeight: 1800, imageQuality: 88);
    } catch (e) {
      if (mounted) showMessage(context, 'Could not open your pictures.', error: true);
      return;
    }
    if (file == null) return;
    setState(() => _uploading = true);
    try {
      final bytes = await file.readAsBytes();
      final name = file.name.toLowerCase();
      final mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : name.endsWith('.gif') ? 'image/gif' : 'image/jpeg';
      final codec = await ui.instantiateImageCodec(bytes);
      final frame = (await codec.getNextFrame()).image;
      final r = await Api.instance.post('$_base/uploads', {'dataUrl': 'data:$mime;base64,${base64Encode(bytes)}'});
      final w = math.min(frame.width.toDouble(), _w * 0.5);
      final title = file.name.replaceAll(RegExp(r'\.[^.]+$'), '');
      _add({'type': 'image', 'name': title.isEmpty ? 'My picture' : title.substring(0, math.min(40, title.length)), 'src': _m(r['data'])['src'], 'width': w, 'height': (frame.height / frame.width * w).roundToDouble()});
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Widget _canvasView() {
    final p = AppPalette.of(context);
    final sel = _sel;
    final bg = hexColor('${_doc['background']}') ?? Colors.white;
    return Column(children: [
      // Toolbar
      SizedBox(
        height: 52,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6), children: [
          FilterChip(
            avatar: const Icon(Icons.draw_rounded, size: 18),
            label: const Text('Draw'),
            selected: _drawing,
            onSelected: (v) => setState(() {
              _drawing = v;
              if (v) _selected = null;
            }),
          ),
          const SizedBox(width: 6),
          ActionChip(avatar: const Icon(Icons.title_rounded, size: 18), label: const Text('Text'), onPressed: _addText),
          const SizedBox(width: 6),
          PopupMenuButton<String>(
            tooltip: 'Add a shape',
            onSelected: _addShape,
            itemBuilder: (_) => [for (final (k, label, icon) in _shapeMenu) PopupMenuItem(value: k, child: Row(children: [Icon(icon, size: 20), const SizedBox(width: 10), Text(label)]))],
            child: const Chip(avatar: Icon(Icons.category_rounded, size: 18), label: Text('Shapes')),
          ),
          const SizedBox(width: 6),
          ActionChip(
            avatar: _uploading ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_photo_alternate_rounded, size: 18),
            label: const Text('My picture'),
            onPressed: _uploading ? null : _uploadPicture,
          ),
          const SizedBox(width: 6),
          ActionChip(avatar: const Icon(Icons.format_color_fill_rounded, size: 18), label: const Text('Background'), onPressed: () async {
            final c = await _chooseColor('Background', '${_doc['background']}');
            if (c != null && c.isNotEmpty) _commit(() => _doc['background'] = c);
          }),
          const SizedBox(width: 6),
          PopupMenuButton<String>(
            tooltip: 'Canvas size',
            onSelected: (k) => _commit(() {
              final a = _artboards[k]!;
              _doc['artboard'] = k;
              _doc['width'] = a.$1;
              _doc['height'] = a.$2;
            }),
            itemBuilder: (_) => [for (final e in _artboards.entries) PopupMenuItem(value: e.key, child: Text(e.value.$3))],
            child: Chip(avatar: const Icon(Icons.aspect_ratio_rounded, size: 18), label: Text(_artboards[_doc['artboard']]?.$3 ?? 'Size')),
          ),
        ]),
      ),
      if (_drawing) _brushBar(),
      // Artboard
      Expanded(
        child: Container(
          color: p.surface2,
          alignment: Alignment.center,
          padding: const EdgeInsets.all(12),
          child: LayoutBuilder(builder: (context, box) {
            final k = math.min(box.maxWidth / _w, box.maxHeight / _h);
            final stroke = _stroke;
            return GestureDetector(
              onTap: _drawing ? null : () => setState(() => _selected = null),
              onPanStart: _drawing ? (d) => _strokeStart(d.localPosition, k) : null,
              onPanUpdate: _drawing ? (d) => _strokeMove(d.localPosition, k) : null,
              onPanEnd: _drawing ? (_) => _strokeEnd() : null,
              child: RepaintBoundary(
                key: _canvasKey,
                child: Container(
                  width: _w * k,
                  height: _h * k,
                  decoration: BoxDecoration(color: bg, boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 12)]),
                  child: Stack(clipBehavior: Clip.hardEdge, children: [
                    for (final l in _layers.where((l) => l['visible'] != false)) _layerWidget(l, k, bg),
                    if (stroke != null)
                      Positioned.fill(
                        child: IgnorePointer(
                          child: CustomPaint(
                            painter: LabShapePainter({'type': 'draw', 'brush': _brush, 'stroke': _brushColor, 'strokeWidth': _brush == 'eraser' ? _eraserSize : _brushSize, 'points': stroke}, k, bg),
                          ),
                        ),
                      ),
                  ]),
                ),
              ),
            );
          }),
        ),
      ),
      // Selected layer controls
      if (sel != null && !_drawing)
        Container(
          color: Theme.of(context).colorScheme.surface,
          padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Row(children: [
              Expanded(child: Text('${sel['name'] ?? titleCase('${sel['type']}')}', style: const TextStyle(fontWeight: FontWeight.w800), overflow: TextOverflow.ellipsis)),
              IconButton(tooltip: 'Style', onPressed: _styleSheet, icon: const Icon(Icons.tune_rounded)),
              if (sel['type'] == 'text' && !labIsSticker(sel)) IconButton(tooltip: 'Edit text', onPressed: _editText, icon: const Icon(Icons.edit_rounded)),
              IconButton(tooltip: 'Duplicate', onPressed: () {
                final copy = Map<String, dynamic>.from(jsonDecode(jsonEncode(sel)) as Map)
                  ..['id'] = _uid()
                  ..['x'] = ((sel['x'] as num?) ?? 0) + 40
                  ..['y'] = ((sel['y'] as num?) ?? 0) + 40;
                _commit(() => _layers.add(copy));
                setState(() => _selected = '${copy['id']}');
              }, icon: const Icon(Icons.copy_rounded)),
              IconButton(tooltip: 'Bring forward', onPressed: () => _commit(() {
                final i = _layers.indexOf(sel);
                if (i < _layers.length - 1) _layers.insert(i + 1, _layers.removeAt(i));
              }), icon: const Icon(Icons.flip_to_front_rounded)),
              IconButton(tooltip: 'Delete', onPressed: () {
                _commit(() => _layers.remove(sel));
                setState(() => _selected = null);
              }, icon: const Icon(Icons.delete_outline_rounded, color: AppColors.danger)),
            ]),
            Row(children: [
              const SizedBox(width: 56, child: Text('Size', style: TextStyle(fontSize: 12))),
              Expanded(
                child: Slider(
                  value: (((sel['width'] as num?) ?? 300) / _w).clamp(0.01, 1.5).toDouble(),
                  min: 0.01,
                  max: 1.5,
                  onChanged: (v) => setState(() {
                    final oldW = math.max(1.0, ((sel['width'] as num?) ?? 300).toDouble());
                    final f = v * _w / oldW;
                    _scaleLayer(sel, f, f);
                    _dirty = true;
                  }),
                ),
              ),
            ]),
            Row(children: [
              const SizedBox(width: 56, child: Text('Turn', style: TextStyle(fontSize: 12))),
              Expanded(
                child: Slider(
                  value: (((sel['rotation'] as num?) ?? 0).toDouble()).clamp(-180, 180),
                  min: -180,
                  max: 180,
                  onChanged: (v) => setState(() {
                    sel['rotation'] = v.roundToDouble();
                    _dirty = true;
                  }),
                ),
              ),
            ]),
          ]),
        ),
    ]);
  }

  /// Resizes a layer: its box, and its points or font size with it.
  void _scaleLayer(Map<String, dynamic> l, double fx, double fy) {
    l['width'] = ((l['width'] as num?) ?? 300) * fx;
    l['height'] = ((l['height'] as num?) ?? 200) * fy;
    if (l['points'] is List && const {'draw', 'line', 'arrow'}.contains(l['type'])) {
      final pts = (l['points'] as List).whereType<num>().toList();
      l['points'] = [for (var i = 0; i < pts.length; i++) (pts[i] * (i.isEven ? fx : fy) * 10).roundToDouble() / 10];
    }
    if (l['type'] == 'text') l['fontSize'] = math.max(6, (((l['fontSize'] as num?) ?? 72) * fy).roundToDouble());
  }

  Widget _brushBar() {
    final p = AppPalette.of(context);
    const colours = ['#1f2a44', '#111111', '#7a1f2b', '#c0392b', '#e67e22', '#f2c94c', '#d4af37', '#0f7b4b', '#2e5aac', '#6a3d9a', '#f4a6c0', '#ffffff'];
    final eraser = _brush == 'eraser';
    return Container(
      color: Theme.of(context).colorScheme.surface,
      padding: const EdgeInsets.fromLTRB(8, 0, 8, 6),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          height: 40,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            for (final e in labBrushes.entries) ...[
              ChoiceChip(
                label: Text(e.value.label),
                selected: _brush == e.key,
                onSelected: (_) => setState(() {
                  _brush = e.key;
                  if (e.key != 'eraser') _brushSize = e.value.size;
                }),
              ),
              const SizedBox(width: 6),
            ],
          ]),
        ),
        Row(children: [
          Text('Size', style: TextStyle(fontSize: 12, color: p.muted)),
          Expanded(
            child: Slider(
              value: (eraser ? _eraserSize : _brushSize).clamp(1, eraser ? 300 : 120),
              min: 1,
              max: eraser ? 300 : 120,
              onChanged: (v) => setState(() => eraser ? _eraserSize = v.roundToDouble() : _brushSize = v.roundToDouble()),
            ),
          ),
          SizedBox(width: 30, child: Text('${(eraser ? _eraserSize : _brushSize).round()}', style: const TextStyle(fontSize: 12))),
        ]),
        if (!eraser)
          SizedBox(
            height: 30,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final c in colours)
                GestureDetector(
                  onTap: () => setState(() => _brushColor = c),
                  child: Container(
                    width: 26,
                    height: 26,
                    margin: const EdgeInsets.only(right: 6),
                    decoration: BoxDecoration(
                      color: hexColor(c),
                      shape: BoxShape.circle,
                      border: Border.all(color: _brushColor == c ? Theme.of(context).colorScheme.primary : p.border, width: _brushColor == c ? 3 : 1),
                    ),
                  ),
                ),
              IconButton(
                tooltip: 'Any colour',
                visualDensity: VisualDensity.compact,
                onPressed: () async {
                  final c = await _chooseColor('Brush colour', _brushColor);
                  if (c != null && c.isNotEmpty) setState(() => _brushColor = c);
                },
                icon: const Icon(Icons.palette_rounded, size: 20),
              ),
            ]),
          )
        else
          Text('The eraser rubs out drawing and pictures. Each rub is a layer you can delete.', style: TextStyle(fontSize: 11, color: p.muted)),
      ]),
    );
  }

  Widget _layerWidget(Map<String, dynamic> l, double k, Color bg) {
    final x = ((l['x'] as num?) ?? 0) * k;
    final y = ((l['y'] as num?) ?? 0) * k;
    final w = ((l['width'] as num?) ?? 100) * k;
    final h = ((l['height'] as num?) ?? 100) * k;
    final selected = '${l['id']}' == _selected;
    final type = l['type'];
    final isText = type == 'text';
    final pointy = const {'draw', 'line', 'arrow'}.contains(type);
    // Lines and drawings paint past their box by half their thickness.
    final pad = pointy ? math.max(((l['strokeWidth'] as num?) ?? 8) * k, 4.0) : 0.0;
    Widget child = switch (type) {
      'image' => LabPicture(layer: l, k: k),
      'text' => labText(l, k),
      _ => CustomPaint(painter: LabShapePainter(l, k, bg), size: Size(w, h)),
    };
    if (pointy) child = Padding(padding: EdgeInsets.all(pad), child: child);
    if (l['flipX'] == true || l['flipY'] == true) child = Transform.flip(flipX: l['flipX'] == true, flipY: l['flipY'] == true, child: child);
    final sticker = labIsSticker(l);
    Widget body = Transform.rotate(
      angle: ((l['rotation'] as num?) ?? 0) * math.pi / 180,
      alignment: Alignment.topLeft,
      child: Opacity(
        opacity: (((l['opacity'] as num?) ?? 1).toDouble()).clamp(0, 1),
        child: GestureDetector(
          onTap: _drawing ? null : () => setState(() => _selected = '${l['id']}'),
          onPanStart: l['locked'] == true || _drawing
              ? null
              : (_) {
                  _undo.add(jsonEncode(_doc));
                  setState(() => _selected = '${l['id']}');
                },
          onPanUpdate: l['locked'] == true || _drawing
              ? null
              : (dt) => setState(() {
                    l['x'] = ((l['x'] as num?) ?? 0) + dt.delta.dx / k;
                    l['y'] = ((l['y'] as num?) ?? 0) + dt.delta.dy / k;
                    _dirty = true;
                  }),
          child: Container(
            foregroundDecoration: selected ? BoxDecoration(border: Border.all(color: const Color(0xFF6366F1), width: 2)) : null,
            child: child,
          ),
        ),
      ),
    );
    if (l['brush'] == 'eraser' || _drawing) body = IgnorePointer(child: body);
    if (isText) return Positioned(left: x, top: y, width: sticker ? null : w, child: body);
    return Positioned(left: x - pad, top: y - pad, width: w + pad * 2, height: h + pad * 2, child: body);
  }

  Future<void> _editText() async {
    final sel = _sel;
    if (sel == null) return;
    final c = TextEditingController(text: '${sel['text'] ?? ''}');
    final t = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Edit text'),
        content: TextField(controller: c, autofocus: true, maxLength: 500, minLines: 1, maxLines: 5),
        actions: [TextButton(onPressed: () => Navigator.pop(d), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(d, c.text.trim()), child: const Text('Save'))],
      ),
    );
    if (t != null && t.isNotEmpty) {
      _commit(() {
        sel['text'] = t;
        sel['name'] = t.substring(0, math.min(24, t.length));
      });
    }
  }

  /// Swatches, a hex code, and (for fills and outlines) no colour at all.
  Future<String?> _chooseColor(String title, String? current, {bool allowNone = false}) async {
    const swatches = ['#f5efe6', '#ffffff', '#1f2a44', '#000000', '#7a1f2b', '#c0392b', '#e67e22', '#f2c94c', '#d4af37', '#b8860b', '#0f7b4b', '#16a34a', '#2e5aac', '#0ea5e9', '#6a3d9a', '#7c3aed', '#f4a6c0', '#be185d', '#78350f', '#f5e6c8'];
    final hex = TextEditingController(text: current ?? '');
    return showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.viewInsetsOf(c).bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 12),
            Wrap(spacing: 12, runSpacing: 12, children: [
              if (allowNone)
                InkWell(
                  onTap: () => Navigator.pop(c, ''),
                  child: Tooltip(message: 'No colour', child: Container(width: 44, height: 44, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppPalette.of(context).border)), child: const Icon(Icons.block_rounded))),
                ),
              for (final s in swatches)
                InkWell(
                  onTap: () => Navigator.pop(c, s),
                  child: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(color: hexColor(s), shape: BoxShape.circle, border: Border.all(color: current == s ? Theme.of(context).colorScheme.primary : AppPalette.of(context).border, width: current == s ? 3 : 1)),
                  ),
                ),
            ]),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(child: TextField(controller: hex, decoration: const InputDecoration(labelText: 'Hex code', hintText: '#c9a227', isDense: true))),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: () {
                  final v = hex.text.trim().toLowerCase();
                  final full = v.startsWith('#') ? v : '#$v';
                  if (!RegExp(r'^#[0-9a-f]{6}$').hasMatch(full)) return showMessage(c, 'Enter a colour like #c9a227.', error: true);
                  Navigator.pop(c, full);
                },
                child: const Text('Use'),
              ),
            ]),
          ]),
        ),
      ),
    );
  }

  /// Everything that can be changed on the selected layer, like the website's
  /// properties panel.
  Future<void> _styleSheet() async {
    final sel = _sel;
    if (sel == null) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => StatefulBuilder(builder: (sheet, setSheet) {
        void set(String key, dynamic v) {
          _commit(() => sel[key] = v);
          setSheet(() {});
        }

        // Sliders change the layer live; the undo step is taken when one is touched.
        void live(String key, dynamic v) {
          setState(() {
            sel[key] = v;
            _dirty = true;
          });
          setSheet(() {});
        }

        Future<void> pick(String key, String title, {bool allowNone = false}) async {
          final c = await _chooseColor(title, sel[key] as String?, allowNone: allowNone);
          if (c != null) set(key, c);
        }

        Widget slider(String label, double value, double min, double max, void Function(double) onChanged, {int? divisions, String Function(double)? show}) => Row(children: [
              SizedBox(width: 96, child: Text(label, style: const TextStyle(fontSize: 12))),
              Expanded(child: Slider(value: value.clamp(min, max), min: min, max: max, divisions: divisions, onChangeStart: (_) => _undo.add(jsonEncode(_doc)), onChanged: onChanged)),
              SizedBox(width: 44, child: Text(show?.call(value) ?? value.toStringAsFixed(value.abs() < 10 ? 1 : 0), style: const TextStyle(fontSize: 12), textAlign: TextAlign.right)),
            ]);

        Widget swatch(String label, String? value, VoidCallback onTap) => ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(label),
              trailing: Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(color: hexColor(value), shape: BoxShape.circle, border: Border.all(color: AppPalette.of(context).border)),
                child: hexColor(value) == null ? const Icon(Icons.block_rounded, size: 18) : null,
              ),
              onTap: onTap,
            );

        Widget head(String t) => Padding(padding: const EdgeInsets.only(top: 14, bottom: 2), child: Text(t.toUpperCase(), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 11, letterSpacing: 1.2)));

        String styleOf({required bool bold, required bool italic}) => [if (italic) 'italic', if (bold) 'bold'].join(' ').isEmpty ? 'normal' : [if (italic) 'italic', if (bold) 'bold'].join(' ');
        String decoOf({required bool under, required bool strike}) => [if (under) 'underline', if (strike) 'line-through'].join(' ');

        final type = sel['type'];
        final isText = type == 'text' && !labIsSticker(sel);
        final stroky = const {'line', 'arrow', 'draw'}.contains(type);
        final filled = !const {'image', 'line', 'arrow', 'draw'}.contains(type) && !labIsSticker(sel);
        final style = '${sel['fontStyle'] ?? ''}';
        final deco = '${sel['textDecoration'] ?? ''}';
        final bold = style.contains('bold'), italic = style.contains('italic');
        final under = deco.contains('underline'), strike = deco.contains('line-through');
        final filters = Map<String, dynamic>.from((sel['filters'] as Map?) ?? {});
        final shadow = sel['shadow'] is Map ? Map<String, dynamic>.from(sel['shadow'] as Map) : null;
        void setFilter(String k, dynamic v) => live('filters', {...filters, k: v});
        void setShadow(String k, dynamic v) => live('shadow', {...?shadow, k: v});
        final fonts = labFontGroups.expand((g) => g.$2).toList();

        return DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.6,
          maxChildSize: 0.92,
          builder: (_, scroll) => ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(20, 0, 20, 28), children: [
            Text('${sel['name'] ?? 'Layer'}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            if (isText) ...[
              head('Text'),
              DropdownButtonFormField<String>(
                initialValue: fonts.contains(sel['fontFamily']) ? '${sel['fontFamily']}' : null,
                decoration: const InputDecoration(labelText: 'Font', isDense: true),
                isExpanded: true,
                items: [
                  for (final (group, list) in labFontGroups) ...[
                    DropdownMenuItem<String>(enabled: false, value: '#$group', child: Text(group.toUpperCase(), style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w900))),
                    for (final f in list) DropdownMenuItem<String>(value: f, child: Text(f, style: labFont(f, const TextStyle(fontSize: 16)))),
                  ],
                ],
                onChanged: (v) {
                  if (v != null && !v.startsWith('#')) set('fontFamily', v);
                },
              ),
              const SizedBox(height: 6),
              slider('Size', ((sel['fontSize'] as num?) ?? 72).toDouble(), 8, 400, (v) => live('fontSize', v.roundToDouble())),
              Wrap(spacing: 6, children: [
                FilterChip(tooltip: 'Bold', label: const Icon(Icons.format_bold_rounded, size: 18), selected: bold, onSelected: (on) => set('fontStyle', styleOf(bold: on, italic: italic))),
                FilterChip(tooltip: 'Italic', label: const Icon(Icons.format_italic_rounded, size: 18), selected: italic, onSelected: (on) => set('fontStyle', styleOf(bold: bold, italic: on))),
                FilterChip(tooltip: 'Underline', label: const Icon(Icons.format_underlined_rounded, size: 18), selected: under, onSelected: (on) => set('textDecoration', decoOf(under: on, strike: strike))),
                FilterChip(tooltip: 'Strikethrough', label: const Icon(Icons.format_strikethrough_rounded, size: 18), selected: strike, onSelected: (on) => set('textDecoration', decoOf(under: under, strike: on))),
              ]),
              const SizedBox(height: 6),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'left', icon: Icon(Icons.format_align_left_rounded)),
                  ButtonSegment(value: 'center', icon: Icon(Icons.format_align_center_rounded)),
                  ButtonSegment(value: 'right', icon: Icon(Icons.format_align_right_rounded)),
                  ButtonSegment(value: 'justify', icon: Icon(Icons.format_align_justify_rounded)),
                ],
                selected: {'${sel['align'] ?? 'left'}'},
                onSelectionChanged: (s) => set('align', s.first),
              ),
              slider('Letter spacing', ((sel['letterSpacing'] as num?) ?? 0).toDouble(), -10, 60, (v) => live('letterSpacing', v.roundToDouble())),
              slider('Line height', ((sel['lineHeight'] as num?) ?? 1.15).toDouble(), 0.7, 3, (v) => live('lineHeight', (v * 20).roundToDouble() / 20)),
              Wrap(spacing: 6, children: [
                ActionChip(label: const Text('UPPER'), onPressed: () => set('text', '${sel['text']}'.toUpperCase())),
                ActionChip(label: const Text('lower'), onPressed: () => set('text', '${sel['text']}'.toLowerCase())),
                ActionChip(label: const Text('Title Case'), onPressed: () => set('text', '${sel['text']}'.toLowerCase().replaceAllMapped(RegExp(r'(^|\s)\S'), (m) => m[0]!.toUpperCase()))),
              ]),
            ],
            if (type == 'draw' && sel['brush'] != 'eraser') ...[
              head('Brush'),
              Wrap(spacing: 6, children: [
                for (final e in labBrushes.entries.where((e) => e.key != 'eraser')) ChoiceChip(label: Text(e.value.label), selected: (sel['brush'] ?? 'pen') == e.key, onSelected: (_) => set('brush', e.key)),
              ]),
            ],
            if (filled) ...[
              head(isText ? 'Text colour' : 'Fill'),
              swatch(isText ? 'Colour' : 'Fill colour', sel['fill'] as String?, () => pick('fill', isText ? 'Text colour' : 'Fill colour', allowNone: !isText)),
              if (hexColor(sel['fill'] as String?) != null)
                SwitchListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Gradient'),
                  value: sel['fill2'] != null,
                  onChanged: (on) {
                    _commit(() {
                      sel['fill2'] = on ? '#ffffff' : null;
                      sel['gradient'] ??= 'down';
                    });
                    setSheet(() {});
                  },
                ),
              if (sel['fill2'] != null) ...[
                swatch('Second colour', sel['fill2'] as String?, () => pick('fill2', 'Second colour')),
                SegmentedButton<String>(
                  segments: const [ButtonSegment(value: 'down', label: Text('Down')), ButtonSegment(value: 'right', label: Text('Across')), ButtonSegment(value: 'diagonal', label: Text('Diagonal'))],
                  selected: {'${sel['gradient'] ?? 'down'}'},
                  onSelectionChanged: (s) => set('gradient', s.first),
                ),
              ],
            ],
            if (!labIsSticker(sel)) ...[
              head(stroky ? 'Line' : 'Outline'),
              swatch(stroky ? 'Colour' : 'Outline colour', sel['stroke'] as String?, () => pick('stroke', stroky ? 'Line colour' : 'Outline colour', allowNone: !stroky)),
              slider(stroky ? 'Thickness' : 'Outline width', ((sel['strokeWidth'] as num?) ?? 0).toDouble(), stroky ? 1 : 0, isText ? 20 : 120, (v) => live('strokeWidth', v.roundToDouble())),
              if (type != 'draw') SwitchListTile(dense: true, contentPadding: EdgeInsets.zero, title: const Text('Dashed'), value: sel['dash'] == true, onChanged: (v) => set('dash', v)),
              if (type == 'arrow') ...[
                SwitchListTile(dense: true, contentPadding: EdgeInsets.zero, title: const Text('Head at the start'), value: sel['headStart'] == true, onChanged: (v) => set('headStart', v)),
                SwitchListTile(dense: true, contentPadding: EdgeInsets.zero, title: const Text('Head at the end'), value: sel['headEnd'] != false, onChanged: (v) => set('headEnd', v)),
              ],
            ],
            if (type == 'rect' || type == 'image')
              slider('Corner radius', ((sel['cornerRadius'] as num?) ?? 0).toDouble(), 0, math.max(1, math.min(((sel['width'] as num?) ?? 100).toDouble(), ((sel['height'] as num?) ?? 100).toDouble()) / 2), (v) => live('cornerRadius', v.roundToDouble())),
            if (type == 'star') ...[
              slider('Points', ((sel['starPoints'] as num?) ?? 5).toDouble(), 3, 16, (v) => live('starPoints', v.round()), divisions: 13),
              slider('Inner size', ((sel['innerRatio'] as num?) ?? 0.45).toDouble(), 0.1, 0.95, (v) => live('innerRatio', (v * 20).roundToDouble() / 20), show: (v) => '${(v * 100).round()}%'),
            ],
            if (type == 'image') ...[
              head('Picture'),
              slider('Brightness', ((filters['brightness'] as num?) ?? 0).toDouble(), -0.6, 0.6, (v) => setFilter('brightness', (v * 50).roundToDouble() / 50)),
              slider('Contrast', ((filters['contrast'] as num?) ?? 0).toDouble(), -60, 60, (v) => setFilter('contrast', v.roundToDouble())),
              slider('Saturation', ((filters['saturation'] as num?) ?? 0).toDouble(), -2, 2, (v) => setFilter('saturation', (v * 20).roundToDouble() / 20)),
              slider('Blur', ((filters['blur'] as num?) ?? 0).toDouble(), 0, 40, (v) => setFilter('blur', v.roundToDouble())),
              SwitchListTile(dense: true, contentPadding: EdgeInsets.zero, title: const Text('Black and white'), value: filters['grayscale'] == true, onChanged: (v) => set('filters', {...filters, 'grayscale': v})),
              SwitchListTile(dense: true, contentPadding: EdgeInsets.zero, title: const Text('Sepia'), value: filters['sepia'] == true, onChanged: (v) => set('filters', {...filters, 'sepia': v})),
              if (sel['filters'] != null) TextButton(onPressed: () => set('filters', null), child: const Text('Reset adjustments')),
              if (sel['crop'] != null) TextButton(onPressed: () => set('crop', null), child: const Text('Show the whole picture')),
            ],
            if (sel['brush'] != 'eraser') ...[
              head('Effects'),
              slider('Opacity', ((sel['opacity'] as num?) ?? 1).toDouble(), 0.05, 1, (v) => live('opacity', (v * 20).roundToDouble() / 20), show: (v) => '${(v * 100).round()}%'),
              SwitchListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: const Text('Shadow'),
                value: shadow != null,
                onChanged: (on) => set('shadow', on ? {'color': '#000000', 'blur': 20, 'x': 8, 'y': 8, 'opacity': 0.35} : null),
              ),
              if (shadow != null) ...[
                swatch('Shadow colour', shadow['color'] as String?, () async {
                  final c = await _chooseColor('Shadow colour', shadow['color'] as String?);
                  if (c != null && c.isNotEmpty) set('shadow', {...shadow, 'color': c});
                }),
                slider('Blur', ((shadow['blur'] as num?) ?? 20).toDouble(), 0, 100, (v) => setShadow('blur', v.roundToDouble())),
                slider('Move right', ((shadow['x'] as num?) ?? 8).toDouble(), -60, 60, (v) => setShadow('x', v.roundToDouble())),
                slider('Move down', ((shadow['y'] as num?) ?? 8).toDouble(), -60, 60, (v) => setShadow('y', v.roundToDouble())),
                slider('Strength', ((shadow['opacity'] as num?) ?? 0.35).toDouble(), 0.05, 1, (v) => setShadow('opacity', (v * 20).roundToDouble() / 20), show: (v) => '${(v * 100).round()}%'),
              ],
              Wrap(spacing: 6, children: [
                FilterChip(avatar: const Icon(Icons.flip_rounded, size: 18), label: const Text('Flip across'), selected: sel['flipX'] == true, onSelected: (v) => set('flipX', v)),
                FilterChip(avatar: const Icon(Icons.flip_rounded, size: 18), label: const Text('Flip upside down'), selected: sel['flipY'] == true, onSelected: (v) => set('flipY', v)),
              ]),
            ],
            head('Line up on the canvas'),
            Wrap(spacing: 6, children: [
              for (final (k, label) in const [('left', 'Left'), ('hcenter', 'Centre'), ('right', 'Right'), ('top', 'Top'), ('vcenter', 'Middle'), ('bottom', 'Bottom')])
                ActionChip(
                  label: Text(label),
                  onPressed: () {
                    final w = ((sel['width'] as num?) ?? 0).toDouble(), h = ((sel['height'] as num?) ?? 0).toDouble();
                    _commit(() {
                      switch (k) {
                        case 'left':
                          sel['x'] = 0;
                        case 'hcenter':
                          sel['x'] = _w / 2 - w / 2;
                        case 'right':
                          sel['x'] = _w - w;
                        case 'top':
                          sel['y'] = 0;
                        case 'vcenter':
                          sel['y'] = _h / 2 - h / 2;
                        case 'bottom':
                          sel['y'] = _h - h;
                      }
                    });
                  },
                ),
            ]),
          ]),
        );
      }),
    );
  }
}
