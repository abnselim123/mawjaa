const previousStatuses = ['active', 'accepted', 'rejected', 'resolved'];
const nextStatuses = ['active', 'in_progress', 'accepted', 'rejected', 'resolved'];

export async function up(knex) {
  await knex.schema.alterTable('incidents', (table) => {
    table
      .enu('status', nextStatuses)
      .notNullable()
      .defaultTo('active')
      .alter();
    table.integer('assigned_lifeguard_id').unsigned().nullable().after('reported_by');
    table
      .foreign('assigned_lifeguard_id', 'incidents_assigned_lifeguard_fk')
      .references('id')
      .inTable('users')
      .onDelete('SET NULL');
    table.timestamp('claimed_at').nullable().after('assigned_lifeguard_id');
    table.timestamp('resolved_at').nullable().after('claimed_at');
    table.index(['beach_id', 'status', 'occurred_at'], 'incidents_beach_status_occurred_idx');
  });
}

export async function down(knex) {
  await knex('incidents').where({ status: 'in_progress' }).update({ status: 'active' });
  await knex.schema.alterTable('incidents', (table) => {
    table.dropIndex(['beach_id', 'status', 'occurred_at'], 'incidents_beach_status_occurred_idx');
    table.dropForeign('assigned_lifeguard_id', 'incidents_assigned_lifeguard_fk');
    table.dropColumn('resolved_at');
    table.dropColumn('claimed_at');
    table.dropColumn('assigned_lifeguard_id');
    table
      .enu('status', previousStatuses)
      .notNullable()
      .defaultTo('active')
      .alter();
  });
}
