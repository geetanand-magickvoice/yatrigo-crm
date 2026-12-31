// Builds agents/samar_inbound_static.md: the inbound v3 prompt with no per-call variables and the car list
// built in, for a phone number that callers dial directly (nothing fills {{...}} before an inbound call).
// Run by `npm run build:data`, or on its own with `node scripts/build-inbound-prompt.mjs [maxRows]`.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCars, slimDescription, selectCatalogue, catalogueVariable } from '../lib/catalogue.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `cars` defaults to the demo fleet; the CRM passes its own active cars so the prompt matches what it sells. */
export function buildInboundPrompt({ maxRows = 0, cars: fleet } = {}) {
  const src = readFileSync(join(root, 'agents', 'samar_crm_inbound_v3.md'), 'utf8');
  let prompt = src.slice(src.indexOf('\n---\n') + 5).trim();
  const cars = fleet ?? buildCars().map(c => ({ ...c, description: slimDescription(c) }));
  const picked = selectCatalogue(cars, { maxRows });

  const replace = (from, to) => {
    if (!prompt.includes(from)) throw new Error(`inbound template changed; cannot find: ${from.slice(0, 60)}`);
    prompt = prompt.replace(from, () => to);
  };
  // No CRM data on an inbound call.
  prompt = prompt.replace(/## What you know about this caller\n[\s\S]*?\n\n/, '## The caller\nYou do not know who is calling. Ask for their name when you start collecting booking details, not in the greeting.\n\n');
  replace(/This is a shortlist of up to fifty cars[^.]*\./.exec(prompt)?.[0] ?? 'This is a shortlist',
    maxRows ? `This is a selection of ${picked.length} cars from the full fleet.` : 'This is the full Yatrigo fleet, one line per car model and variant.');
  replace('{{catalogue}}', catalogueVariable(picked));
  // Opening: only the unknown-caller line applies.
  prompt = prompt.replace(/If the name is known: .*\nOtherwise: /, '');
  if (/\{\{\w+\}\}/.test(prompt)) throw new Error(`unfilled variable left in inbound prompt: ${prompt.match(/\{\{\w+\}\}/)[0]}`);

  const header = `# Samar inbound (static) — paste into the inbound agent

For callers who dial your Yatrigo number. Nothing fills {{variables}} before an inbound call, so this version has
no variables and carries the car list itself (${picked.length} rows, duplicates removed, ${maxRows ? `top ${maxRows}` : 'every distinct car'}).
Generated from agents/samar_crm_inbound_v3.md and lib/catalogue.mjs by scripts/build-inbound-prompt.mjs; re-run
\`npm run build:data\` after changing cars or the v3 prompt, then paste again.

Paste everything below the line into the agent's prompt.

---

`;
  return { text: header + prompt + '\n', prompt, rows: picked.length, chars: prompt.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { text, rows, chars } = buildInboundPrompt({ maxRows: Number(process.argv[2] || 0) });
  writeFileSync(join(root, 'agents', 'samar_inbound_static.md'), text);
  console.log(`inbound static prompt: ${rows} cars, ${chars} characters`);
}
