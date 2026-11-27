import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import knexFactory from 'knex';
import knexConfig from '../knexfile.js';

const [type, filePath] = process.argv.slice(2);
const allowedTypes = new Set(['lifeguard_stations', 'ambulance_points', 'hospitals']);

if (!allowedTypes.has(type) || !filePath) {
  throw new Error(
    'Usage: npm run import:public-safety -- <lifeguard_stations|ambulance_points|hospitals> <csv-file>',
  );
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((value) => value.trim() !== '')) rows.push(row);

  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows
    .slice(1)
    .map((values) =>
      Object.fromEntries(headers.map((header, index) => [header, values[index]?.trim() ?? ''])),
    );
}

const knex = knexFactory(knexConfig);

try {
  const csv = await readFile(filePath, 'utf8');
  const records = parseCsv(csv);
  let imported = 0;

  await knex.transaction(async (trx) => {
    for (const record of records) {
      const lat = Number(record.lat);
      const lng = Number(record.lng);
      if (!record.name_ar || !record.name_en || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error(`Invalid CSV row: ${JSON.stringify(record)}`);
      }

      let beachId = record.beach_id ? Number(record.beach_id) : null;
      if (!beachId && record.beach_slug) {
        const beach = await trx('beaches').select('id').where('slug', record.beach_slug).first();
        beachId = beach?.id ?? null;
      }

      const row = {
        name_ar: record.name_ar,
        name_en: record.name_en,
        lat,
        lng,
        phone: record.phone || null,
        beach_id: beachId,
        is_active: record.is_active ? record.is_active.toLowerCase() !== 'false' : true,
      };

      const existing = await trx(type)
        .select('id')
        .where({
          name_en: row.name_en,
          lat: row.lat,
          lng: row.lng,
        })
        .first();

      if (existing) {
        await trx(type).where('id', existing.id).update(row);
      } else {
        await trx(type).insert(row);
      }
      imported += 1;
    }
  });

  process.stdout.write(`Imported ${imported} rows into ${type}\n`);
} finally {
  await knex.destroy();
}
