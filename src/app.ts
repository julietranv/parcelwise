import Fastify from 'fastify';
import { registerOrderRoutes } from './routes/orders.js';
import { registerReturnRoutes } from './routes/returns.js';

export function buildApp() {
  const app = Fastify({ logger: true });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

  app.get('/hello', async () => {
    return { message: 'Hi Thuy, your server works!' };
  });

  registerOrderRoutes(app);
  registerReturnRoutes(app);

  return app;
}
