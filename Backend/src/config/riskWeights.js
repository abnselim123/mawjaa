import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { db } from '../db/connection.js';
import { env } from './env.js';

export async function loadRiskConfig({ database = db, path = env.RISK_WEIGHTS_PATH } = {}) {
  try {
    const [rows] = await database.execute(
      'SELECT config FROM risk_config WHERE is_active = 1 ORDER BY version DESC LIMIT 1',
    );
    if (rows.length) {
      return typeof rows[0].config === 'string' ? JSON.parse(rows[0].config) : rows[0].config;
    }
  } catch {
    // Database may not yet be available; continue to the checked-in defaults.
  }

  try {
    const content = await readFile(resolve(path), 'utf8');
    return JSON.parse(content);
  } catch (error) {
    throw new Error(`Unable to load risk config from database or ${path}: ${error.message}`);
  }
}

export const loadRiskWeights = loadRiskConfig;
