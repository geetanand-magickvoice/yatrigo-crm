// Yatrigo pricing and policy engine.
// Single source of truth for the knowledge base, the catalogue, the CRM quote tool and the tests.
// Facts marked ASSUMPTION are not in the original brief and should be checked by the business.

export const WEEKDAY_START_RATE = 1176; // Mon–Thu, per 24 hours, cheapest car
export const WEEKEND_START_RATE = 1576; // Fri–Sun, per 24 hours, cheapest car
// Weekend rate = weekday rate x 1.34 (1176 x 1.34 = 1575.8 -> 1576). ASSUMPTION: the same ratio for every car.
export const WEEKEND_MULTIPLIER = 1.34;

export const DURATION_TIERS = [
  { min: 1, max: 3, discount: 0, label: 'no duration discount' },
  { min: 4, max: 5, discount: 0.10, label: '10% off' },
  { min: 6, max: 8, discount: 0.15, label: '15% off' },
  { min: 9, max: 9, discount: 0.18, label: '18% off' },
  { min: 10, max: 29, discount: 3 / 13, label: 'pay for 10 days, get 3 free (23.1% off)' },
  { min: 30, max: Infinity, discount: 12 / 42, label: 'pay for 30 days, get 12 free (28.6% off)' },
];

export const FIRST_BOOKING_DISCOUNT = 200;
export const WEEKDAY_FLAT_DISCOUNTS = [500, 1000, 1500];
export const WEEKEND_DELIVERY_RANGE = [300, 1000];

export const PROTECTION_PLANS = {
  basic: { name: 'Basic Protection', price: 0, perDay: false, cover: 'included; your liability is capped at 50,000 rupees' },
  scratch: { name: 'Scratches & Damage Pass', price: 199, perDay: false, cover: 'covers up to 5,000 rupees of damage' },
  plus: { name: 'Scratches & Damage Pass Plus', price: 299, perDay: false, cover: 'covers up to 10,000 rupees of damage' },
  full: { name: 'Full Protection (proposed)', price: null, perDay: true, cover: 'price per day depends on the car price band' },
};
// ASSUMPTION: the passes are charged once per booking, not per day.

// Full Protection (proposed) per-day price by car weekday price band. ASSUMPTION: band edges.
export const FULL_PROTECTION_BANDS = [
  { maxRate: 1999, perDay: 149, label: 'weekday rate under 2,000' },
  { maxRate: 3499, perDay: 199, label: 'weekday rate 2,000 to 3,499' },
  { maxRate: 5999, perDay: 249, label: 'weekday rate 3,500 to 5,999' },
  { maxRate: Infinity, perDay: 349, label: 'weekday rate 6,000 and above' },
];

export const STANDARD_DEPOSIT = 5000;
export const INNOVA_CRYSTA_DEPOSIT = 10000;

export function durationTier(days) {
  if (!Number.isInteger(days) || days < 1) throw new Error('days must be a whole number of 1 or more');
  return DURATION_TIERS.find(t => days >= t.min && days <= t.max);
}

export function weekendRate(weekdayRate) {
  return Math.round(weekdayRate * WEEKEND_MULTIPLIER);
}

/** Per-day rate after the duration discount, for a booking of `days` days. */
export function perDayRateForLength(baseRate, days) {
  return Math.round(baseRate * (1 - durationTier(days).discount));
}

export function fullProtectionPerDay(weekdayRate) {
  return FULL_PROTECTION_BANDS.find(b => weekdayRate <= b.maxRate).perDay;
}

export function lateFeePerHour(seats) {
  return seats >= 6 ? 400 : 200;
}

export function isInnovaCrysta(car) {
  return /innova\s+crysta/i.test(car.model ? `${car.brand} ${car.model}` : car.car_name || '');
}

export function depositFor(car) {
  return isInnovaCrysta(car)
    ? { amount: INNOVA_CRYSTA_DEPOSIT, zeroDepositAvailable: false }
    : { amount: STANDARD_DEPOSIT, zeroDepositAvailable: true };
}

export function cancellationRefundPercent(hoursBeforePickup) {
  if (hoursBeforePickup >= 12) return 100;
  if (hoursBeforePickup >= 6) return 50;
  return 25;
}

/** Fri, Sat, Sun are weekend days. `date` is a YYYY-MM-DD string or Date (read as UTC calendar day). */
export function isWeekendDay(date) {
  const d = typeof date === 'string' ? new Date(`${date}T00:00:00Z`) : date;
  const day = d.getUTCDay();
  return day === 5 || day === 6 || day === 0;
}

function addDays(isoDate, n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Price a booking.
 * @param {object} p
 * @param {object} p.car            needs weekday_rate (or standard_rate_inr_per_day), seats, brand/model or car_name
 * @param {string} p.pickupDate     YYYY-MM-DD; each 24-hour block is charged at the rate of the day it starts on
 * @param {number} p.days           number of 24-hour blocks
 * @param {boolean} [p.firstBooking]
 * @param {number} [p.weekdayFlat]  0, 500, 1000 or 1500
 * @param {'basic'|'scratch'|'plus'|'full'} [p.protection]
 * @param {boolean} [p.delivery]    door delivery requested
 * @param {number} [p.weekendDeliveryFee] 300–1000, required when delivery starts on a weekend day
 * @param {boolean} [p.zeroDeposit]
 */
export function quote(p) {
  const { car, pickupDate, days } = p;
  const weekday = car.weekday_rate ?? car.standard_rate_inr_per_day;
  if (!weekday) throw new Error('car has no weekday rate');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate || '')) throw new Error('pickupDate must be YYYY-MM-DD');
  const tier = durationTier(days);
  const weekend = car.weekend_rate ?? weekendRate(weekday);
  const notes = [];

  const blocks = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(pickupDate, i);
    const we = isWeekendDay(date);
    blocks.push({ date, weekend: we, rate: we ? weekend : weekday });
  }
  const rentalBeforeDiscounts = blocks.reduce((s, b) => s + b.rate, 0);
  const durationDiscount = Math.round(rentalBeforeDiscounts * tier.discount);

  // Offers.
  let firstBookingDiscount = p.firstBooking ? FIRST_BOOKING_DISCOUNT : 0;
  let weekdayFlatDiscount = 0;
  if (p.weekdayFlat) {
    if (!WEEKDAY_FLAT_DISCOUNTS.includes(p.weekdayFlat)) throw new Error('weekdayFlat must be 500, 1000 or 1500');
    const allWeekdays = blocks.every(b => !b.weekend);
    if (days > 3) notes.push('Weekday flat discount is only for 1 to 3 day bookings and never combines with a duration discount; not applied.');
    else if (!allWeekdays) notes.push('Weekday flat discount needs every booked day to be Monday to Thursday; not applied.');
    else weekdayFlatDiscount = p.weekdayFlat;
  }
  // ASSUMPTION: the weekday flat discount and the first-booking 200 off do not stack; the larger one wins.
  if (weekdayFlatDiscount && firstBookingDiscount) {
    notes.push('Weekday flat discount and first-booking discount do not combine; the larger one is applied.');
    if (weekdayFlatDiscount >= firstBookingDiscount) firstBookingDiscount = 0;
    else weekdayFlatDiscount = 0;
  }

  // Protection.
  const protectionKey = p.protection || 'basic';
  const plan = PROTECTION_PLANS[protectionKey];
  if (!plan) throw new Error('unknown protection plan');
  const protection = protectionKey === 'full' ? fullProtectionPerDay(weekday) * days : plan.price;

  // Delivery: free on weekdays, 300–1000 on weekends (by distance).
  let delivery = 0;
  if (p.delivery && blocks[0].weekend) {
    const fee = p.weekendDeliveryFee ?? WEEKEND_DELIVERY_RANGE[0];
    if (fee < WEEKEND_DELIVERY_RANGE[0] || fee > WEEKEND_DELIVERY_RANGE[1]) throw new Error('weekend delivery fee must be 300 to 1000');
    delivery = fee;
  }

  const rental = Math.max(0, rentalBeforeDiscounts - durationDiscount - firstBookingDiscount - weekdayFlatDiscount);
  const deposit = depositFor(car);
  let depositDue = deposit.amount;
  if (p.zeroDeposit) {
    if (deposit.zeroDepositAvailable) depositDue = 0;
    else notes.push('Innova Crysta needs a 10,000 rupee deposit; the zero-deposit option is not available.');
  }

  return {
    car_id: car.car_id,
    days,
    tier: tier.label,
    blocks,
    rentalBeforeDiscounts,
    durationDiscount,
    firstBookingDiscount,
    weekdayFlatDiscount,
    rental,
    protectionPlan: plan.name,
    protection,
    delivery,
    total: rental + protection + delivery,
    refundableDeposit: depositDue,
    lateFeePerHour: lateFeePerHour(car.seats ?? 5),
    notes,
  };
}

/** Indian-style digit grouping: 123456 -> "1,23,456". */
export function formatINR(n) {
  const s = String(Math.round(n));
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function below1000(n) {
  const parts = [];
  if (n >= 100) { parts.push(`${ONES[Math.floor(n / 100)]} hundred`); n %= 100; }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '')); }
  else if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}

/** Number as English words in the Indian system (lakh, crore), for text-to-speech. */
export function toIndianWords(n) {
  n = Math.round(n);
  if (n === 0) return 'zero';
  const parts = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${below1000(crore)} crore`);
  if (lakh) parts.push(`${below1000(lakh)} lakh`);
  if (thousand) parts.push(`${below1000(thousand)} thousand`);
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}
