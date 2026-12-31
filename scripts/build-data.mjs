// Regenerates every data file from lib/: run `npm run build:data`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCars, slimDescription, searchDescription, searchName, catalogueVariable, toCSV } from '../lib/catalogue.mjs';
import { buildKB, kbToText } from '../lib/kb.mjs';
import { textToPdf } from '../lib/pdf.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');
const kbDir = join(root, 'kb');
mkdirSync(dataDir, { recursive: true });
mkdirSync(kbDir, { recursive: true });

const cars = buildCars().map(c => ({ ...c, description: slimDescription(c) }));

// Full catalogue (seed for the CRM).
writeFileSync(join(dataDir, 'cars.json'), JSON.stringify(cars, null, 2) + '\n');

// MagickVoice catalogue search upload: Name->car_name, Category->category, Description->description, Price->standard_rate_inr_per_day.
writeFileSync(join(dataDir, 'catalogue_search.csv'), toCSV(
  cars.map(c => ({
    car_id: c.car_id,
    car_name: searchName(c),
    category: `${c.category} ${c.seats} seater ${c.fuel} ${c.gearbox}${c.sunroof ? ' sunroof' : ''}${c.luxury ? ' luxury' : ''}`,
    description: searchDescription(c),
    standard_rate_inr_per_day: c.weekday_rate,
  })),
  ['car_id', 'car_name', 'category', 'description', 'standard_rate_inr_per_day'],
));

// Slim CRM version (4 columns).
writeFileSync(join(dataDir, 'catalogue_crm.csv'), toCSV(cars, ['car_id', 'car_name', 'category', 'description']));

// {{catalogue}} variable / static block for the v3 scripts.
const catalogue = catalogueVariable(cars);
writeFileSync(join(dataDir, 'catalogue_variable.txt'), catalogue + '\n');

// Knowledge base: text + PDF.
const kb = buildKB(cars);
const kbText = kbToText(kb);
writeFileSync(join(kbDir, 'yatrigo_kb.txt'), kbText);
writeFileSync(join(kbDir, 'yatrigo_kb.pdf'), textToPdf(kbText, { title: 'Yatrigo pricing and policy knowledge base' }));

console.log(`cars: ${cars.length}`);
console.log(`catalogue variable: ${catalogue.length} characters (~${Math.round(catalogue.length / 3.5)} tokens)`);
console.log(`kb chunks: ${kb.length}, ${kbText.length} characters`);

// Inbound agent prompt with the car list built in (no per-call variables on inbound calls).
const { buildInboundPrompt } = await import('./build-inbound-prompt.mjs');
const inbound = buildInboundPrompt({ maxRows: 0 });
writeFileSync(join(root, 'agents', 'samar_inbound_static.md'), inbound.text);
console.log(`inbound static prompt: ${inbound.rows} cars, ${inbound.chars} characters`);
