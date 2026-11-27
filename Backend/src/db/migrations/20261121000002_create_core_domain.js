export async function up(knex) {
  await knex.schema.createTable('beaches', (table) => {
    table.increments('id').unsigned();
    table.string('slug', 100).notNullable().unique();
    table.string('name_ar', 150).notNullable();
    table.string('name_en', 150).notNullable();
    table.enu('sea', ['mediterranean', 'red_sea', 'gulf_suez', 'gulf_aqaba']).notNullable();
    table.string('governorate_ar', 100).notNullable();
    table.string('governorate_en', 100).notNullable();
    table.decimal('lat', 10, 7).notNullable();
    table.decimal('lng', 10, 7).notNullable();
    table.integer('facing_direction_deg').unsigned().notNullable();
    table.boolean('has_lifeguard').notNullable().defaultTo(false);
    table.time('lifeguard_hours_open');
    table.time('lifeguard_hours_close');
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamps(true, true);
    table.index(['sea', 'is_active']);
  });

  await knex.schema.createTable('lifeguard_stations', (table) => {
    table.increments('id').unsigned();
    table.string('name_ar', 150).notNullable();
    table.string('name_en', 150).notNullable();
    table.decimal('lat', 10, 7).notNullable();
    table.decimal('lng', 10, 7).notNullable();
    table.string('phone', 30);
    table
      .integer('beach_id')
      .unsigned()
      .references('id')
      .inTable('beaches')
      .onDelete('SET NULL')
      .nullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamps(true, true);
    table.index(['beach_id', 'is_active']);
  });

  await knex.schema.createTable('ambulance_points', (table) => {
    table.increments('id').unsigned();
    table.string('name_ar', 150).notNullable();
    table.string('name_en', 150).notNullable();
    table.decimal('lat', 10, 7).notNullable();
    table.decimal('lng', 10, 7).notNullable();
    table.string('phone', 30);
    table
      .integer('beach_id')
      .unsigned()
      .references('id')
      .inTable('beaches')
      .onDelete('SET NULL')
      .nullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamps(true, true);
  });

  await knex.schema.createTable('hospitals', (table) => {
    table.increments('id').unsigned();
    table.string('name_ar', 150).notNullable();
    table.string('name_en', 150).notNullable();
    table.decimal('lat', 10, 7).notNullable();
    table.decimal('lng', 10, 7).notNullable();
    table.string('phone', 30);
    table
      .integer('beach_id')
      .unsigned()
      .references('id')
      .inTable('beaches')
      .onDelete('SET NULL')
      .nullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamps(true, true);
  });

  await knex.schema.createTable('forecast_snapshots', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.timestamp('fetched_at').notNullable();
    table.json('payload').notNullable();
    table.enu('source_status', ['ok', 'stale', 'partial', 'error']).notNullable();
    table.timestamps(true, true);
    table.index(['beach_id', 'fetched_at']);
  });

  await knex.schema.createTable('risk_hourly', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.timestamp('forecast_time').notNullable();
    table.integer('score').notNullable();
    table.enu('level', ['low', 'moderate', 'high', 'very_high']).notNullable();
    table.json('factors').notNullable();
    table.json('reasons_ar').notNullable();
    table.json('reasons_en').notNullable();
    table.timestamp('computed_at').notNullable();
    table.timestamps(true, true);
    table.unique(['beach_id', 'forecast_time'], { indexName: 'risk_hourly_beach_forecast_uq' });
  });

  await knex.schema.createTable('users', (table) => {
    table.increments('id').unsigned();
    table.string('email', 254).notNullable().unique();
    table.string('password_hash', 255).notNullable();
    table.enu('role', ['admin', 'supervisor', 'lifeguard']).notNullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamps(true, true);
  });

  await knex.schema.createTable('incidents', (table) => {
    table.increments('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.timestamp('occurred_at').notNullable();
    table.string('type', 80).notNullable();
    table.enu('severity', ['low', 'medium', 'high', 'critical']).notNullable();
    table.text('description');
    table.integer('reported_by').unsigned();
    table.foreign('reported_by').references('id').inTable('users').onDelete('SET NULL');
    table.bigInteger('nearest_risk_snapshot_id').unsigned();
    table
      .foreign('nearest_risk_snapshot_id')
      .references('id')
      .inTable('forecast_snapshots')
      .onDelete('SET NULL');
    table.timestamps(true, true);
    table.index(['beach_id', 'occurred_at']);
  });

  await knex.schema.createTable('density_reports', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.integer('reported_by').unsigned();
    table.foreign('reported_by').references('id').inTable('users').onDelete('SET NULL');
    table.enu('crowd_level', ['low', 'moderate', 'high', 'very_high']).notNullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('alert_subscriptions', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.enu('channel', ['email', 'webpush']).notNullable();
    table.string('email', 254);
    table.json('push_subscription');
    table.enu('language', ['ar', 'en']).notNullable();
    table.enu('min_level', ['low', 'moderate', 'high', 'very_high']).notNullable();
    table.enu('user_type', ['resident', 'tourist', 'lifeguard', 'admin', 'other']).notNullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.string('unsubscribe_token', 64).notNullable().unique();
    table.timestamps(true, true);
    table.index(['beach_id', 'channel', 'is_active']);
  });

  await knex.schema.createTable('alert_log', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('beach_id').unsigned().notNullable();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.enu('from_level', ['low', 'moderate', 'high', 'very_high']).notNullable();
    table.enu('to_level', ['low', 'moderate', 'high', 'very_high']).notNullable();
    table.integer('score').notNullable();
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.index(['beach_id', 'created_at']);
  });

  await knex.schema.createTable('announcements', (table) => {
    table.bigIncrements('id').unsigned();
    table.string('title_ar', 200).notNullable();
    table.string('title_en', 200).notNullable();
    table.text('body_ar').notNullable();
    table.text('body_en').notNullable();
    table.integer('beach_id').unsigned();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.enu('severity', ['info', 'warning', 'danger']).notNullable();
    table.integer('created_by').unsigned().notNullable();
    table.foreign('created_by').references('id').inTable('users').onDelete('RESTRICT');
    table.timestamp('expires_at');
    table.timestamps(true, true);
    table.index(['beach_id', 'expires_at']);
  });

  await knex.schema.createTable('email_queue', (table) => {
    table.bigIncrements('id').unsigned();
    table.string('to', 254).notNullable();
    table.string('subject', 300).notNullable();
    table.text('body').notNullable();
    table
      .enu('status', ['pending', 'sending', 'sent', 'failed'])
      .notNullable()
      .defaultTo('pending');
    table.integer('attempts').unsigned().notNullable().defaultTo(0);
    table.text('last_error');
    table.timestamp('send_after').notNullable().defaultTo(knex.fn.now());
    table.timestamps(true, true);
    table.index(['status', 'send_after']);
  });

  await knex.schema.createTable('ai_advice_cache', (table) => {
    table.bigIncrements('id').unsigned();
    table.string('request_hash', 64).notNullable().unique();
    table.string('language', 2).notNullable();
    table.json('advice').notNullable();
    table.timestamp('expires_at').notNullable();
    table.timestamps(true, true);
    table.index(['expires_at']);
  });

  await knex.schema.createTable('risk_config', (table) => {
    table.bigIncrements('id').unsigned();
    table.integer('version').unsigned().notNullable().unique();
    table.json('config').notNullable();
    table.boolean('is_active').notNullable().defaultTo(false);
    table.integer('created_by').unsigned();
    table.foreign('created_by').references('id').inTable('users').onDelete('SET NULL');
    table.timestamps(true, true);
    table.index(['is_active', 'version']);
  });
}

export async function down(knex) {
  for (const table of [
    'risk_config',
    'ai_advice_cache',
    'email_queue',
    'announcements',
    'alert_log',
    'alert_subscriptions',
    'density_reports',
    'incidents',
    'users',
    'risk_hourly',
    'forecast_snapshots',
    'hospitals',
    'ambulance_points',
    'lifeguard_stations',
    'beaches',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
}
