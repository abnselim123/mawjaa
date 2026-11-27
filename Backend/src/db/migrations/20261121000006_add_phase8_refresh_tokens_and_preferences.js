const profileUserTypes = ['resident', 'tourist', 'lifeguard', 'admin', 'other'];
const adviceUserTypes = [
  'family_with_kids',
  'swimmer',
  'diver_snorkeler',
  'fisherman',
  'kitesurfer',
];
const migratingUserTypes = [...new Set([...profileUserTypes, ...adviceUserTypes])];

export async function up(knex) {
  if (!(await knex.schema.hasTable('users'))) {
    throw new Error('Phase 8 requires the users table from the account-role retrofit');
  }

  if (await knex.schema.hasColumn('users', 'default_user_type')) {
    await knex.schema.alterTable('users', (table) => {
      table
        .enu('default_user_type', migratingUserTypes)
        .notNullable()
        .defaultTo('resident')
        .alter();
    });
    await knex('users').update({ default_user_type: 'swimmer' });
    await knex.schema.alterTable('users', (table) => {
      table.enu('default_user_type', adviceUserTypes).notNullable().defaultTo('swimmer').alter();
    });
  }

  if (
    (await knex.schema.hasTable('alert_subscriptions')) &&
    (await knex.schema.hasColumn('alert_subscriptions', 'user_type'))
  ) {
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table.enu('user_type', migratingUserTypes).notNullable().defaultTo('resident').alter();
    });
    await knex('alert_subscriptions').update({ user_type: 'swimmer' });
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table.enu('user_type', adviceUserTypes).notNullable().defaultTo('swimmer').alter();
    });
  }

  if (!(await knex.schema.hasTable('refresh_tokens'))) {
    await knex.schema.createTable('refresh_tokens', (table) => {
      table.bigIncrements('id').unsigned();
      table
        .integer('user_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE');
      table.string('token_hash', 64).notNullable().unique();
      table.string('family_id', 36).notNullable();
      table.string('replaced_by_hash', 64).nullable();
      table.timestamp('expires_at').notNullable();
      table.timestamp('used_at').nullable();
      table.timestamp('revoked_at').nullable();
      table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
      table.index(['family_id', 'revoked_at'], 'refresh_tokens_family_revoked_idx');
      table.index(['user_id', 'expires_at'], 'refresh_tokens_user_expiry_idx');
    });
  }
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('refresh_tokens');
  if (
    (await knex.schema.hasTable('users')) &&
    (await knex.schema.hasColumn('users', 'default_user_type'))
  ) {
    await knex.schema.alterTable('users', (table) => {
      table.enu('default_user_type', migratingUserTypes).notNullable().defaultTo('swimmer').alter();
    });
    await knex('users').update({ default_user_type: 'resident' });
    await knex.schema.alterTable('users', (table) => {
      table.enu('default_user_type', profileUserTypes).notNullable().defaultTo('resident').alter();
    });
  }
  if (
    (await knex.schema.hasTable('alert_subscriptions')) &&
    (await knex.schema.hasColumn('alert_subscriptions', 'user_type'))
  ) {
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table.enu('user_type', migratingUserTypes).notNullable().defaultTo('swimmer').alter();
    });
    await knex('alert_subscriptions').update({ user_type: 'resident' });
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table.enu('user_type', profileUserTypes).notNullable().defaultTo('resident').alter();
    });
  }
}
