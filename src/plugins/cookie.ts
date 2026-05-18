import fp from 'fastify-plugin';
import cookie from '@fastify/cookie';
import { env } from '../config/env.js';

export default fp(async (app) => {
  await app.register(cookie, {
    secret: env.JWT_SECRET,
    parseOptions: {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'lax',
      path: '/',
    },
  });
});
