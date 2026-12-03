import 'package:flutter_test/flutter_test.dart';
import 'package:smartevents/screens/more/admin_console.dart';

void main() {
  test('hide and delete need a reason of 5+ characters, restore does not', () {
    expect(AdminRules.reason('hide', 'bad'), 'Give a reason of at least 5 characters; the owner sees it.');
    expect(AdminRules.reason('delete', '  spam link  '), isNull);
    expect(AdminRules.reason('restore', ''), isNull);
  });

  test('announcement rules match the server messages', () {
    expect(AdminRules.announcement('Hi', 'Hello all', 'all'), 'Title must be 3 to 120 characters.');
    expect(AdminRules.announcement('Hello', 'Hey', 'all'), 'Message must be 5 to 1000 characters.');
    expect(AdminRules.announcement('Hello', 'Hello all', 'vip'), 'Audience must be all, customer, provider or admin.');
    expect(AdminRules.announcement('Maintenance', 'Back at 10 pm tonight.', 'provider'), isNull);
  });
}
