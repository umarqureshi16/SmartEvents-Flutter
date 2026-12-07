import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:google_sign_in/google_sign_in.dart';

import '../config/api_config.dart';

import '../core/api_client.dart';
import '../core/firebase_service.dart';
import '../core/format.dart';
import '../core/session_store.dart';
import '../core/socket_service.dart';
import '../models/models.dart';

/// Who is signed in, plus app-wide settings (theme). Screens listen to it.
class AppState extends ChangeNotifier {
  AppState() {
    Api.instance.onSessionExpired = () {
      if (user != null) signOut(expired: true);
    };
  }

  AppUser? user;
  bool ready = false;
  ThemeMode themeMode = ThemeMode.system;
  int unread = 0;
  String? notice;

  bool get signedIn => user != null;

  void _setUser(AppUser? u) {
    user = u;
    Money.setCountry(u?.country);
  }

  /// Today's exchange rates, so prices show in the user's own currency.
  Future<void> loadRates() async {
    try {
      final res = await Api.instance.get('/locale');
      Money.loadRates(res['data'] as Map?);
      notifyListeners();
    } catch (_) {/* older server: prices stay in dollars */}
  }

  Future<void> restore() async {
    loadRates();
    await SessionStore.instance.load();
    themeMode = switch (await SessionStore.instance.readTheme()) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
    final saved = SessionStore.instance.user;
    if (SessionStore.instance.token != null && saved != null) {
      _setUser(AppUser(saved));
      _afterSignIn();
      refreshMe();
    }
    ready = true;
    notifyListeners();
  }

  Future<void> refreshMe() async {
    try {
      final res = await Api.instance.get('/auth/me');
      final u = Map<String, dynamic>.from(res['user'] as Map);
      _setUser(AppUser(u));
      await SessionStore.instance.save(user: u);
      notifyListeners();
    } catch (_) {/* stay with the saved summary */}
  }

  Future<void> signIn(String email, String password, {String? adminCode}) async {
    final res = await Api.instance.post('/auth/login', {
      'email': email.trim(),
      'password': password,
      if (adminCode != null && adminCode.trim().isNotEmpty) 'adminCode': adminCode.trim(),
    });
    await _start(res);
    FirebaseService.instance.logEvent('login', {'method': 'email'});
  }

  /// The Super Admin signs in with the access code alone: no email or password.
  Future<void> signInSuperAdmin(String code) async {
    final res = await Api.instance.post('/auth/super-admin', {'code': code.trim()});
    await _start(res);
    FirebaseService.instance.logEvent('login', {'method': 'super_admin_code'});
  }

  Future<void>? _googleInit;

  /// Starts Google sign-in once. On a phone the server checks Google's token
  /// against the web client ID (serverClientId); in a browser that ID is the
  /// page's own client, and Google's button reports sign-ins as events.
  Future<void> _initGoogle() => _googleInit ??= () async {
        final google = GoogleSignIn.instance;
        if (kIsWeb) {
          await google.initialize(clientId: ApiConfig.googleServerClientId);
          google.authenticationEvents.listen(_onWebGoogleEvent, onError: (Object e) {
            if (e is GoogleSignInException && e.code == GoogleSignInExceptionCode.canceled) return;
            _say(e is GoogleSignInException && e.description?.isNotEmpty == true
                ? 'Google sign-in failed: ${e.description}'
                : 'Google sign-in failed. Please try again.');
          });
        } else {
          await google.initialize(serverClientId: ApiConfig.googleServerClientId);
        }
      }();

  /// In a browser the app shows Google's own button: phones open Google's
  /// account picker, but a browser only allows it from Google's button.
  bool get googleUsesWebButton => kIsWeb;

  // What Google's button in a browser signs in as (set by the sign-in screens).
  String _googleRole = 'customer';
  String? _googleCategory;
  String? _googleAdminCode;

  /// Gets Google's browser button ready, and says what a new account becomes.
  Future<void> prepareGoogle({String role = 'customer', String? category, String? adminCode}) {
    _googleRole = role;
    _googleCategory = category;
    _googleAdminCode = adminCode;
    return _initGoogle();
  }

  Future<void> _onWebGoogleEvent(GoogleSignInAuthenticationEvent event) async {
    if (event is! GoogleSignInAuthenticationEventSignIn || signedIn) return;
    final idToken = event.user.authentication.idToken;
    if (idToken == null) return _say('Google did not return a sign-in token. Please try again.');
    try {
      await _finishGoogle(idToken, role: _googleRole, category: _googleCategory, adminCode: _googleAdminCode);
    } catch (e) {
      _say(Api.messageOf(e));
    }
  }

  void _say(String message, {int seconds = 5}) => FirebaseService.instance.messengerKey.currentState
      ?.showSnackBar(SnackBar(content: Text(message), duration: Duration(seconds: seconds)));

  /// Signs in (or signs up) with a Google account, like "Continue with
  /// Google" on the website. [role] and [category] apply to new accounts
  /// only. Returns false when the person closed the Google window.
  Future<bool> signInWithGoogle({String role = 'customer', String? category, String? adminCode}) async {
    final google = GoogleSignIn.instance;
    await _initGoogle();
    final GoogleSignInAccount account;
    try {
      // Forget the last account so Google asks which one to use every time:
      // people keep one Google account for organizing and another for selling.
      try {
        await google.signOut();
      } catch (_) {}
      account = await google.authenticate();
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return false;
      throw ApiException(e.description?.isNotEmpty == true ? 'Google sign-in failed: ${e.description}' : 'Google sign-in failed. Please try again.');
    }
    final idToken = account.authentication.idToken;
    if (idToken == null) throw ApiException('Google did not return a sign-in token. Please try again.');
    await _finishGoogle(idToken, role: role, category: category, adminCode: adminCode);
    return true;
  }

  Future<void> _finishGoogle(String idToken, {required String role, String? category, String? adminCode}) async {
    final res = await Api.instance.post('/auth/google', {
      'credential': idToken,
      'role': role,
      if (role == 'provider' && category != null) 'category': category,
      if (adminCode != null && adminCode.trim().isNotEmpty) 'adminCode': adminCode.trim(),
    });
    await _start(res);
    FirebaseService.instance.logEvent('login', {'method': 'google'});
    // That Google account already has the other role: say so.
    final note = res['roleNote'];
    if (note is String && note.isNotEmpty) _say(note, seconds: 9);
  }

  /// Replaces the signed-in user's details after a profile change.
  Future<void> updateUser(Map<String, dynamic> u) async {
    _setUser(AppUser(u));
    await SessionStore.instance.save(user: u);
    notifyListeners();
  }

  /// Creates the account. Returns a message when the email must be verified
  /// first; otherwise signs straight in.
  Future<String?> register({
    required String name,
    required String email,
    required String password,
    required String role,
    String? category,
    String? adminCode,
  }) async {
    final res = await Api.instance.post('/auth/register', {
      'name': name.trim(),
      'email': email.trim(),
      'password': password,
      'role': role,
      if (role == 'provider' && category != null) 'category': category,
      if (adminCode != null && adminCode.isNotEmpty) 'adminCode': adminCode,
    });
    FirebaseService.instance.logEvent('sign_up', {'method': 'email', 'role': role});
    final verified = (res['user'] as Map?)?['isEmailVerified'] == true;
    if (!verified) return res['message'] as String? ?? 'Check your inbox to verify your email, then sign in.';
    await signIn(email, password);
    return null;
  }

  Future<void> _start(Map<String, dynamic> res) async {
    final u = Map<String, dynamic>.from(res['user'] as Map);
    await SessionStore.instance.save(token: res['token'] as String?, refreshToken: res['refreshToken'] as String?, user: u);
    _setUser(AppUser(u));
    _afterSignIn();
    notifyListeners();
    refreshMe();
  }

  void _afterSignIn() {
    SocketService.instance.connect();
    FirebaseService.instance.setUser(user?.id, user?.role);
    FirebaseService.instance.registerForPush();
    loadUnread();
  }

  Future<void> loadUnread() async {
    try {
      final res = await Api.instance.get('/notifications');
      final list = (res['data'] as List? ?? []);
      unread = list.where((n) => n is Map && n['isRead'] != true).length;
      notifyListeners();
    } catch (_) {}
  }

  void setUnread(int n) {
    unread = n;
    notifyListeners();
  }

  Future<void> signOut({bool expired = false}) async {
    await FirebaseService.instance.unregisterPush();
    if (_googleInit != null) {
      try {
        await GoogleSignIn.instance.signOut();
      } catch (_) {}
    }
    try {
      await Api.instance.post('/auth/logout');
    } catch (_) {}
    SocketService.instance.disconnect();
    await SessionStore.instance.clear();
    FirebaseService.instance.setUser(null, null);
    _setUser(null);
    unread = 0;
    notice = expired ? 'Your session ended. Please sign in again.' : null;
    notifyListeners();
  }

  void setTheme(ThemeMode m) {
    themeMode = m;
    notifyListeners();
    SessionStore.instance.saveTheme(m.name);
  }

  /// Flips between light and dark from whatever is showing now.
  void toggleTheme(BuildContext context) =>
      setTheme(Theme.of(context).brightness == Brightness.dark ? ThemeMode.light : ThemeMode.dark);
}
