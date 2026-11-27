const roleValues = ['admin', 'citizen', 'lifeguard'];
const legacyRoleValues = ['admin', 'supervisor', 'lifeguard'];
const userTypes = ['resident', 'tourist', 'lifeguard', 'admin', 'other'];

async function addUserColumns(knex) {
  const missing = {};
  const columns = [
    'display_name',
    'preferred_lang',
    'default_user_type',
    'email_verified_at',
    'is_active',
    'failed_login_count',
    'locked_until',
    'last_login_at',
  ];

  for (const column of columns) {
    missing[column] = !(await knex.schema.hasColumn('users', column));
  }
  if (!Object.values(missing).some(Boolean)) return;

  await knex.schema.alterTable('users', (table) => {
    if (missing.display_name) table.string('display_name', 150).nullable();
    if (missing.preferred_lang) {
      table.enu('preferred_lang', ['ar', 'en']).notNullable().defaultTo('ar');
    }
    if (missing.default_user_type) {
      table.enu('default_user_type', userTypes).notNullable().defaultTo('resident');
    }
    if (missing.email_verified_at) table.timestamp('email_verified_at').nullable();
    if (missing.is_active) table.boolean('is_active').notNullable().defaultTo(true);
    if (missing.failed_login_count) {
      table.integer('failed_login_count').unsigned().notNullable().defaultTo(0);
    }
    if (missing.locked_until) table.timestamp('locked_until').nullable();
    if (missing.last_login_at) table.timestamp('last_login_at').nullable();
  });
}

async function createLifeguardAssignments(knex) {
  if (await knex.schema.hasTable('lifeguard_assignments')) return;
  await knex.schema.createTable('lifeguard_assignments', (table) => {
    table.integer('user_id').unsigned().notNullable();
    table.integer('beach_id').unsigned().notNullable();
    table
      .foreign('user_id', 'lifeguard_assignments_user_fk')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table
      .foreign('beach_id', 'lifeguard_assignments_beach_fk')
      .references('id')
      .inTable('beaches')
      .onDelete('CASCADE');
    table.primary(['user_id', 'beach_id'], 'lifeguard_assignments_pk');
    table.timestamps(true, true);
  });
}

async function createFavoriteBeaches(knex) {
  if (await knex.schema.hasTable('favorite_beaches')) return;
  await knex.schema.createTable('favorite_beaches', (table) => {
    table.bigIncrements('id').unsigned();
    table
      .integer('user_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table
      .integer('beach_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('beaches')
      .onDelete('CASCADE');
    table.unique(['user_id', 'beach_id'], 'favorite_beaches_user_beach_uq');
    table.timestamps(true, true);
  });
}

async function createTokenTable(knex, tableName) {
  if (await knex.schema.hasTable(tableName)) return;
  await knex.schema.createTable(tableName, (table) => {
    table.bigIncrements('id').unsigned();
    table
      .integer('user_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');
    table.string('token_hash', 64).notNullable().unique();
    table.timestamp('expires_at').notNullable();
    table.timestamp('used_at').nullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.index(['user_id', 'expires_at']);
  });
}

async function createAuditLog(knex) {
  if (await knex.schema.hasTable('audit_log')) return;
  await knex.schema.createTable('audit_log', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('actor_user_id').unsigned().nullable();
    table
      .foreign('actor_user_id', 'audit_log_actor_user_fk')
      .references('id')
      .inTable('users')
      .onDelete('SET NULL');
    table.string('action', 100).notNullable();
    table.string('entity', 100).notNullable();
    table.string('entity_id', 191).nullable();
    table.json('diff').nullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.index(['actor_user_id', 'created_at']);
    table.index(['entity', 'entity_id', 'created_at']);
  });
}

export async function up(knex) {
  if (await knex.schema.hasTable('users')) {
    await knex('users').where({ role: 'supervisor' }).update({ role: 'admin' });
    await knex.schema.alterTable('users', (table) => {
      table.enu('role', roleValues).notNullable().alter();
    });
    await addUserColumns(knex);
  }

  if (
    (await knex.schema.hasTable('alert_subscriptions')) &&
    !(await knex.schema.hasColumn('alert_subscriptions', 'user_id'))
  ) {
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table
        .integer('user_id')
        .unsigned()
        .nullable()
        .references('id')
        .inTable('users')
        .onDelete('CASCADE');
    });
  }

  await createLifeguardAssignments(knex);
  await createFavoriteBeaches(knex);
  await createTokenTable(knex, 'email_verification_tokens');
  await createTokenTable(knex, 'password_reset_tokens');
  await createAuditLog(knex);
}

export async function down(knex) {
  for (const tableName of [
    'audit_log',
    'password_reset_tokens',
    'email_verification_tokens',
    'favorite_beaches',
    'lifeguard_assignments',
  ]) {
    await knex.schema.dropTableIfExists(tableName);
  }

  if (
    (await knex.schema.hasTable('alert_subscriptions')) &&
    (await knex.schema.hasColumn('alert_subscriptions', 'user_id'))
  ) {
    await knex.schema.alterTable('alert_subscriptions', (table) => {
      table.dropForeign(['user_id']);
      table.dropColumn('user_id');
    });
  }

  if (await knex.schema.hasTable('users')) {
    await knex('users').where({ role: 'citizen' }).update({ role: 'admin' });
    await knex.schema.alterTable('users', (table) => {
      table.enu('role', legacyRoleValues).notNullable().alter();
    });
    const removableColumns = [
      'display_name',
      'preferred_lang',
      'default_user_type',
      'email_verified_at',
      'failed_login_count',
      'locked_until',
      'last_login_at',
    ];
    const existing = [];
    for (const column of removableColumns) {
      if (await knex.schema.hasColumn('users', column)) existing.push(column);
    }
    if (existing.length) {
      await knex.schema.alterTable('users', (table) => {
        for (const column of existing) table.dropColumn(column);
      });
    }
  }
}
