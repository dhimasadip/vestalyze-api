import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../utils/http-error';
import type { UserPlan } from '../db/schema/users';

const PLAN_RANK: Record<UserPlan, number> = { free: 0, pro: 1, enterprise: 2 };

declare module 'fastify' {
  interface FastifyInstance {
    requireTier: (
      min: UserPlan,
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export default fp(async (app) => {
  app.decorate('requireTier', (min: UserPlan) => {
    return async (request: FastifyRequest, _reply: FastifyReply) => {
      const plan = request.user?.plan ?? 'free';
      if (PLAN_RANK[plan] < PLAN_RANK[min]) {
        throw new HttpError(
          403,
          'TIER_LOCKED',
          `Fitur ini membutuhkan plan ${min} atau lebih tinggi (current: ${plan}).`,
          { current: plan, required: min },
        );
      }
    };
  });
});
