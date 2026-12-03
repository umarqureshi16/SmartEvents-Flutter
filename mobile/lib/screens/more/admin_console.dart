import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';

/// The website's admin console on the phone: one account's full picture,
/// content moderation (hide / restore / delete reviews) and announcements.
/// Rules and messages match server/services/adminConsole.js.

Map<String, dynamic> _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _list(dynamic v) => (v is List ? v : const []).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();

/// Same checks as the server, so the phone shows the message before sending.
class AdminRules {
  static const contentTypes = ['events', 'services', 'designs', 'reviews'];
  static const audiences = ['all', 'customer', 'provider', 'admin'];

  static String? reason(String action, String reason) =>
      action != 'restore' && reason.trim().length < 5 ? 'Give a reason of at least 5 characters; the owner sees it.' : null;

  static String? announcement(String title, String message, String audience) {
    final t = title.trim(), m = message.trim();
    if (t.length < 3 || t.length > 120) return 'Title must be 3 to 120 characters.';
    if (m.length < 5 || m.length > 1000) return 'Message must be 5 to 1000 characters.';
    if (!audiences.contains(audience)) return 'Audience must be all, customer, provider or admin.';
    return null;
  }
}

// ------------------------------------------------------------------ user detail

Future<void> showUserDetail(BuildContext context, String id) => showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.8,
        maxChildSize: 0.95,
        builder: (_, controller) => _UserDetail(id: id, controller: controller),
      ),
    );

class _UserDetail extends StatefulWidget {
  const _UserDetail({required this.id, required this.controller});
  final String id;
  final ScrollController controller;
  @override
  State<_UserDetail> createState() => _UserDetailState();
}

class _UserDetailState extends State<_UserDetail> {
  Map<String, dynamic>? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await Api.instance.get('/admin/users/${widget.id}');
      if (mounted) setState(() => _data = _map(res['data']));
    } catch (e) {
      if (mounted) setState(() => _error = Api.messageOf(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) return ErrorState(message: _error!, onRetry: _load);
    if (_data == null) return const LoadingList(count: 4, height: 60);
    final p = AppPalette.of(context);
    final u = _map(_data!['user']);
    final c = _map(_data!['counts']);
    final profile = _data!['vendorProfile'] == null ? null : _map(_data!['vendorProfile']);
    int sum(dynamic m) => _map(m).values.fold<int>(0, (a, v) => a + (v is num ? v.toInt() : 0));
    final stats = <(String, String)>[
      ('Bookings made', '${sum(c['bookingsAsCustomer'])}'),
      ('Bookings received', '${sum(c['bookingsAsVendor'])}'),
      ('Events', '${c['events'] ?? 0}'),
      ('Packages', '${c['services'] ?? 0}'),
      ('Designs', '${c['designs'] ?? 0}'),
      ('Reviews', '${c['reviews'] ?? 0}'),
      ('Open disputes', '${c['openDisputes'] ?? 0}'),
    ];
    return ListView(controller: widget.controller, padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Avatar(name: '${u['name']}'),
        title: Text('${u['name']}', style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: Text('${u['email']}\n${titleCase('${u['role']}')} · joined ${shortDate(parseDate(u['createdAt']))}', style: TextStyle(color: p.muted)),
        isThreeLine: true,
        trailing: StatusChip('${u['status'] ?? 'active'}'),
      ),
      if (profile != null)
        InfoTile(
          icon: Icons.storefront_rounded,
          label: 'Business',
          value: [profile['businessName'], profile['category'], profile['location'], if (profile['verified'] == true) 'verified'].whereType<Object>().join(' · '),
        ),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final s in stats)
          Container(
            width: 150,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: p.surface2, borderRadius: BorderRadius.circular(12), border: Border.all(color: p.border)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.$2, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
              Text(s.$1, style: TextStyle(color: p.muted, fontSize: 12)),
            ]),
          ),
      ]),
      const SizedBox(height: 16),
      const SectionTitle('Recent bookings'),
      if (_list(_data!['recentBookings']).isEmpty)
        Padding(padding: const EdgeInsets.all(12), child: Text('No bookings yet.', style: TextStyle(color: p.muted))),
      for (final b in _list(_data!['recentBookings']))
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('${b['title']}'),
          subtitle: Text('${b['customer'] ?? '-'} → ${b['vendor'] ?? '-'} · ${shortDate(parseDate(b['createdAt']))}', style: TextStyle(color: p.muted)),
          trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
            if (b['price'] is num) Text(money(b['price'] as num), style: const TextStyle(fontWeight: FontWeight.w700)),
            StatusChip('${b['status']}'),
          ]),
        ),
    ]);
  }
}

// ------------------------------------------------------------------ content

class AdminContentTab extends StatefulWidget {
  const AdminContentTab({super.key});
  @override
  State<AdminContentTab> createState() => _AdminContentTabState();
}

class _AdminContentTabState extends State<AdminContentTab> {
  String _type = 'events';
  String _status = 'all';
  String _q = '';
  int _page = 1;
  Map<String, dynamic>? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await Api.instance.get('/admin/content', query: {'type': _type, 'status': _status, 'page': _page, if (_q.isNotEmpty) 'q': _q});
      if (mounted) setState(() => (_data = _map(res['data']), _error = null));
    } catch (e) {
      if (mounted) setState(() => _error = Api.messageOf(e));
    }
  }

  void _reload({String? type, String? status}) {
    setState(() {
      _type = type ?? _type;
      _status = status ?? _status;
      _page = 1;
      _data = null;
    });
    _load();
  }

  Future<void> _act(Map<String, dynamic> item, String action) async {
    String reason = '';
    if (action != 'restore') {
      final r = await showDialog<String>(context: context, builder: (_) => _ReasonDialog(action: action, title: '${item['title']}'));
      if (r == null) return;
      reason = r;
    }
    final type = '${item['type']}', id = '${item['id']}';
    try {
      await Api.instance.put('/admin/content/$type/$id', {'action': action, if (reason.isNotEmpty) 'reason': reason});
      if (mounted) showMessage(context, action == 'hide' ? 'Hidden from the public.' : action == 'restore' ? 'Visible again.' : 'Review deleted.');
      await _load();
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    final items = _list(_data?['items']);
    return Column(children: [
      SizedBox(
        height: 48,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), children: [
          for (final t in AdminRules.contentTypes)
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: ChoiceChip(label: Text(titleCase(t == 'services' ? 'packages' : t)), selected: _type == t, onSelected: (_) => _reload(type: t)),
            ),
        ]),
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
        child: Row(children: [
          Expanded(
            child: TextField(
              decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Search', isDense: true),
              textInputAction: TextInputAction.search,
              onSubmitted: (v) {
                _q = v.trim();
                _reload();
              },
            ),
          ),
          const SizedBox(width: 8),
          DropdownButton<String>(
            value: _status,
            items: const [
              DropdownMenuItem(value: 'all', child: Text('All')),
              DropdownMenuItem(value: 'visible', child: Text('Visible')),
              DropdownMenuItem(value: 'hidden', child: Text('Hidden')),
            ],
            onChanged: (v) => _reload(status: v),
          ),
        ]),
      ),
      Expanded(
        child: _error != null
            ? ErrorState(message: _error!, onRetry: _load)
            : _data == null
                ? const LoadingList(count: 5, height: 80)
                : items.isEmpty
                    ? const EmptyState(icon: Icons.layers_outlined, title: 'Nothing here', message: 'No listings match these filters.')
                    : RefreshIndicator(
                        onRefresh: _load,
                        child: ListView(padding: const EdgeInsets.fromLTRB(12, 4, 12, 24), children: [
                          for (final it in items)
                            Card(
                              child: ListTile(
                                title: Text('${it['title']}', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800)),
                                subtitle: Text(
                                  [
                                    if ('${it['subtitle'] ?? ''}'.isNotEmpty) '${it['subtitle']}',
                                    if (it['price'] is num) money(it['price'] as num),
                                    'by ${_map(it['owner'])['name'] ?? 'unknown'}',
                                    if (it['hidden'] == true) 'Hidden: ${_map(it['moderation'])['reason'] ?? ''}',
                                  ].join('\n'),
                                  maxLines: 4,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(color: it['hidden'] == true ? Theme.of(context).colorScheme.error : p.muted),
                                ),
                                isThreeLine: true,
                                trailing: PopupMenuButton<String>(
                                  onSelected: (a) => _act(it, a),
                                  itemBuilder: (_) => [
                                    if (it['hidden'] == true) const PopupMenuItem(value: 'restore', child: Text('Restore')) else const PopupMenuItem(value: 'hide', child: Text('Hide from public')),
                                    if (it['type'] == 'reviews') const PopupMenuItem(value: 'delete', child: Text('Delete review')),
                                  ],
                                ),
                              ),
                            ),
                          if ((_data!['pages'] as num? ?? 1) > 1)
                            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                              IconButton(onPressed: _page > 1 ? () => setState(() => (_page--, _load())) : null, icon: const Icon(Icons.chevron_left_rounded)),
                              Text('Page $_page of ${_data!['pages']}'),
                              IconButton(onPressed: _page < (_data!['pages'] as num) ? () => setState(() => (_page++, _load())) : null, icon: const Icon(Icons.chevron_right_rounded)),
                            ]),
                        ]),
                      ),
      ),
    ]);
  }
}

class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.action, required this.title});
  final String action;
  final String title;
  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _c = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.action == 'delete' ? 'Delete this review?' : 'Hide "${widget.title}"?'),
        content: TextField(
          controller: _c,
          autofocus: true,
          maxLines: 3,
          decoration: InputDecoration(labelText: 'Reason (the owner sees it)', errorText: _error),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
            onPressed: () {
              final e = AdminRules.reason(widget.action, _c.text);
              if (e != null) return setState(() => _error = e);
              Navigator.pop(context, _c.text.trim());
            },
            child: Text(widget.action == 'delete' ? 'Delete' : 'Hide'),
          ),
        ],
      );
}

// ------------------------------------------------------------------ announcements

class AdminAnnouncementsTab extends StatefulWidget {
  const AdminAnnouncementsTab({super.key});
  @override
  State<AdminAnnouncementsTab> createState() => _AdminAnnouncementsTabState();
}

class _AdminAnnouncementsTabState extends State<AdminAnnouncementsTab> {
  final _title = TextEditingController();
  final _message = TextEditingController();
  String _audience = 'all';
  bool _sending = false;
  String? _error;
  List<Map<String, dynamic>>? _sent;
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _title.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final res = await Api.instance.get('/admin/announcements');
      if (mounted) setState(() => (_sent = _list(res['data']), _loadError = null));
    } catch (e) {
      if (mounted) setState(() => _loadError = Api.messageOf(e));
    }
  }

  Future<void> _send() async {
    final e = AdminRules.announcement(_title.text, _message.text, _audience);
    if (e != null) return setState(() => _error = e);
    final who = _audience == 'all' ? 'everyone' : _audience == 'customer' ? 'all organizers' : _audience == 'provider' ? 'all vendors' : 'all admins';
    if (!await confirmDialog(context, title: 'Send to $who?', message: 'Each person gets it as a notification.', confirm: 'Send')) return;
    setState(() => (_sending = true, _error = null));
    try {
      final res = await Api.instance.post('/admin/announcements', {'title': _title.text.trim(), 'message': _message.text.trim(), 'audience': _audience});
      final n = _map(res['data'])['recipients'];
      _title.clear();
      _message.clear();
      if (mounted) showMessage(context, 'Sent to ${n ?? 0} people.');
      await _load();
    } catch (err) {
      if (mounted) setState(() => _error = Api.messageOf(err));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _title, maxLength: 120, decoration: const InputDecoration(labelText: 'Title')),
        TextField(controller: _message, maxLength: 1000, maxLines: 4, decoration: const InputDecoration(labelText: 'Message')),
        DropdownButtonFormField<String>(
          initialValue: _audience,
          decoration: const InputDecoration(labelText: 'Send to'),
          items: const [
            DropdownMenuItem(value: 'all', child: Text('Everyone')),
            DropdownMenuItem(value: 'customer', child: Text('Organizers')),
            DropdownMenuItem(value: 'provider', child: Text('Vendors')),
            DropdownMenuItem(value: 'admin', child: Text('Admins')),
          ],
          onChanged: (v) => setState(() => _audience = v ?? 'all'),
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: _sending ? null : _send,
          icon: const Icon(Icons.campaign_rounded),
          label: Text(_sending ? 'Sending…' : 'Send announcement'),
        ),
        const SizedBox(height: 24),
        const SectionTitle('Sent'),
        if (_loadError != null) ErrorState(message: _loadError!, onRetry: _load),
        if (_sent == null && _loadError == null) const LoadingList(count: 3, height: 60),
        if (_sent != null && _sent!.isEmpty) Text('No announcements yet.', style: TextStyle(color: p.muted)),
        for (final a in _sent ?? const <Map<String, dynamic>>[])
          Card(
            child: ListTile(
              title: Text('${a['title']}', style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Text(
                '${a['message']}\n${titleCase('${a['audience']}')} · ${a['recipients'] ?? 0} people · ${timeAgo(parseDate(a['createdAt']))} · ${_map(a['sentBy'])['name'] ?? ''}',
                style: TextStyle(color: p.muted),
              ),
              isThreeLine: true,
            ),
          ),
      ]),
    );
  }
}
