import 'dotenv/config';

export default {
  client: 'mysql2',
  connection: {
    host: process.env.DB_HOST || 'mysql',
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || 'mawja',
    user: process.env.DB_USER || 'mawja',
    password: process.env.DB_PASSWORD || 'change-me',
    timezone: 'Z',
  },
  migrations: {
    directory: './src/db/migrations',
    tableName: 'knex_migrations',
  },
  seeds: {
    directory: './src/db/seeds',
  },
  pool: {
    min: 0,
    max: 10,
  },
};
