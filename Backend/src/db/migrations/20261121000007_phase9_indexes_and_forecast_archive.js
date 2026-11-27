const indexes = [
  ['forecast_snapshots', ['fetched_at', 'id'], 'forecast_snapshots_fetched_id_idx'],
  ['incidents', ['reported_by', 'occurred_at'], 'incidents_reporter_occurred_idx'],
  ['users', ['role', 'is_active'], 'users_role_active_idx'],
  ['density_reports', ['beach_id', 'created_at'], 'density_reports_beach_created_idx'],
  ['alert_log', ['created_at', 'id'], 'alert_log_created_id_idx'],
  ['alert_subscriptions', ['user_id', 'is_active'], 'alert_subscriptions_user_active_idx'],
  ['announcements', ['created_at', 'expires_at'], 'announcements_created_expiry_idx'],
  ['refresh_tokens', ['user_id', 'revoked_at'], 'refresh_tokens_user_revoked_idx'],
];

export async function up(knex) {
  for (const [tableName, columns, name] of indexes) {
    if (!(await knex.schema.hasTable(tableName))) continue;
    await knex.schema.alterTable(tableName, (table) => table.index(columns, name));
  }

  await knex.schema.createTable('forecast_daily_aggregates', (table) => {
    table.bigIncrements('id').unsigned();
    table
      .integer('beach_id')
      .unsigned()
      .notNullable()
      .references('id')
      .inTable('beaches')
      .onDelete('CASCADE');
    table.date('forecast_date').notNullable();
    table.integer('snapshot_count').unsigned().notNullable().defaultTo(0);
    table.integer('partial_count').unsigned().notNullable().defaultTo(0);
    table.integer('stale_count').unsigned().notNullable().defaultTo(0);
    table.integer('error_count').unsigned().notNullable().defaultTo(0);
    table.integer('invalid_payload_count').unsigned().notNullable().defaultTo(0);
    table.decimal('wave_height_sum', 14, 4).notNullable().defaultTo(0);
    table.integer('wave_height_samples').unsigned().notNullable().defaultTo(0);
    table.decimal('max_wave_height', 8, 3).nullable();
    table.decimal('max_wind_gust', 8, 3).nullable();
    table.timestamps(true, true);
    table.unique(['beach_id', 'forecast_date'], 'forecast_daily_beach_date_uq');
    table.index(['forecast_date', 'beach_id'], 'forecast_daily_date_beach_idx');
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('forecast_daily_aggregates');
  for (const [tableName, columns, name] of indexes.slice().reverse()) {
    if (!(await knex.schema.hasTable(tableName))) continue;
    await knex.schema.alterTable(tableName, (table) => table.dropIndex(columns, name));
  }
}
