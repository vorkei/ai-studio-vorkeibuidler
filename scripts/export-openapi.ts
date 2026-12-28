import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  ApiErrorCodeSchema,
  ApiErrorResponseSchema,
  AttachmentSchema,
  CONTRACT_VERSION,
  DraftRecordSchema,
  MessageSchema,
  createApiResponseSchema,
} from '../shared/contracts/schemas.ts';

function toSchema(schema: z.ZodTypeAny) {
  return z.toJSONSchema(schema, { unrepresentable: 'any' });
}

const openApiDoc = {
  openapi: '3.1.0',
  info: {
    title: 'VORKEI Platform API',
    version: CONTRACT_VERSION,
    description:
      'Zdieľaný API kontrakt generovaný priamo zo Zod schém v shared/contracts/ (web, server, mobilný klient).',
  },
  components: {
    schemas: {
      Attachment: toSchema(AttachmentSchema),
      Message: toSchema(MessageSchema),
      DraftRecord: toSchema(DraftRecordSchema),
      ApiErrorCode: toSchema(ApiErrorCodeSchema),
      ApiErrorResponse: toSchema(ApiErrorResponseSchema),
      MessageResponseEnvelope: toSchema(createApiResponseSchema(MessageSchema)),
      DraftRecordResponseEnvelope: toSchema(createApiResponseSchema(DraftRecordSchema)),
    },
  },
  paths: {
    '/api/messages': {
      post: {
        summary: 'Odoslanie novej správy do projektu',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Message' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Validovaná odpoveď so správou',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MessageResponseEnvelope' },
              },
            },
          },
        },
      },
    },
    '/api/drafts/restore': {
      post: {
        summary: 'Obnova konceptu viazaného na ownerScope',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/DraftRecord' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Autorizovaný a validovaný koncept',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DraftRecordResponseEnvelope' },
              },
            },
          },
        },
      },
    },
  },
};

const outPath = resolve(process.cwd(), 'shared/contracts/openapi.json');
writeFileSync(outPath, `${JSON.stringify(openApiDoc, null, 2)}\n`, 'utf8');
console.log(`OpenAPI ${CONTRACT_VERSION} exported to ${outPath}`);
