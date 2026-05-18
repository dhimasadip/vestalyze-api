import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { listSectors } from './service';

const SectorSchema = Type.Object({
  code: Type.String(),
  name: Type.String(),
  parentCode: Type.Union([Type.String(), Type.Null()]),
});

export const sectorRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/sectors',
    {
      schema: {
        tags: ['sectors'],
        response: {
          200: Type.Object({ data: Type.Array(SectorSchema) }),
        },
      },
    },
    async () => ({ data: await listSectors() }),
  );
};
