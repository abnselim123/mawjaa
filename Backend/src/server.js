import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { closeDatabase } from './db/connection.js';
import { closeRedis, connectRedis } from './services/cache/redisClient.js';
import { createSocketServer } from './realtime/socket.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';

const app = createApp();
const server = http.createServer(app);
const io = createSocketServer(server);

await connectRedis();
startScheduler();

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'Mawja API started');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutdown requested');
  stopScheduler();
  io.close();

  server.close(async () => {
    await Promise.allSettled([closeRedis(), closeDatabase()]);
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
