import 'package:flutter/widgets.dart';
import 'package:google_sign_in_web/web_only.dart' as web;

/// Google's button. Its sign-ins arrive in AppState as authentication events.
Widget googleWebButton({required String text}) => SizedBox(
      height: 44,
      child: Center(
        child: web.renderButton(
          configuration: web.GSIButtonConfiguration(
            type: web.GSIButtonType.standard,
            theme: web.GSIButtonTheme.filledBlack,
            shape: web.GSIButtonShape.pill,
            size: web.GSIButtonSize.large,
            text: text == 'signup' ? web.GSIButtonText.signupWith : web.GSIButtonText.continueWith,
            minimumWidth: 300,
          ),
        ),
      ),
    );
