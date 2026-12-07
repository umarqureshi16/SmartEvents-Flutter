import 'package:flutter_test/flutter_test.dart';
import 'package:smartevents/core/format.dart';

void main() {
  test('shows dollars until the server rates and the country are known', () {
    Money.setCountry('PK');
    expect(Money.currency, 'USD');
    expect(money(120), '\$ 120');
  });

  test('converts stored dollars to the user\'s currency and back', () {
    Money.loadRates({
      'rates': {'USD': 1, 'PKR': 280},
      'countries': {'PK': {'currency': 'PKR'}},
    });
    Money.setCountry('PK');
    expect(Money.currency, 'PKR');
    expect(money(4500), 'Rs 1,260,000');
    expect(Money.toBase(1260000), 4500);
    expect(Money.step, 10000);
    Money.setCountry('US');
    expect(money(10), '\$ 10');
    Money.setCountry(null);
    expect(Money.currency, 'PKR');
  });

  test('a typed price comes back exactly at any rate (no Rs 299,999 for 300,000)', () {
    Money.loadRates({
      'rates': {'USD': 1, 'PKR': 276.42},
      'countries': {'PK': {'currency': 'PKR'}},
    });
    Money.setCountry('PK');
    for (final n in [300000, 85000, 1250, 999999]) {
      expect(Money.fromBase(Money.toBase(n)), n);
    }
  });
}
