import fp from 'fastify-plugin';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { SERVICE_VERSION } from '../config/constants.js';

export default fp(async (app) => {
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Vestalyze API',
        description: 'Backend untuk Vestalyze — analisa saham IDX.',
        version: SERVICE_VERSION,
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: false,
    },
  });
});
