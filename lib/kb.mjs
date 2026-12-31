// Yatrigo knowledge base: 34 chunks, each starting with "[KB-NN]" so the document splitter can cut on "[KB-".
// KB-01..KB-18 are policies; KB-19..KB-34 hold the per-car rate tables keyed by car ID.
import {
  WEEKDAY_START_RATE, WEEKEND_START_RATE, FIRST_BOOKING_DISCOUNT, FULL_PROTECTION_BANDS,
  perDayRateForLength, formatINR, quote,
} from './pricing.mjs';
import { rateTableLine } from './catalogue.mjs';

const R = n => `Rs. ${formatINR(n)}`;

export function buildKB(cars) {
  const chunks = [];
  const add = (title, body) => chunks.push({ id: `KB-${String(chunks.length + 1).padStart(2, '0')}`, title, body: body.trim() });

  add('About Yatrigo and how bookings work', `
Yatrigo is a self-drive car rental brand. Customers drive the car themselves; there is no driver.
The voice assistant Samar answers questions, suggests cars and collects booking details (name, phone, pickup date and time, number of days, car or car type, pickup branch or delivery address).
Samar never confirms a booking. The Yatrigo team checks availability, verifies documents and calls the customer back to confirm the booking and take payment.
Prices quoted on a call are estimates from the catalogue and this document; the final amount is confirmed by the team.`);

  add('Pricing basics', `
All rental prices are per 24 hours, counted from the pickup time.
Weekdays are Monday to Thursday. Weekends are Friday, Saturday and Sunday.
Weekday prices start at ${R(WEEKDAY_START_RATE)} per day and weekend prices start at ${R(WEEKEND_START_RATE)} per day for the most affordable car.
Each 24-hour block is charged at the weekday or weekend rate of the day on which that block starts.
Every car's own weekday and weekend rate is in the catalogue and in the rate tables KB-19 to KB-34.`);

  add('Duration discounts', `
Longer bookings get a lower per-day price. The discount is applied to the rental amount:
1 to 3 days: no duration discount.
4 to 5 days: 10% off.
6 to 8 days: 15% off.
9 days: 18% off.
10 to 29 days: pay for 10 days and get 3 days free, which works out to 23.1% off.
30 days or more: pay for 30 days and get 12 days free, which works out to 28.6% off.
The discount is applied automatically; the customer does not need a code.`);

  const ex = quote({ car: { car_id: 'EXAMPLE', weekday_rate: WEEKDAY_START_RATE, seats: 5, car_name: 'example' }, pickupDate: '2026-01-05', days: 4 });
  add('Duration discount worked examples', `
For a car with a weekday rate of ${R(WEEKDAY_START_RATE)} per day:
1 to 3 days: ${R(perDayRateForLength(WEEKDAY_START_RATE, 1))} per day.
4 to 5 days: ${R(perDayRateForLength(WEEKDAY_START_RATE, 4))} per day.
6 to 8 days: ${R(perDayRateForLength(WEEKDAY_START_RATE, 6))} per day.
9 days: ${R(perDayRateForLength(WEEKDAY_START_RATE, 9))} per day.
10 to 29 days: ${R(perDayRateForLength(WEEKDAY_START_RATE, 10))} per day.
30 days or more: ${R(perDayRateForLength(WEEKDAY_START_RATE, 30))} per day.
Example: 4 weekdays (Monday to Thursday) cost ${R(ex.rentalBeforeDiscounts)} before the discount, minus 10% (${R(ex.durationDiscount)}), which is ${R(ex.rental)}.
If a booking mixes weekdays and weekend days, add the weekday and weekend day rates first, then apply the duration discount.`);

  add('Withdrawn offers', `
The old "book 4 days, get 1 day free" offer has been withdrawn and must not be offered or promised.
If a customer mentions it, explain politely that it has been replaced by the duration discounts in KB-03, which give 10% off for 4 to 5 days and more for longer bookings.`);

  add('First booking offer', `
New customers get ${R(FIRST_BOOKING_DISCOUNT)} off their first Yatrigo booking.
The first booking discount stacks with the duration discounts (KB-03).
It applies once per customer and is checked by the team using the customer's phone number.`);

  add('Weekday flat discounts', `
Short weekday bookings can get a flat discount of ${R(500)}, ${R(1000)} or ${R(1500)}, depending on the active campaign.
Conditions: only for bookings of 1 to 3 days, and only when every booked day is a weekday (Monday to Thursday).
A weekday flat discount is never combined with a duration discount.`);

  add('How offers combine', `
Duration discount plus first booking offer: allowed.
Weekday flat discount plus duration discount: never allowed (the flat discount is only for 1 to 3 days, which have no duration discount).
Weekday flat discount plus first booking offer: not combined; the team applies the bigger of the two.
Withdrawn offers (KB-05) are never applied.
Samar may mention offers that fit the customer's dates, but the team confirms the final price.`);

  add('Delivery and pickup', `
Customers can pick up the car at a Yatrigo branch or ask for delivery.
Branches: Gachibowli, Madhapur, Kukatpally, Secunderabad and Shamshabad Airport (Hyderabad).
Branch delivery on weekdays (Monday to Thursday) is free.
Weekend delivery (Friday to Sunday) costs ${R(300)} to ${R(1000)} depending on distance; the team confirms the exact fee.`);

  add('Protection plans', `
Basic Protection is included in every booking. With Basic Protection the customer's liability for damage is capped at ${R(50000)}.
Scratches & Damage Pass: ${R(199)} per booking. Covers damage up to ${R(5000)}.
Scratches & Damage Pass Plus: ${R(299)} per booking. Covers damage up to ${R(10000)}.
Damage above the covered amount is charged up to the Basic Protection liability cap.`);

  add('Full Protection (proposed)', `
Full Protection is a proposed per-day plan. Its price depends on the car's weekday rate:
${FULL_PROTECTION_BANDS.map(b => `${b.label}: ${R(b.perDay)} per day.`).join('\n')}
The per-car Full Protection price is listed in the rate tables KB-19 to KB-34.
Because it is still proposed, Samar should say the team will confirm whether Full Protection is available for the booking.`);

  add('Security deposit', `
A refundable security deposit of ${R(5000)} is collected at pickup.
A zero-deposit option is available for most cars.
Toyota Innova Crysta needs a ${R(10000)} deposit and has no zero-deposit option.
The deposit is refunded after the car is returned and checked.`);

  add('Late return fees', `
Cars must be returned by the end of the last 24-hour block.
Late return costs ${R(200)} per hour for 5-seater cars and ${R(400)} per hour for 6, 7 and 8 seater cars.
Customers who want more time should call Yatrigo before the return time to extend the booking.`);

  add('Cancellation and refunds', `
Refunds depend on how long before the pickup time the booking is cancelled:
12 hours or more before pickup: 100% refund.
6 to 12 hours before pickup: 50% refund.
Less than 6 hours before pickup: 25% refund.
Refunds go back to the original payment method.`);

  add('Documents and eligibility', `
The driver needs a valid Indian driving licence (or an International Driving Permit with a passport) and a government photo ID such as Aadhaar.
The team verifies documents before confirming a booking.
Only the verified customer may drive the car.`);

  add('Fuel, tolls and roadside help', `
The car is handed over with a fuel level noted at pickup and should be returned at the same level; any shortfall is charged at actual cost.
Electric cars should be returned with at least the same battery percentage.
Tolls, parking, traffic fines and challans during the rental are paid by the customer.
For a breakdown or accident, the customer should call the Yatrigo helpline; roadside assistance is available.`);

  add('Catalogue search keywords', `
The car catalogue can be searched by name, category and description. Useful keywords:
Fuel: petrol, diesel, CNG, electric (EV), hybrid.
Gearbox: manual, automatic (auto, AT, AMT, CVT).
Seats: 4 seater, 5 seater, 6 seater, 7 seater, 8 seater (also written 5seater, 7seater).
Features: sunroof, no sunroof, luxury, premium.
Body type: hatchback, sedan, compact SUV, SUV, MUV, luxury.
Brands: Maruti Suzuki, Hyundai, Tata, Mahindra, Kia, Toyota, Honda, MG, Skoda, Volkswagen, Renault, Nissan, Citroen, Jeep, BYD, Audi, BMW, Mercedes-Benz, Volvo.
Budget: budget2000 or under2000 for cars under ${R(2000)} per weekday; above2000 for the rest.
Combine keywords for better results, for example "7 seater diesel automatic" or "automatic under2000".`);

  add('How to read the rate tables', `
KB-19 to KB-34 list every car by car ID (YTG-001 to YTG-205).
For each car they give the per-day rate at every booking length (1 to 3, 4 to 5, 6 to 8, 9, 10 to 29 and 30 or more days), first for weekdays and then for weekends, already including the duration discount.
They also give the deposit, the proposed Full Protection price per day and the late return fee per hour.
To estimate a booking: pick the per-day rate for the booking length, multiply by the number of weekday and weekend days, then subtract the first booking offer if it applies.`);

  // KB-19..KB-34: 16 rate-table chunks.
  const per = Math.ceil(cars.length / 16);
  for (let i = 0; i < 16; i++) {
    const slice = cars.slice(i * per, (i + 1) * per);
    if (!slice.length) break;
    add(`Rate table ${slice[0].car_id} to ${slice.at(-1).car_id}`, slice.map(rateTableLine).join('\n'));
  }
  if (chunks.length !== 34) throw new Error(`KB has ${chunks.length} chunks, expected 34`);
  return chunks;
}

export function kbToText(chunks) {
  return chunks.map(c => `[${c.id}] ${c.title}\n${c.body}`).join('\n\n') + '\n';
}
