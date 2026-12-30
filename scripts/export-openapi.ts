import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  ApiErrorCodeSchema,
  ApiErrorResponseSchema,
  AttachmentSchema,
  CONTRACT_VERSION,
  DailyUsageSchema,
  DraftRecordSchema,
  GenerateRequestSchema,
  GenerateStreamEventSchema,
  GenerationModeSchema,
  GitHubPreviewSchema,
  GitHubPushRequestSchema,
  GitHubPushResultSchema,
  GitHubRepoSchema,
  GitHubStatusSchema,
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
      GenerationMode: toSchema(GenerationModeSchema),
      GenerateRequest: toSchema(GenerateRequestSchema),
      GenerateStreamEvent: toSchema(GenerateStreamEventSchema),
      DailyUsageResponseEnvelope: toSchema(createApiResponseSchema(DailyUsageSchema)),
      GitHubStatus: toSchema(GitHubStatusSchema),
      GitHubRepo: toSchema(GitHubRepoSchema),
      GitHubPreview: toSchema(GitHubPreviewSchema),
      GitHubPreviewResponseEnvelope: toSchema(createApiResponseSchema(GitHubPreviewSchema)),
      GitHubPushRequest: toSchema(GitHubPushRequestSchema),
      GitHubPushResult: toSchema(GitHubPushResultSchema),
      GitHubPushResponseEnvelope: toSchema(createApiResponseSchema(GitHubPushResultSchema)),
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
    '/api/generate': {
      post: {
        summary: 'Server-side generovanie a iteratívna úprava HTML cez SSE stream',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/GenerateRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Server-Sent Events stream objektov GenerateStreamEvent',
            content: {
              'text/event-stream': {
                schema: { $ref: '#/components/schemas/GenerateStreamEvent' },
              },
            },
          },
          '400': {
            description: 'Validačná chyba v diskriminovanej obálke',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorResponse' },
              },
            },
          },
          '401': {
            description: 'Chýba platný Firebase ID token v hlavičke Authorization',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/usage': {
      get: {
        summary: 'Zostávajúci denný počet požiadaviek na AI pre prihlásený účet',
        responses: {
          '200': {
            description: 'Denný limit, zostatok a čas obnovenia',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DailyUsageResponseEnvelope' },
              },
            },
          },
          '401': {
            description: 'Chýba platný Firebase ID token v hlavičke Authorization',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/github/status': {
      get: {
        summary: 'Stav konfigurácie a pripojenia GitHub OAuth 2.0 session',
        responses: {
          '200': {
            description: 'Stav GitHub integrácie',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/GitHubStatus' },
              },
            },
          },
        },
      },
    },
    '/api/github/repos': {
      get: {
        summary: 'Zoznam repozitárov pripojeného GitHub účtu',
        responses: {
          '200': {
            description: 'Pole repozitárov používateľa',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/GitHubRepo' },
                },
              },
            },
          },
        },
      },
    },
    '/api/github/preview': {
      post: {
        summary: 'Prehľad zmien, ktoré by export spravil v existujúcom repozitári',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/GitHubPushRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Pridané, zmenené a mazané súbory',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/GitHubPreviewResponseEnvelope' },
              },
            },
          },
        },
      },
    },
    '/api/github/push': {
      post: {
        summary: 'Vytvorenie repozitára (voliteľne) a commit VFS súborov na GitHub',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/GitHubPushRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Výsledok push operácie',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/GitHubPushResponseEnvelope' },
              },
            },
          },
        },
      },
    },
    '/api/github/disconnect': {
      post: {
        summary: 'Odpojenie GitHub session a vymazanie HttpOnly cookie',
        responses: {
          '200': {
            description: 'Odpojenie prebehlo úspešne',
          },
        },
      },
    },
  },
};

const outPath = resolve(process.cwd(), 'shared/contracts/openapi.json');
writeFileSync(outPath, `${JSON.stringify(openApiDoc, null, 2)}\n`, 'utf8');
console.log(`OpenAPI ${CONTRACT_VERSION} exported to ${outPath}`);
