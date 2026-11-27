const levels = [
  'low',
  'moderate',
  'high',
  'very_high',
  'green',
  'yellow',
  'orange',
  'red',
  'unknown',
];
const currentLevels = ['green', 'yellow', 'orange', 'red'];
const hourlyLevels = [...currentLevels, 'unknown'];
const legacyLevels = ['low', 'moderate', 'high', 'very_high'];

async function updateEnum(knex, tableName, columnName, values) {
  await knex.schema.alterTable(tableName, (table) => {
    table.enu(columnName, values).notNullable().alter();
  });
}

export async function up(knex) {
  await updateEnum(knex, 'risk_hourly', 'level', levels);
  await updateEnum(knex, 'alert_log', 'from_level', levels);
  await updateEnum(knex, 'alert_log', 'to_level', levels);
  await updateEnum(knex, 'alert_subscriptions', 'min_level', levels);

  await knex('risk_hourly').update({
    level: knex.raw(
      "CASE level WHEN 'low' THEN 'green' WHEN 'moderate' THEN 'yellow' WHEN 'high' THEN 'orange' WHEN 'very_high' THEN 'red' ELSE level END",
    ),
  });
  for (const column of ['from_level', 'to_level']) {
    await knex('alert_log').update({
      [column]: knex.raw(
        `CASE ${column} WHEN 'low' THEN 'green' WHEN 'moderate' THEN 'yellow' WHEN 'high' THEN 'orange' WHEN 'very_high' THEN 'red' ELSE ${column} END`,
      ),
    });
  }
  await knex('alert_subscriptions').update({
    min_level: knex.raw(
      "CASE min_level WHEN 'low' THEN 'green' WHEN 'moderate' THEN 'yellow' WHEN 'high' THEN 'orange' WHEN 'very_high' THEN 'red' ELSE min_level END",
    ),
  });

  await updateEnum(knex, 'risk_hourly', 'level', hourlyLevels);
  await updateEnum(knex, 'alert_log', 'from_level', currentLevels);
  await updateEnum(knex, 'alert_log', 'to_level', currentLevels);
  await updateEnum(knex, 'alert_subscriptions', 'min_level', currentLevels);
}

export async function down(knex) {
  await updateEnum(knex, 'risk_hourly', 'level', levels);
  await updateEnum(knex, 'alert_log', 'from_level', levels);
  await updateEnum(knex, 'alert_log', 'to_level', levels);
  await updateEnum(knex, 'alert_subscriptions', 'min_level', levels);

  await knex('risk_hourly').update({
    level: knex.raw(
      "CASE level WHEN 'green' THEN 'low' WHEN 'yellow' THEN 'moderate' WHEN 'orange' THEN 'high' WHEN 'red' THEN 'very_high' WHEN 'unknown' THEN 'low' ELSE level END",
    ),
  });
  for (const column of ['from_level', 'to_level']) {
    await knex('alert_log').update({
      [column]: knex.raw(
        `CASE ${column} WHEN 'green' THEN 'low' WHEN 'yellow' THEN 'moderate' WHEN 'orange' THEN 'high' WHEN 'red' THEN 'very_high' ELSE ${column} END`,
      ),
    });
  }
  await knex('alert_subscriptions').update({
    min_level: knex.raw(
      "CASE min_level WHEN 'green' THEN 'low' WHEN 'yellow' THEN 'moderate' WHEN 'orange' THEN 'high' WHEN 'red' THEN 'very_high' ELSE min_level END",
    ),
  });

  await updateEnum(knex, 'risk_hourly', 'level', legacyLevels);
  await updateEnum(knex, 'alert_log', 'from_level', legacyLevels);
  await updateEnum(knex, 'alert_log', 'to_level', legacyLevels);
  await updateEnum(knex, 'alert_subscriptions', 'min_level', legacyLevels);
}
