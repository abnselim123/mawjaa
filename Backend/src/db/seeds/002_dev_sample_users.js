import bcrypt from 'bcryptjs';
import { logger } from '../../utils/logger.js';

const SAMPLE_USERS = [
  {
    email: 'citizen@example.test',
    display_name: 'Sample Citizen',
    role: 'citizen',
    default_user_type: 'swimmer',
  },
  {
    email: 'lifeguard@example.test',
    display_name: 'Sample Lifeguard',
    role: 'lifeguard',
    default_user_type: 'swimmer',
  },
];

export async function seed(knex) {
  if (process.env.NODE_ENV === 'production') return;

  const password = process.env.DEV_SEED_PASSWORD;
  if (!password) {
    logger.info('Skipping sample accounts: set DEV_SEED_PASSWORD to enable the development seed.');
    return;
  }
  if (password.length < 12) {
    throw new Error('DEV_SEED_PASSWORD must be at least 12 characters');
  }

  const beach = await knex('beaches').select('id').where({ slug: 'agami' }).first();
  if (!beach) throw new Error('Cannot seed the sample lifeguard without the agami beach');

  const passwordHash = await bcrypt.hash(password, 12);
  await knex.transaction(async (trx) => {
    const ids = {};
    for (const sample of SAMPLE_USERS) {
      await trx('users')
        .insert({
          ...sample,
          password_hash: passwordHash,
          preferred_lang: 'en',
          email_verified_at: trx.fn.now(),
          is_active: true,
        })
        .onConflict('email')
        .merge({
          display_name: sample.display_name,
          role: sample.role,
          default_user_type: sample.default_user_type,
          password_hash: passwordHash,
          preferred_lang: 'en',
          email_verified_at: trx.fn.now(),
          is_active: true,
        });
      const user = await trx('users').select('id').where({ email: sample.email }).first();
      ids[sample.role] = user.id;
    }
    await trx('lifeguard_assignments')
      .insert({
        user_id: ids.lifeguard,
        beach_id: beach.id,
      })
      .onConflict(['user_id', 'beach_id'])
      .ignore();
  });
}
