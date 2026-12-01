import Fastify from 'fastify';

export function buildApp() {
  const app = Fastify({ logger: true });

  app.get('/health', async () => {
    return { status: 'ok' };
  });

   app.get('/hello', async () => {
    return { message: 'Hi Thuy, your server works!' };
  });

  return app;
}