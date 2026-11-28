export async function up(knex) {
  await knex.schema.alterTable('users', (table) => {
    table.string('first_name', 80).nullable().after('display_name');
    table.string('last_name', 80).nullable().after('first_name');
    table.string('national_id', 20).nullable().after('last_name');
    table.string('phone', 30).nullable().after('national_id');
  });

  await knex.schema.alterTable('incidents', (table) => {
    table
      .enu('status', ['active', 'accepted', 'rejected', 'resolved'])
      .notNullable()
      .defaultTo('active')
      .after('severity');
    table.string('reporter_name', 150).nullable().after('description');
    table.string('reporter_phone', 30).nullable().after('reporter_name');
    table.string('location_label', 255).nullable().after('reporter_phone');
    table.integer('people_count').unsigned().notNullable().defaultTo(1).after('location_label');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('incidents', (table) => {
    table.dropColumn('people_count');
    table.dropColumn('location_label');
    table.dropColumn('reporter_phone');
    table.dropColumn('reporter_name');
    table.dropColumn('status');
  });

  await knex.schema.alterTable('users', (table) => {
    table.dropColumn('phone');
    table.dropColumn('national_id');
    table.dropColumn('last_name');
    table.dropColumn('first_name');
  });
}
