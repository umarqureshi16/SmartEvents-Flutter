import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart';
import '../../core/password_policy.dart';
import '../../core/theme.dart';
import '../../core/validators.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../../widgets/google_web_button.dart';

class _AuthScaffold extends StatelessWidget {
  const _AuthScaffold({required this.title, required this.subtitle, required this.children});
  final String title;
  final String subtitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Scaffold(
      appBar: AppBar(actions: const [ThemeToggleButton(), SizedBox(width: 8)]),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(24, 4, 24, 32),
              children: [
                Text(title, style: Theme.of(context).textTheme.headlineMedium),
                const SizedBox(height: 6),
                Text(subtitle, style: TextStyle(color: p.muted, fontSize: 15)),
                const SizedBox(height: 26),
                ...children,
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// "Continue with Google", shared by sign-in and sign-up.
class GoogleButton extends StatelessWidget {
  const GoogleButton({super.key, required this.onPressed, required this.busy, this.label = 'Continue with Google'});
  final VoidCallback? onPressed;
  final bool busy;
  final String label;

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return OutlinedButton(
      onPressed: busy ? null : onPressed,
      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(54), side: BorderSide(color: p.border)),
      child: busy
          ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
          : Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Container(
                width: 24,
                height: 24,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: Colors.white, shape: BoxShape.circle, border: Border.all(color: const Color(0xFFE5E7EB))),
                child: const Text('G', style: TextStyle(fontWeight: FontWeight.w900, color: Color(0xFF4285F4), fontSize: 15)),
              ),
              const SizedBox(width: 12),
              Text(label, style: const TextStyle(fontWeight: FontWeight.w800)),
            ]),
    );
  }
}

class _OrDivider extends StatelessWidget {
  const _OrDivider();
  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 18),
      child: Row(children: [
        const Expanded(child: Divider()),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text('or', style: TextStyle(color: p.muted))),
        const Expanded(child: Divider()),
      ]),
    );
  }
}

bool _needsAdminCode(Object e) => e is ApiException && (e.code == 'ADMIN_CODE_REQUIRED' || e.code == 'ADMIN_CODE_INVALID');

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _adminCode = TextEditingController();
  bool _busy = false;
  bool _google = false;
  bool _show = false;
  bool _showAdmin = false;
  bool _unverified = false;
  String? _error;
  // The role chosen to sign in as (email or Google); a new Google account gets it.
  String _googleRole = 'customer';

  // In a browser Google's own button signs in; tell it the role and code.
  void _syncGoogle() {
    final app = context.read<AppState>();
    if (app.googleUsesWebButton) app.prepareGoogle(role: _googleRole, adminCode: _adminCode.text);
  }

  @override
  void initState() {
    super.initState();
    _adminCode.addListener(_syncGoogle);
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncGoogle());
  }
  // The Super Admin signs in with one access code, no email or password.
  bool _superMode = false;
  final _superCode = TextEditingController();

  Future<void> _superSignIn() async {
    final code = _superCode.text.trim();
    if (code.isEmpty) return setState(() => _error = 'Enter the Super Admin access code.');
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await context.read<AppState>().signInSuperAdmin(code);
    } catch (e) {
      if (mounted) setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _fail(Object e) {
    setState(() {
      _error = Api.messageOf(e);
      if (e is ApiException && e.code == 'SUPERADMIN_USE_CODE') _superMode = true;
      if (_needsAdminCode(e)) _showAdmin = true;
      _unverified = e is ApiException && e.status == 403 && e.message.toLowerCase().contains('verif');
    });
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
      _unverified = false;
    });
    try {
      await context.read<AppState>().signIn(_email.text, _password.text, role: _googleRole, adminCode: _adminCode.text);
    } catch (e) {
      _fail(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withGoogle() async {
    setState(() {
      _google = true;
      _error = null;
    });
    try {
      await context.read<AppState>().signInWithGoogle(role: _googleRole, adminCode: _adminCode.text);
    } catch (e) {
      _fail(e);
    } finally {
      if (mounted) setState(() => _google = false);
    }
  }

  Future<void> _resend() async {
    final err = V.email(_email.text);
    if (err != null) return setState(() => _error = err);
    try {
      final res = await Api.instance.post('/auth/resend-verification', {'email': _email.text.trim()});
      if (mounted) showMessage(context, res['message'] as String? ?? 'A new verification link is on its way.');
    } catch (e) {
      if (mounted) showMessage(context, Api.messageOf(e), error: true);
    }
  }

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _adminCode.dispose();
    _superCode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_superMode) {
      return _AuthScaffold(
        title: 'Super Admin',
        subtitle: 'Sign in with your access code. No email or password needed.',
        children: [
          TextField(
            controller: _superCode,
            obscureText: true,
            autofocus: true,
            autocorrect: false,
            enableSuggestions: false,
            onSubmitted: (_) => _superSignIn(),
            decoration: const InputDecoration(labelText: 'Access code', prefixIcon: Icon(Icons.shield_outlined)),
          ),
          const SizedBox(height: 14),
          if (_error != null) _ErrorBanner(_error!),
          const SizedBox(height: 14),
          FilledButton(
            onPressed: _busy ? null : _superSignIn,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
            child: _busy ? const _Spinner() : const Text('Sign in as Super Admin'),
          ),
          TextButton(onPressed: () => setState(() => (_superMode = false, _error = null)), child: const Text('Back to email sign in')),
        ],
      );
    }
    return _AuthScaffold(
      title: 'Welcome back',
      subtitle: 'Sign in to see your bookings, offers and passes.',
      children: [
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'customer', label: Text('Organizer'), icon: Icon(Icons.event_available_rounded)),
            ButtonSegment(value: 'provider', label: Text('Vendor'), icon: Icon(Icons.storefront_rounded)),
            ButtonSegment(value: 'admin', label: Text('Admin'), icon: Icon(Icons.admin_panel_settings_outlined)),
          ],
          selected: {_googleRole},
          onSelectionChanged: (s) {
            setState(() => _googleRole = s.first);
            _syncGoogle();
          },
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 8, 4, 12),
          child: Text(
            'Choose the role your account was registered with: any other role is refused. '
            'A new Google account is set up as the role you choose. To be both organizer and vendor, '
            'use a different Google account for each. Google asks which account to use.',
            style: TextStyle(color: AppPalette.of(context).muted, fontSize: 12),
          ),
        ),
        if (context.read<AppState>().googleUsesWebButton)
          googleWebButton(text: 'continue')
        else
          GoogleButton(onPressed: _withGoogle, busy: _google),
        const _OrDivider(),
        Form(
          key: _form,
          child: AutofillGroup(
            child: Column(children: [
              TextFormField(
                controller: _email,
                keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(labelText: 'Email', prefixIcon: Icon(Icons.mail_outline_rounded)),
                validator: V.email,
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _password,
                obscureText: !_show,
                autofillHints: const [AutofillHints.password],
                onFieldSubmitted: (_) => _submit(),
                decoration: InputDecoration(
                  labelText: 'Password',
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                  suffixIcon: IconButton(
                    tooltip: _show ? 'Hide password' : 'Show password',
                    icon: Icon(_show ? Icons.visibility_off_rounded : Icons.visibility_rounded),
                    onPressed: () => setState(() => _show = !_show),
                  ),
                ),
                validator: (v) => (v ?? '').isEmpty ? 'Password is required' : null,
              ),
              if (_showAdmin || _googleRole == 'admin') ...[
                const SizedBox(height: 14),
                TextFormField(
                  controller: _adminCode,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Admin access code',
                    prefixIcon: Icon(Icons.admin_panel_settings_outlined),
                    helperText: 'Needed for admin accounts',
                  ),
                  validator: (v) => (v ?? '').length > 200 ? 'The code is too long' : null,
                ),
              ],
            ]),
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(onPressed: () => context.push('/forgot-password'), child: const Text('Forgot password?')),
        ),
        if (_error != null) _ErrorBanner(_error!),
        if (_unverified)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Wrap(spacing: 8, children: [
              TextButton.icon(onPressed: _resend, icon: const Icon(Icons.forward_to_inbox_rounded), label: const Text('Send the link again')),
              TextButton.icon(onPressed: () => context.push('/verify-email'), icon: const Icon(Icons.link_rounded), label: const Text('I have the link')),
            ]),
          ),
        const SizedBox(height: 14),
        FilledButton(
          onPressed: _busy ? null : _submit,
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
          child: _busy ? const _Spinner() : const Text('Sign in'),
        ),
        Wrap(alignment: WrapAlignment.center, children: [
          TextButton(onPressed: () => setState(() => (_superMode = true, _error = null)), child: const Text('Super Admin')),
        ]),
        TextButton(onPressed: () => context.pushReplacement('/register'), child: const Text('New here? Create an account')),
      ],
    );
  }
}

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});
  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  String _role = 'customer';
  String _category = 'decoration';

  // In a browser Google's own button signs up; tell it the role and category.
  void _syncGoogle() {
    final app = context.read<AppState>();
    if (app.googleUsesWebButton) app.prepareGoogle(role: _role, category: _category);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _syncGoogle());
  }
  bool _busy = false;
  bool _google = false;
  bool _show = false;
  String? _error;
  String? _done;

  static const categories = {
    'venue': 'Venue', 'catering': 'Catering', 'decoration': 'Decoration',
    'photography': 'Photography', 'music': 'Music', 'makeup': 'Makeup',
  };

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final msg = await context.read<AppState>().register(
            name: _name.text,
            email: _email.text,
            password: _password.text,
            role: _role,
            category: _category,
          );
      if (msg != null && mounted) setState(() => _done = msg);
    } catch (e) {
      setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withGoogle() async {
    setState(() {
      _google = true;
      _error = null;
    });
    try {
      await context.read<AppState>().signInWithGoogle(role: _role, category: _category);
    } catch (e) {
      setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _google = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    if (_done != null) {
      return Scaffold(
        appBar: AppBar(),
        body: EmptyState(
          icon: Icons.mark_email_read_rounded,
          title: 'Check your inbox',
          message: _done,
          action: Column(mainAxisSize: MainAxisSize.min, children: [
            FilledButton(onPressed: () => context.pushReplacement('/login'), child: const Text('Go to sign in')),
            TextButton(onPressed: () => context.push('/verify-email'), child: const Text('Paste the link from the email')),
          ]),
        ),
      );
    }
    return _AuthScaffold(
      title: 'Create your account',
      subtitle: 'Book and negotiate as an organizer, or sell your services as a vendor.',
      children: [
        SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'customer', label: Text('Organizer'), icon: Icon(Icons.event_available_rounded)),
            ButtonSegment(value: 'provider', label: Text('Vendor'), icon: Icon(Icons.storefront_rounded)),
          ],
          selected: {_role},
          onSelectionChanged: (s) {
            setState(() => _role = s.first);
            _syncGoogle();
          },
        ),
        const SizedBox(height: 14),
        if (_role == 'provider') ...[
          DropdownButtonFormField<String>(
            initialValue: _category,
            decoration: const InputDecoration(labelText: 'What do you offer?', prefixIcon: Icon(Icons.category_outlined)),
            items: categories.entries.map((e) => DropdownMenuItem(value: e.key, child: Text(e.value))).toList(),
            onChanged: (v) {
              setState(() => _category = v ?? _category);
              _syncGoogle();
            },
          ),
          const SizedBox(height: 14),
        ],
        if (context.read<AppState>().googleUsesWebButton)
          googleWebButton(text: 'signup')
        else
          GoogleButton(onPressed: _withGoogle, busy: _google, label: 'Sign up with Google'),
        const _OrDivider(),
        Form(
          key: _form,
          child: Column(children: [
            TextFormField(
              controller: _name,
              textCapitalization: TextCapitalization.words,
              maxLength: 50,
              decoration: InputDecoration(
                labelText: _role == 'provider' ? 'Business or your name' : 'Full name',
                prefixIcon: const Icon(Icons.person_outline_rounded),
                counterText: '',
              ),
              validator: V.name,
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 14),
            TextFormField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email', prefixIcon: Icon(Icons.mail_outline_rounded)),
              validator: V.email,
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 14),
            TextFormField(
              controller: _password,
              obscureText: !_show,
              maxLength: 128,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: 'Password',
                counterText: '',
                prefixIcon: const Icon(Icons.lock_outline_rounded),
                suffixIcon: IconButton(
                  tooltip: _show ? 'Hide password' : 'Show password',
                  icon: Icon(_show ? Icons.visibility_off_rounded : Icons.visibility_rounded),
                  onPressed: () => setState(() => _show = !_show),
                ),
              ),
              validator: (v) => V.newPassword(v, name: _name.text, email: _email.text),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        PasswordChecklist(rules: passwordRules(_password.text, name: _name.text, email: _email.text), muted: p.muted, ok: p.success),
        if (_error != null) _ErrorBanner(_error!),
        const SizedBox(height: 22),
        FilledButton(
          onPressed: _busy ? null : _submit,
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
          child: _busy ? const _Spinner() : const Text('Create account'),
        ),
        const SizedBox(height: 14),
        TextButton(onPressed: () => context.pushReplacement('/login'), child: const Text('Already have an account? Sign in')),
      ],
    );
  }
}

/// Pulls the token out of a pasted link (`.../reset-password/TOKEN` or
/// `...?token=TOKEN`), or returns the text as it is when it is the token.
String tokenFrom(String text) {
  final s = text.trim();
  final uri = Uri.tryParse(s);
  if (uri != null && uri.hasScheme) {
    final q = uri.queryParameters['token'];
    if (q != null && q.isNotEmpty) return q;
    final segs = uri.pathSegments.where((x) => x.isNotEmpty).toList();
    if (segs.isNotEmpty) return segs.last;
  }
  return s;
}

/// Forgot password: emails a reset link, then sets the new password here
/// from that link (the link also works on the website).
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _emailForm = GlobalKey<FormState>();
  final _resetForm = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _link = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _sent = false;
  bool _busy = false;
  bool _show = false;
  String? _error;

  Future<void> _send() async {
    if (!_emailForm.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await Api.instance.post('/auth/forgot-password', {'email': _email.text.trim()});
      setState(() => _sent = true);
    } catch (e) {
      setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reset() async {
    if (!_resetForm.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await Api.instance.post('/auth/reset-password', {'token': tokenFrom(_link.text), 'password': _password.text});
      if (!mounted) return;
      showMessage(context, res['message'] as String? ?? 'Your password was changed. Sign in with the new one.');
      context.pushReplacement('/login');
    } catch (e) {
      setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = AppPalette.of(context);
    return _AuthScaffold(
      title: _sent ? 'Set a new password' : 'Forgot your password?',
      subtitle: _sent
          ? 'If an account exists for ${_email.text.trim()}, a reset link is on its way. Paste that link here.'
          : 'Enter your email and we will send you a link to choose a new password.',
      children: [
        if (!_sent)
          Form(
            key: _emailForm,
            child: TextFormField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email', prefixIcon: Icon(Icons.mail_outline_rounded)),
              validator: V.email,
              onFieldSubmitted: (_) => _send(),
            ),
          )
        else
          Form(
            key: _resetForm,
            child: Column(children: [
              TextFormField(
                controller: _link,
                decoration: const InputDecoration(labelText: 'Reset link from the email', prefixIcon: Icon(Icons.link_rounded)),
                validator: (v) => tokenFrom(v ?? '').isEmpty ? 'Paste the link from the email' : null,
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _password,
                obscureText: !_show,
                maxLength: 128,
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                  labelText: 'New password',
                  counterText: '',
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                  suffixIcon: IconButton(
                    tooltip: _show ? 'Hide password' : 'Show password',
                    icon: Icon(_show ? Icons.visibility_off_rounded : Icons.visibility_rounded),
                    onPressed: () => setState(() => _show = !_show),
                  ),
                ),
                validator: (v) => V.newPassword(v),
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _confirm,
                obscureText: !_show,
                decoration: const InputDecoration(labelText: 'Type it again', prefixIcon: Icon(Icons.lock_outline_rounded)),
                validator: (v) => v == _password.text ? null : 'The passwords do not match',
              ),
              const SizedBox(height: 12),
              PasswordChecklist(rules: passwordRules(_password.text), muted: p.muted, ok: p.success),
            ]),
          ),
        if (_error != null) _ErrorBanner(_error!),
        const SizedBox(height: 22),
        FilledButton(
          onPressed: _busy ? null : (_sent ? _reset : _send),
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
          child: _busy ? const _Spinner() : Text(_sent ? 'Save new password' : 'Send reset link'),
        ),
        if (_sent) TextButton(onPressed: () => setState(() => _sent = false), child: const Text('Send the link again')),
      ],
    );
  }
}

/// Verifies the email address from the link in the welcome email.
class VerifyEmailScreen extends StatefulWidget {
  const VerifyEmailScreen({super.key});
  @override
  State<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends State<VerifyEmailScreen> {
  final _form = GlobalKey<FormState>();
  final _link = TextEditingController();
  bool _busy = false;
  String? _error;

  Future<void> _verify() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await Api.instance.post('/auth/verify-email', {'token': tokenFrom(_link.text)});
      if (!mounted) return;
      showMessage(context, res['message'] as String? ?? 'Your email is verified. You can sign in now.');
      context.pushReplacement('/login');
    } catch (e) {
      setState(() => _error = Api.messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _AuthScaffold(
        title: 'Verify your email',
        subtitle: 'Paste the link from the email we sent you.',
        children: [
          Form(
            key: _form,
            child: TextFormField(
              controller: _link,
              decoration: const InputDecoration(labelText: 'Verification link', prefixIcon: Icon(Icons.link_rounded)),
              validator: (v) => tokenFrom(v ?? '').isEmpty ? 'Verification token is required' : null,
            ),
          ),
          if (_error != null) _ErrorBanner(_error!),
          const SizedBox(height: 22),
          FilledButton(
            onPressed: _busy ? null : _verify,
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
            child: _busy ? const _Spinner() : const Text('Verify email'),
          ),
        ],
      );
}

class PasswordChecklist extends StatelessWidget {
  const PasswordChecklist({super.key, required this.rules, required this.muted, required this.ok});
  final List<PasswordRule> rules;
  final Color muted;
  final Color ok;

  @override
  Widget build(BuildContext context) {
    final met = rules.where((r) => r.ok).length;
    final level = met == rules.length ? 3 : met >= 6 ? 2 : met >= 4 ? 1 : 0;
    const labels = ['Weak', 'Fair', 'Good', 'Strong'];
    const colors = [AppColors.danger, AppColors.warning, Color(0xFF0EA5E9), Color(0xFF10B981)];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        for (var i = 0; i < 4; i++)
          Expanded(
            child: Container(
              height: 5,
              margin: const EdgeInsets.only(right: 4),
              decoration: BoxDecoration(
                color: met > 0 && i <= level ? colors[level] : AppPalette.of(context).border,
                borderRadius: BorderRadius.circular(9),
              ),
            ),
          ),
        const SizedBox(width: 8),
        Text(met > 0 ? labels[level] : '', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: colors[level])),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 12, runSpacing: 4, children: [
        for (final r in rules)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(r.ok ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded, size: 14, color: r.ok ? ok : muted),
            const SizedBox(width: 4),
            Text(r.label, style: TextStyle(fontSize: 12, color: r.ok ? ok : muted)),
          ]),
      ]),
    ]);
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 16),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: AppColors.danger.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(14)),
        child: Row(children: [
          const Icon(Icons.error_outline_rounded, color: AppColors.danger, size: 20),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600))),
        ]),
      );
}

class _Spinner extends StatelessWidget {
  const _Spinner();
  @override
  Widget build(BuildContext context) =>
      const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white));
}
