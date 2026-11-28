export async function up(knex) {
  await knex.schema.alterTable('users', (table) => {
    table.unique(['national_id'], 'users_national_id_unique');
    table.unique(['phone'], 'users_phone_unique');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('users', (table) => {
    table.dropUnique(['phone'], 'users_phone_unique');
    table.dropUnique(['national_id'], 'users_national_id_unique');
  });
}
