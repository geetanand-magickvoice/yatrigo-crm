import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  durationTier, weekendRate, perDayRateForLength, quote, fullProtectionPerDay, lateFeePerHour,
  depositFor, cancellationRefundPercent, isWeekendDay, formatINR, toIndianWords,
} from '../lib/pricing.mjs';

const swift = { car_id: 'YTG-X', car_name: 'Maruti Suzuki Swift VXI', brand: 'Maruti Suzuki', model: 'Swift', weekday_rate: 1176, seats: 5 };
const crysta = { car_id: 'YTG-Y', brand: 'Toyota', model: 'Innova Crysta', weekday_rate: 4499, seats: 7 };

test('weekend starting rate matches the brief', () => {
  assert.equal(weekendRate(1176), 1576);
});

test('duration tiers', () => {
  assert.equal(durationTier(3).discount, 0);
  assert.equal(durationTier(4).discount, 0.10);
  assert.equal(durationTier(5).discount, 0.10);
  assert.equal(durationTier(8).discount, 0.15);
  assert.equal(durationTier(9).discount, 0.18);
  assert.equal(durationTier(10).discount.toFixed(3), '0.231');
  assert.equal(durationTier(29).discount.toFixed(3), '0.231');
  assert.equal(durationTier(30).discount.toFixed(3), '0.286');
  assert.throws(() => durationTier(0));
});

test('per-day rate by length', () => {
  assert.equal(perDayRateForLength(1176, 4), 1058);
  assert.equal(perDayRateForLength(1176, 30), 840);
});

test('weekday/weekend split: Fri, Sat, Sun are weekend', () => {
  assert.equal(isWeekendDay('2026-12-24'), false); // Thursday
  assert.equal(isWeekendDay('2026-12-25'), true); // Friday
  assert.equal(isWeekendDay('2026-12-27'), true); // Sunday
  assert.equal(isWeekendDay('2026-12-28'), false); // Monday
});

test('quote mixes weekday and weekend days and applies the duration discount', () => {
  const q = quote({ car: swift, pickupDate: '2026-12-24', days: 4 }); // Thu + Fri Sat Sun
  assert.equal(q.rentalBeforeDiscounts, 1176 + 3 * 1576);
  assert.equal(q.durationDiscount, Math.round((1176 + 3 * 1576) * 0.10));
  assert.equal(q.total, q.rental);
});

test('first booking stacks with duration discount', () => {
  const q = quote({ car: swift, pickupDate: '2026-12-28', days: 4, firstBooking: true });
  assert.equal(q.firstBookingDiscount, 200);
  assert.ok(q.durationDiscount > 0);
  assert.equal(q.rental, 4 * 1176 - Math.round(4 * 1176 * 0.1) - 200);
});

test('weekday flat discount only for 1–3 all-weekday bookings', () => {
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 3, weekdayFlat: 500 }).weekdayFlatDiscount, 500);
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 4, weekdayFlat: 500 }).weekdayFlatDiscount, 0);
  assert.equal(quote({ car: swift, pickupDate: '2026-12-24', days: 2, weekdayFlat: 500 }).weekdayFlatDiscount, 0);
  assert.throws(() => quote({ car: swift, pickupDate: '2026-12-28', days: 2, weekdayFlat: 700 }));
});

test('weekday flat and first booking do not stack; larger wins', () => {
  const q = quote({ car: swift, pickupDate: '2026-12-28', days: 2, weekdayFlat: 500, firstBooking: true });
  assert.equal(q.weekdayFlatDiscount, 500);
  assert.equal(q.firstBookingDiscount, 0);
});

test('delivery is free on weekdays and 300–1000 on weekends', () => {
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 1, delivery: true }).delivery, 0);
  assert.equal(quote({ car: swift, pickupDate: '2026-12-26', days: 1, delivery: true, weekendDeliveryFee: 600 }).delivery, 600);
  assert.throws(() => quote({ car: swift, pickupDate: '2026-12-26', days: 1, delivery: true, weekendDeliveryFee: 1200 }));
});

test('protection, deposit, late fees, cancellation', () => {
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 2, protection: 'scratch' }).protection, 199);
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 2, protection: 'plus' }).protection, 299);
  assert.equal(quote({ car: swift, pickupDate: '2026-12-28', days: 2, protection: 'full' }).protection, 2 * 149);
  assert.deepEqual([1999, 2000, 3500, 6000].map(fullProtectionPerDay), [149, 199, 249, 349]);
  assert.equal(lateFeePerHour(5), 200);
  assert.equal(lateFeePerHour(7), 400);
  assert.deepEqual(depositFor(swift), { amount: 5000, zeroDepositAvailable: true });
  assert.deepEqual(depositFor(crysta), { amount: 10000, zeroDepositAvailable: false });
  const q = quote({ car: crysta, pickupDate: '2026-12-28', days: 1, zeroDeposit: true });
  assert.equal(q.refundableDeposit, 10000);
  assert.deepEqual([12, 11.9, 6, 5.9].map(cancellationRefundPercent), [100, 50, 50, 25]);
});

test('Indian number formatting for TTS', () => {
  assert.equal(formatINR(123456), '1,23,456');
  assert.equal(toIndianWords(1176), 'one thousand one hundred seventy six');
  assert.equal(toIndianWords(120000), 'one lakh twenty thousand');
  assert.equal(toIndianWords(10000000), 'one crore');
});
