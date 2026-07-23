import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { planFromRequest } from '../../utils/delay-shift';
import {
  createFormula,
  deleteFormula,
  listFormulas,
  listVariables,
  testFormula,
  updateFormula,
} from './service';

const CategorySchema = Type.Union([
  Type.Literal('fundamental'),
  Type.Literal('technical'),
  Type.Literal('custom'),
]);

const OutputFormatSchema = Type.Union([
  Type.Literal('multiplier'),
  Type.Literal('percent'),
  Type.Literal('idr'),
]);

const FormulaSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  userId: Type.Union([Type.String({ format: 'uuid' }), Type.Null()]),
  name: Type.String(),
  expression: Type.String(),
  category: CategorySchema,
  outputFormat: OutputFormatSchema,
  isPublic: Type.Boolean(),
  version: Type.Integer(),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
});

const VariableSchema = Type.Object({
  name: Type.String(),
  description: Type.String(),
  source: Type.Union([
    Type.Literal('quote'),
    Type.Literal('valuation'),
    Type.Literal('fundamental'),
  ]),
  unit: Type.Union([
    Type.Literal('multiplier'),
    Type.Literal('percent'),
    Type.Literal('idr'),
    Type.Literal('count'),
  ]),
});

export const formulaRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/formulas/variables',
    {
      schema: {
        tags: ['formulas'],
        response: { 200: Type.Object({ data: Type.Array(VariableSchema) }) },
      },
    },
    async () => ({ data: listVariables() }),
  );

  app.get(
    '/formulas',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['formulas'],
        response: { 200: Type.Object({ data: Type.Array(FormulaSchema) }) },
      },
    },
    async (request) => ({ data: await listFormulas(request.user!.sub) }),
  );

  app.post(
    '/formulas',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['formulas'],
        body: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 120 }),
          expression: Type.String({ minLength: 1, maxLength: 500 }),
          category: Type.Optional(CategorySchema),
          outputFormat: Type.Optional(OutputFormatSchema),
        }),
        response: { 201: Type.Object({ data: FormulaSchema }) },
      },
    },
    async (request, reply) => {
      const created = await createFormula(
        request.user!.sub,
        planFromRequest(request.user?.plan),
        request.body,
      );
      return reply.code(201).send({ data: created });
    },
  );

  app.patch(
    '/formulas/:id',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['formulas'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
          expression: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
          category: Type.Optional(CategorySchema),
          outputFormat: Type.Optional(OutputFormatSchema),
        }),
        response: { 200: Type.Object({ data: FormulaSchema }) },
      },
    },
    async (request) => ({
      data: await updateFormula(request.user!.sub, request.params.id, request.body),
    }),
  );

  app.delete(
    '/formulas/:id',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['formulas'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      await deleteFormula(request.user!.sub, request.params.id);
      return reply.code(204).send();
    },
  );

  app.post(
    '/formulas/:id/test',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['formulas'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({ ticker: Type.String({ minLength: 1, maxLength: 8 }) }),
        response: {
          200: Type.Object({
            data: Type.Object({
              ticker: Type.String(),
              value: Type.Union([Type.Number(), Type.Null()]),
              missing: Type.Array(Type.String()),
              outputFormat: OutputFormatSchema,
              reason: Type.Union([Type.String(), Type.Null()]),
            }),
          }),
        },
      },
    },
    async (request) => ({
      data: await testFormula(request.user!.sub, request.params.id, request.body.ticker),
    }),
  );
};
