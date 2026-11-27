export async function up(knex) {
  await knex.schema.alterTable('alert_subscriptions', (table) => {
    table.string('push_endpoint', 512).nullable();
    table.unique(['beach_id', 'channel', 'email'], 'alert_subscriptions_email_uq');
    table.unique(['beach_id', 'channel', 'push_endpoint'], 'alert_subscriptions_push_endpoint_uq');
  });

  await knex.schema.createTable('risk_current_state', (table) => {
    table.integer('beach_id').unsigned().primary();
    table.foreign('beach_id').references('id').inTable('beaches').onDelete('CASCADE');
    table.enu('level', ['green', 'yellow', 'orange', 'red', 'unknown']).notNullable();
    table.integer('score').unsigned().nullable();
    table.timestamp('forecast_time').nullable();
    table.timestamp('computed_at').notNullable();
    table.timestamp('changed_at').notNullable().defaultTo(knex.fn.now());
    table.enu('pending_level', ['green', 'yellow', 'orange', 'red']).nullable();
    table.enu('pending_from_level', ['green', 'yellow', 'orange', 'red']).nullable();
    table.integer('pending_cycles').unsigned().notNullable().defaultTo(0);
    table.timestamp('last_notified_at').nullable();
    table.enu('last_notified_level', ['green', 'yellow', 'orange', 'red']).nullable();
    table.timestamps(true, true);
    table.index(['level', 'computed_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('risk_current_state');
  await knex.schema.alterTable('alert_subscriptions', (table) => {
    table.dropUnique(['beach_id', 'channel', 'email'], 'alert_subscriptions_email_uq');
    table.dropUnique(
      ['beach_id', 'channel', 'push_endpoint'],
      'alert_subscriptions_push_endpoint_uq',
    );
    table.dropColumn('push_endpoint');
  });
}
