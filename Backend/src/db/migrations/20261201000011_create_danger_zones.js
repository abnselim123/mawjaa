// Lifeguard-defined map zones: green (safe), yellow (caution), red (danger).
export async function up(knex) {
  await knex.schema.createTable('danger_zones', (table) => {
    table.increments('id').primary();
    table.integer('beach_id').unsigned().notNullable();
    table.decimal('lat', 10, 7).notNullable();
    table.decimal('lng', 10, 7).notNullable();
    table.integer('radius_m').unsigned().notNullable().defaultTo(100);
    table.enu('level', ['green', 'yellow', 'red']).notNullable();
    table.string('note', 300).nullable();
    table.integer('created_by').unsigned().nullable();
    table.boolean('is_active').notNullable().defaultTo(true);
    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
    table
      .foreign('beach_id', 'danger_zones_beach_fk')
      .references('id')
      .inTable('beaches')
      .onDelete('CASCADE');
    table
      .foreign('created_by', 'danger_zones_created_by_fk')
      .references('id')
      .inTable('users')
      .onDelete('SET NULL');
    table.index(['beach_id', 'is_active'], 'danger_zones_beach_active_idx');
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('danger_zones');
}
