// Yatrigo car catalogue: 205 cars, YTG-001 to YTG-205, built from the fleet spec below.
// Each spec row is one variant; `units` is how many cars of that variant the fleet holds.
import { weekendRate, perDayRateForLength, fullProtectionPerDay, lateFeePerHour, depositFor, formatINR } from './pricing.mjs';

// [brand, model, variant, category, seats, fuel, gearbox, sunroof, weekdayRate, units]
export const FLEET_SPEC = [
  // Hatchbacks
  ['Maruti Suzuki', 'Alto K10', 'VXI', 'hatchback', 5, 'petrol', 'manual', false, 1176, 3],
  ['Maruti Suzuki', 'Alto K10', 'VXI CNG', 'hatchback', 5, 'CNG', 'manual', false, 1176, 2],
  ['Renault', 'Kwid', 'RXT', 'hatchback', 5, 'petrol', 'manual', false, 1176, 2],
  ['Maruti Suzuki', 'Wagon R', 'VXI', 'hatchback', 5, 'petrol', 'manual', false, 1229, 3],
  ['Maruti Suzuki', 'Wagon R', 'VXI CNG', 'hatchback', 5, 'CNG', 'manual', false, 1229, 2],
  ['Tata', 'Tiago', 'XZ', 'hatchback', 5, 'petrol', 'manual', false, 1249, 3],
  ['Tata', 'Tiago', 'XZ iCNG', 'hatchback', 5, 'CNG', 'manual', false, 1249, 2],
  ['Maruti Suzuki', 'Celerio', 'ZXI AMT', 'hatchback', 5, 'petrol', 'automatic', false, 1299, 2],
  ['Hyundai', 'Grand i10 Nios', 'Asta', 'hatchback', 5, 'petrol', 'manual', false, 1349, 3],
  ['Hyundai', 'Grand i10 Nios', 'Asta AMT', 'hatchback', 5, 'petrol', 'automatic', false, 1449, 2],
  ['Maruti Suzuki', 'Swift', 'VXI', 'hatchback', 5, 'petrol', 'manual', false, 1399, 4],
  ['Maruti Suzuki', 'Swift', 'VXI CNG', 'hatchback', 5, 'CNG', 'manual', false, 1399, 2],
  ['Maruti Suzuki', 'Swift', 'ZXI AMT', 'hatchback', 5, 'petrol', 'automatic', false, 1549, 3],
  ['Maruti Suzuki', 'Ignis', 'Zeta AMT', 'hatchback', 5, 'petrol', 'automatic', false, 1449, 2],
  ['Citroen', 'C3', 'Feel', 'hatchback', 5, 'petrol', 'manual', false, 1499, 2],
  ['Maruti Suzuki', 'Baleno', 'Delta', 'hatchback', 5, 'petrol', 'manual', false, 1549, 3],
  ['Maruti Suzuki', 'Baleno', 'Alpha AMT', 'hatchback', 5, 'petrol', 'automatic', false, 1749, 2],
  ['Toyota', 'Glanza', 'G', 'hatchback', 5, 'petrol', 'manual', false, 1599, 2],
  ['Tata', 'Altroz', 'XZ', 'hatchback', 5, 'petrol', 'manual', false, 1649, 2],
  ['Tata', 'Altroz', 'XZ Plus Diesel', 'hatchback', 5, 'diesel', 'manual', true, 1799, 2],
  ['Hyundai', 'i20', 'Asta', 'hatchback', 5, 'petrol', 'manual', true, 1699, 2],
  ['Hyundai', 'i20', 'Asta IVT', 'hatchback', 5, 'petrol', 'automatic', true, 1899, 2],
  ['MG', 'Comet EV', 'Plush', 'hatchback', 4, 'electric', 'automatic', false, 1749, 2],
  ['Tata', 'Tiago EV', 'XZ Plus', 'hatchback', 5, 'electric', 'automatic', false, 1899, 2],
  // Sedans
  ['Maruti Suzuki', 'Dzire', 'VXI', 'sedan', 5, 'petrol', 'manual', false, 1499, 4],
  ['Maruti Suzuki', 'Dzire', 'VXI CNG', 'sedan', 5, 'CNG', 'manual', false, 1499, 3],
  ['Maruti Suzuki', 'Dzire', 'ZXI AMT', 'sedan', 5, 'petrol', 'automatic', false, 1649, 2],
  ['Hyundai', 'Aura', 'SX', 'sedan', 5, 'petrol', 'manual', false, 1549, 2],
  ['Hyundai', 'Aura', 'S CNG', 'sedan', 5, 'CNG', 'manual', false, 1549, 2],
  ['Tata', 'Tigor', 'XZ Plus', 'sedan', 5, 'petrol', 'manual', false, 1549, 2],
  ['Honda', 'Amaze', 'VX', 'sedan', 5, 'petrol', 'manual', false, 1749, 2],
  ['Honda', 'Amaze', 'VX CVT', 'sedan', 5, 'petrol', 'automatic', false, 1949, 2],
  ['Tata', 'Tigor EV', 'XZ Plus', 'sedan', 5, 'electric', 'automatic', false, 2099, 2],
  ['Honda', 'City', 'V', 'sedan', 5, 'petrol', 'manual', false, 2399, 2],
  ['Honda', 'City', 'ZX CVT', 'sedan', 5, 'petrol', 'automatic', true, 2799, 2],
  ['Hyundai', 'Verna', 'SX IVT', 'sedan', 5, 'petrol', 'automatic', true, 2899, 2],
  ['Skoda', 'Slavia', 'Style AT', 'sedan', 5, 'petrol', 'automatic', true, 2999, 2],
  ['Volkswagen', 'Virtus', 'Topline AT', 'sedan', 5, 'petrol', 'automatic', true, 2999, 2],
  // Compact SUVs
  ['Tata', 'Punch', 'Adventure', 'compact SUV', 5, 'petrol', 'manual', false, 1599, 3],
  ['Tata', 'Punch', 'Accomplished AMT', 'compact SUV', 5, 'petrol', 'automatic', true, 1799, 2],
  ['Hyundai', 'Exter', 'SX', 'compact SUV', 5, 'petrol', 'manual', true, 1649, 2],
  ['Hyundai', 'Exter', 'S CNG', 'compact SUV', 5, 'CNG', 'manual', false, 1599, 2],
  ['Nissan', 'Magnite', 'XV', 'compact SUV', 5, 'petrol', 'manual', false, 1699, 2],
  ['Renault', 'Kiger', 'RXZ', 'compact SUV', 5, 'petrol', 'manual', false, 1699, 2],
  ['Maruti Suzuki', 'Fronx', 'Delta Plus', 'compact SUV', 5, 'petrol', 'manual', false, 1799, 2],
  ['Maruti Suzuki', 'Fronx', 'Alpha AT', 'compact SUV', 5, 'petrol', 'automatic', false, 2099, 2],
  ['Maruti Suzuki', 'Brezza', 'VXI', 'compact SUV', 5, 'petrol', 'manual', false, 1999, 3],
  ['Maruti Suzuki', 'Brezza', 'VXI CNG', 'compact SUV', 5, 'CNG', 'manual', false, 1999, 2],
  ['Maruti Suzuki', 'Brezza', 'ZXI Plus AT', 'compact SUV', 5, 'petrol', 'automatic', true, 2399, 2],
  ['Hyundai', 'Venue', 'SX', 'compact SUV', 5, 'petrol', 'manual', true, 2099, 2],
  ['Hyundai', 'Venue', 'SX Diesel', 'compact SUV', 5, 'diesel', 'manual', true, 2199, 2],
  ['Tata', 'Nexon', 'Creative', 'compact SUV', 5, 'petrol', 'manual', true, 2099, 2],
  ['Tata', 'Nexon', 'Fearless Diesel AMT', 'compact SUV', 5, 'diesel', 'automatic', true, 2499, 2],
  ['Kia', 'Sonet', 'HTX', 'compact SUV', 5, 'petrol', 'manual', true, 2149, 2],
  ['Kia', 'Sonet', 'HTX Diesel AT', 'compact SUV', 5, 'diesel', 'automatic', true, 2449, 2],
  ['Mahindra', 'XUV 3XO', 'AX7 AT', 'compact SUV', 5, 'petrol', 'automatic', true, 2499, 2],
  ['Tata', 'Nexon EV', 'Creative Plus', 'compact SUV', 5, 'electric', 'automatic', false, 2599, 2],
  // SUVs
  ['Hyundai', 'Creta', 'SX', 'SUV', 5, 'petrol', 'manual', true, 2799, 3],
  ['Hyundai', 'Creta', 'SX(O) Diesel AT', 'SUV', 5, 'diesel', 'automatic', true, 3299, 2],
  ['Kia', 'Seltos', 'HTX IVT', 'SUV', 5, 'petrol', 'automatic', true, 2999, 2],
  ['Kia', 'Seltos', 'HTX Diesel', 'SUV', 5, 'diesel', 'manual', true, 2999, 2],
  ['MG', 'Astor', 'Sharp CVT', 'SUV', 5, 'petrol', 'automatic', true, 2899, 2],
  ['Skoda', 'Kushaq', 'Style AT', 'SUV', 5, 'petrol', 'automatic', true, 2999, 2],
  ['Volkswagen', 'Taigun', 'Topline AT', 'SUV', 5, 'petrol', 'automatic', true, 2999, 2],
  ['Maruti Suzuki', 'Grand Vitara', 'Zeta Plus Hybrid', 'SUV', 5, 'hybrid', 'automatic', true, 3099, 2],
  ['Toyota', 'Urban Cruiser Hyryder', 'G Hybrid', 'SUV', 5, 'hybrid', 'automatic', true, 3099, 2],
  ['Mahindra', 'Thar', 'LX Hard Top Diesel', 'SUV', 4, 'diesel', 'manual', false, 3199, 2],
  ['Mahindra', 'Thar', 'LX Hard Top AT', 'SUV', 4, 'petrol', 'automatic', false, 3399, 2],
  ['MG', 'ZS EV', 'Exclusive', 'SUV', 5, 'electric', 'automatic', true, 3299, 2],
  ['Tata', 'Harrier', 'Adventure', 'SUV', 5, 'diesel', 'manual', true, 3499, 1],
  ['Mahindra', 'Thar Roxx', 'AX5L Diesel', 'SUV', 5, 'diesel', 'manual', true, 3699, 1],
  // MUVs and 7-seaters
  ['Renault', 'Triber', 'RXZ', 'MUV', 7, 'petrol', 'manual', false, 1599, 2],
  ['Maruti Suzuki', 'Ertiga', 'VXI', 'MUV', 7, 'petrol', 'manual', false, 1999, 4],
  ['Maruti Suzuki', 'Ertiga', 'VXI CNG', 'MUV', 7, 'CNG', 'manual', false, 1999, 3],
  ['Maruti Suzuki', 'Ertiga', 'ZXI AT', 'MUV', 7, 'petrol', 'automatic', false, 2299, 2],
  ['Mahindra', 'Bolero Neo', 'N10', 'MUV', 7, 'diesel', 'manual', false, 1999, 2],
  ['Toyota', 'Rumion', 'S', 'MUV', 7, 'petrol', 'manual', false, 2049, 2],
  ['Maruti Suzuki', 'XL6', 'Alpha', 'MUV', 6, 'petrol', 'manual', false, 2399, 2],
  ['Kia', 'Carens', 'Prestige', 'MUV', 7, 'petrol', 'manual', false, 2499, 2],
  ['Kia', 'Carens', 'Luxury Plus Diesel AT', 'MUV', 6, 'diesel', 'automatic', true, 2999, 2],
  ['Mahindra', 'Scorpio N', 'Z4 Diesel', 'SUV', 7, 'diesel', 'manual', false, 3299, 2],
  ['Mahindra', 'Scorpio N', 'Z8 Diesel AT', 'SUV', 7, 'diesel', 'automatic', true, 3799, 2],
  ['Mahindra', 'XUV700', 'AX5', 'SUV', 7, 'petrol', 'manual', true, 3599, 2],
  ['Mahindra', 'XUV700', 'AX7 Diesel AT', 'SUV', 7, 'diesel', 'automatic', true, 4299, 2],
  ['MG', 'Hector Plus', 'Sharp Pro Diesel', 'SUV', 7, 'diesel', 'manual', true, 3699, 1],
  ['Hyundai', 'Alcazar', 'Signature Diesel AT', 'SUV', 7, 'diesel', 'automatic', true, 3899, 1],
  ['Tata', 'Safari', 'Accomplished Diesel AT', 'SUV', 7, 'diesel', 'automatic', true, 4199, 1],
  ['Toyota', 'Innova Crysta', 'GX', 'MUV', 7, 'diesel', 'manual', false, 4499, 3],
  ['Toyota', 'Innova Crysta', 'VX 8 Seater', 'MUV', 8, 'diesel', 'manual', false, 4699, 2],
  ['Toyota', 'Innova Hycross', 'VX Hybrid', 'MUV', 7, 'hybrid', 'automatic', false, 4999, 2],
  // Luxury and premium
  ['Jeep', 'Compass', 'Limited Diesel AT', 'luxury', 5, 'diesel', 'automatic', true, 5499, 1],
  ['BYD', 'Atto 3', 'Superior', 'luxury', 5, 'electric', 'automatic', true, 5999, 1],
  ['Toyota', 'Fortuner', '4x2 Diesel AT', 'luxury', 7, 'diesel', 'automatic', false, 6999, 1],
  ['Toyota', 'Camry', 'Hybrid', 'luxury', 5, 'hybrid', 'automatic', true, 8999, 1],
  ['Hyundai', 'Ioniq 5', 'RWD', 'luxury', 5, 'electric', 'automatic', true, 9499, 1],
  ['Kia', 'Carnival', 'Limousine Plus', 'luxury', 7, 'diesel', 'automatic', true, 9999, 1],
  ['Audi', 'A4', 'Premium Plus', 'luxury', 5, 'petrol', 'automatic', true, 10999, 1],
  ['Mercedes-Benz', 'C-Class', 'C 200', 'luxury', 5, 'petrol', 'automatic', true, 11999, 1],
  ['BMW', '3 Series Gran Limousine', '330Li', 'luxury', 5, 'petrol', 'automatic', true, 11999, 1],
  ['BMW', 'X1', 'sDrive18i', 'luxury', 5, 'petrol', 'automatic', true, 12499, 1],
  ['Mercedes-Benz', 'GLA', '200', 'luxury', 5, 'petrol', 'automatic', true, 12999, 1],
  ['Volvo', 'XC40 Recharge', 'Ultimate', 'luxury', 5, 'electric', 'automatic', true, 13999, 1],
];

// ASSUMPTION: Hyderabad branches (Telugu is the default call language).
export const BRANCHES = ['Gachibowli', 'Madhapur', 'Kukatpally', 'Secunderabad', 'Shamshabad Airport'];
const COLOURS = ['white', 'silver', 'grey', 'red', 'blue', 'black'];
const YEARS = [2023, 2024, 2025];

const FUEL_KEYWORDS = {
  petrol: 'petrol',
  diesel: 'diesel',
  CNG: 'CNG cng gas',
  electric: 'electric EV ev battery',
  hybrid: 'hybrid strong-hybrid petrol-hybrid',
};

export function buildCars() {
  const cars = [];
  let n = 0;
  for (const [brand, model, variant, category, seats, fuel, gearbox, sunroof, rate, units] of FLEET_SPEC) {
    for (let u = 0; u < units; u++) {
      n++;
      const car_id = `YTG-${String(n).padStart(3, '0')}`;
      cars.push({
        car_id,
        brand,
        model,
        variant,
        car_name: `${brand} ${model} ${variant}`,
        category,
        seats,
        fuel,
        gearbox,
        sunroof,
        luxury: category === 'luxury',
        weekday_rate: rate,
        weekend_rate: weekendRate(rate),
        branch: BRANCHES[(n - 1) % BRANCHES.length],
        colour: COLOURS[(n * 7) % COLOURS.length],
        year: YEARS[n % YEARS.length],
        active: true,
      });
    }
  }
  if (cars.length !== 205) throw new Error(`fleet spec has ${cars.length} cars, expected 205`);
  return cars;
}

/** Short spoken-style description used by the CRM catalogue and the {{catalogue}} variable. */
export function slimDescription(car) {
  const parts = [
    `${car.seats} seater ${car.category}`,
    car.fuel,
    car.gearbox,
    car.sunroof ? 'sunroof' : 'no sunroof',
  ];
  if (car.luxury) parts.push('luxury');
  parts.push(`${car.weekday_rate} rupees per day`);
  return parts.join(', ');
}

/**
 * Search-optimised description. MagickVoice catalogue search only looks at Name, Category and Description,
 * so every keyword a caller might say has to be in one of those three columns.
 */
export function searchDescription(car) {
  const budget = car.weekday_rate < 2000 ? 'budget2000 under2000 budget cheap low-price economy' : 'above2000';
  const words = [
    `${car.brand} ${car.model} ${car.variant}.`,
    `${car.seats} seater (${car.seats}seater ${car.seats} seats).`,
    `${car.category} ${car.category === 'MUV' ? '7-seater family car' : ''}`.trim() + '.',
    `Fuel: ${FUEL_KEYWORDS[car.fuel] || car.fuel}.`,
    `Gearbox: ${car.gearbox === 'automatic' ? 'automatic auto AT AMT CVT gearless' : 'manual MT geared'}.`,
    car.sunroof ? 'Sunroof: yes sunroof.' : 'Sunroof: no sunroof.',
    car.luxury ? 'Luxury premium high-end car.' : '',
    `Budget: ${budget}.`,
    `Brand: ${car.brand}.`,
    `Weekday ${car.weekday_rate} rupees per day, weekend ${car.weekend_rate} rupees per day.`,
    `Branch: ${car.branch}.`,
  ];
  return words.filter(Boolean).join(' ');
}

export function searchName(car) {
  const gear = car.gearbox === 'automatic' ? 'Automatic' : 'Manual';
  const fuel = car.fuel === 'CNG' ? 'CNG' : car.fuel[0].toUpperCase() + car.fuel.slice(1);
  return `${car.car_name} (${fuel}, ${gear}, ${car.seats} Seater)`;
}

const CATEGORY_ORDER = ['hatchback', 'sedan', 'compact SUV', 'SUV', 'MUV', 'luxury'];
const BRANDS = [...new Set(FLEET_SPEC.map(r => r[0]))].sort((a, b) => b.length - a.length);

/**
 * Build a full car record from a CSV row. Works with every CSV this project produces:
 * the slim CRM file (car_id, car_name, category, description), the CRM export (adds weekday_rate,
 * branch, active) and the catalogue-search file (keyword-stuffed name/category, standard_rate_inr_per_day).
 * Seats, fuel, gearbox, sunroof and price are read from the text when there is no column for them.
 */
export function carFromRow(row, existing = {}) {
  const car = { active: true, ...existing, car_id: row.car_id };
  const name = String(row.car_name || existing.car_name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const rawCategory = String(row.category || existing.category || '').toLowerCase();
  const desc = String(row.description || existing.description || '');
  const text = `${row.car_name || ''} ${rawCategory} ${desc}`.toLowerCase();

  if (name) car.car_name = name;
  const cat = ['compact suv', 'hatchback', 'sedan', 'luxury', 'muv', 'suv'].find(c => rawCategory.includes(c));
  car.category = cat ? CATEGORY_ORDER.find(c => c.toLowerCase() === cat) : (row.category || existing.category || 'other');

  const seats = text.match(/(\d)\s*-?\s*seater/);
  if (seats) car.seats = Number(seats[1]);
  const fuels = [['electric', /\belectric\b|\bev\b/], ['hybrid', /\bhybrid\b/], ['CNG', /\bcng\b/], ['diesel', /\bdiesel\b/], ['petrol', /\bpetrol\b/]]
    .map(([f, re]) => [f, desc.toLowerCase().search(re)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
  if (fuels.length) car.fuel = fuels[0][0];
  if (/\bautomatic\b|\bamt\b|\bcvt\b|\bivt\b/.test(text)) car.gearbox = 'automatic';
  else if (/\bmanual\b/.test(text)) car.gearbox = 'manual';
  if (/no sunroof/.test(text)) car.sunroof = false; else if (/sunroof/.test(text)) car.sunroof = true;
  car.luxury = car.category === 'luxury';

  const rate = Number(String(row.weekday_rate || row.standard_rate_inr_per_day || row.price || '').replace(/[,₹\s]/g, ''))
    || Number((desc.match(/(\d[\d,]*)\s*rupees per day/i)?.[1] || '').replace(/,/g, ''));
  if (rate > 0) { car.weekday_rate = Math.round(rate); car.weekend_rate = weekendRate(car.weekday_rate); }

  const brand = BRANDS.find(b => car.car_name?.toLowerCase().startsWith(b.toLowerCase()));
  if (brand) { car.brand = brand; car.model = car.car_name.slice(brand.length).trim(); }
  if (row.branch) car.branch = row.branch;
  if (row.active) car.active = !/^(false|0|no|inactive)$/i.test(row.active);

  // Keep the short spoken description; replace the long keyword text of the search CSV.
  car.description = desc && !/\bFuel:|\bGearbox:/.test(desc) ? desc
    : car.seats && car.fuel && car.gearbox && car.weekday_rate ? slimDescription({ sunroof: false, ...car }) : desc;
  return car;
}

/** How well a car fits free-text interest like "7 seater diesel automatic under 2000". */
export function interestScore(car, interest) {
  const q = String(interest || '').toLowerCase();
  if (!q.trim()) return 0;
  let score = 0;
  const seats = q.match(/(\d)\s*-?\s*seat/);
  if (seats) score += Number(seats[1]) === car.seats ? 4 : -2;
  if (/(under|below|less than|within)\s*(rs\.?|₹)?\s*2,?000|under2000|budget2000|budget|cheap/.test(q)) score += car.weekday_rate < 2000 ? 2 : -1;
  if (/automatic|\bauto\b|\bamt\b|\bcvt\b|gearless/.test(q)) score += car.gearbox === 'automatic' ? 2 : -1;
  if (/manual/.test(q)) score += car.gearbox === 'manual' ? 2 : -1;
  for (const fuel of ['petrol', 'diesel', 'cng', 'electric', 'ev', 'hybrid']) {
    if (new RegExp(`\\b${fuel}\\b`).test(q)) score += String(car.fuel || '').toLowerCase() === (fuel === 'ev' ? 'electric' : fuel) ? 2 : -1;
  }
  if (/sunroof/.test(q) && car.sunroof) score += 1;
  if (/luxury|premium/.test(q) && car.luxury) score += 2;
  const hay = `${car.category} ${car.car_name || ''}`.toLowerCase();
  for (const w of q.split(/[^a-z0-9]+/).filter(w => w.length > 2)) if (hay.includes(w)) score += 1;
  return score;
}

/**
 * Pick at most `maxRows` catalogue lines for one call: active cars only, one line per identical
 * car (same name and description), best matches for the lead's interest first, then an even spread
 * across categories and price points. Returned in car-ID order.
 */
export function selectCatalogue(cars, { maxRows = 50, interest = '' } = {}) {
  const seen = new Set();
  const unique = cars.filter(c => {
    if (c.active === false) return false;
    const key = `${c.car_name}|${c.description || slimDescription(c)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!maxRows || unique.length <= maxRows) return unique;
  // Position of each car within its category by price, for a round-robin spread.
  const byCat = new Map();
  for (const c of [...unique].sort((a, b) => (a.weekday_rate || 0) - (b.weekday_rate || 0))) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c);
  }
  const rank = new Map();
  for (const list of byCat.values()) list.forEach((c, i) => rank.set(c.car_id, i / list.length));
  const catIdx = c => { const i = CATEGORY_ORDER.indexOf(c.category); return i < 0 ? CATEGORY_ORDER.length : i; };
  return unique
    .map(c => ({ c, s: interestScore(c, interest) }))
    .sort((a, b) => b.s - a.s || rank.get(a.c.car_id) - rank.get(b.c.car_id) || catIdx(a.c) - catIdx(b.c))
    .slice(0, maxRows)
    .map(x => x.c)
    .sort((a, b) => a.car_id.localeCompare(b.car_id));
}

/** One line per active car: "car_id | car_name | category | description". */
export function catalogueVariable(cars) {
  return cars
    .filter(c => c.active !== false)
    .map(c => `${c.car_id} | ${c.car_name} | ${c.category} | ${c.description || slimDescription(c)}`)
    .join('\n');
}

export function rateTableLine(car) {
  const lengths = [[1, '1 to 3 days'], [4, '4 to 5 days'], [6, '6 to 8 days'], [9, '9 days'], [10, '10 to 29 days'], [30, '30 days or more']];
  const wk = lengths.map(([d, l]) => `${l} ${formatINR(perDayRateForLength(car.weekday_rate, d))}`).join('; ');
  const we = lengths.map(([d, l]) => `${l} ${formatINR(perDayRateForLength(car.weekend_rate, d))}`).join('; ');
  const dep = depositFor(car);
  return [
    `${car.car_id} ${car.car_name} (${car.seats} seater ${car.category}, ${car.fuel}, ${car.gearbox}).`,
    `Weekday (Mon-Thu) per-day rate by booking length: ${wk}.`,
    `Weekend (Fri-Sun) per-day rate by booking length: ${we}.`,
    `Deposit ${formatINR(dep.amount)}${dep.zeroDepositAvailable ? ', zero-deposit option available' : ', zero-deposit option NOT available'}.`,
    `Full Protection (proposed) ${fullProtectionPerDay(car.weekday_rate)} per day.`,
    `Late return ${lateFeePerHour(car.seats)} per hour.`,
  ].join(' ');
}

// --- CSV helpers ---------------------------------------------------------------

export function toCSV(rows, columns) {
  const esc = v => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.join(','), ...rows.map(r => columns.map(c => esc(r[c])).join(','))].join('\n') + '\n';
}

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(f => f !== '')) rows.push(row);
  if (!rows.length) return [];
  const header = rows[0].map(h => h.trim().replace(/^﻿/, ''));
  return rows.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}
