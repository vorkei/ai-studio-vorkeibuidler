import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CONTRACT_VERSION,
  DraftRecordSchema,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  MessageSchema,
} from '../shared/contracts/schemas.ts';
import {
  parseApiResponse,
  validateAndAuthorizeDraft,
  validateAttachment,
  validateOutgoingMessage,
} from '../src/services/contracts/validatedClient.ts';

interface BaselineFieldRule {
  type: string;
  minLength?: number;
  maxLength?: number;
  enum?: string[];
}

interface BaselineContract {
  contractVersion: string;
  schemas: Record<
    string,
    {
      required: string[];
      properties: Record<string, BaselineFieldRule>;
    }
  >;
}

function parseMajor(version: string): number {
  const num = Number(version.split('.')[0]);
  return Number.isFinite(num) ? num : 0;
}

function checkBackwardsCompatibility(): string[] {
  const baselinePath = resolve(process.cwd(), 'shared/contracts/baseline.json');
  const openApiPath = resolve(process.cwd(), 'shared/contracts/openapi.json');

  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as BaselineContract;
  const current = JSON.parse(readFileSync(openApiPath, 'utf8')) as {
    info: { version: string };
    components: {
      schemas: Record<
        string,
        {
          required?: string[];
          properties?: Record<
            string,
            {
              type?: string;
              minLength?: number;
              maxLength?: number;
              enum?: string[];
            }
          >;
        }
      >;
    };
  };

  const versionBumped = parseMajor(current.info.version) > parseMajor(baseline.contractVersion);
  const violations: string[] = [];

  for (const [schemaName, baseSchema] of Object.entries(baseline.schemas)) {
    const currSchema = current.components.schemas[schemaName];
    if (!currSchema) {
      violations.push(`Removed schema "${schemaName}" without major version bump.`);
      continue;
    }

    const currRequired = new Set(currSchema.required ?? []);
    for (const reqField of baseSchema.required) {
      if (!currRequired.has(reqField)) {
        violations.push(
          `Schema "${schemaName}" removed required field "${reqField}".`,
        );
      }
      const baseProp = baseSchema.properties[reqField];
      const currProp = currSchema.properties?.[reqField];
      if (!baseProp) continue;
      if (!currProp) {
        violations.push(
          `Schema "${schemaName}" deleted property definition for "${reqField}".`,
        );
        continue;
      }
      if (baseProp.type && currProp.type && baseProp.type !== currProp.type) {
        violations.push(
          `Schema "${schemaName}.${reqField}" changed type from "${baseProp.type}" to "${currProp.type}".`,
        );
      }
      if (
        typeof baseProp.maxLength === 'number' &&
        typeof currProp.maxLength === 'number' &&
        currProp.maxLength < baseProp.maxLength
      ) {
        violations.push(
          `Schema "${schemaName}.${reqField}" narrowed maxLength (${currProp.maxLength} < ${baseProp.maxLength}).`,
        );
      }
      if (baseProp.enum && currProp.enum) {
        for (const allowed of baseProp.enum) {
          if (!currProp.enum.includes(allowed)) {
            violations.push(
              `Schema "${schemaName}.${reqField}" removed enum value "${allowed}".`,
            );
          }
        }
      }
    }
  }

  return versionBumped ? [] : violations;
}

function runRuntimeAssertions() {
  // 1. Valid message passes
  const goodMsg = validateOutgoingMessage({
    id: 'm1',
    projectId: 'p1',
    role: 'user',
    content: 'Ahoj VORKEI',
    createdAt: '2026-12-27T12:00:00.000Z',
    attachments: [],
  });
  if (!goodMsg.ok) throw new Error(`Expected valid message, got: ${goodMsg.message}`);

  // 2. Oversized image (>5MB) fails safely
  const badImg = validateAttachment({
    id: 'a1',
    kind: 'image',
    name: 'huge.png',
    mimeType: 'image/png',
    sizeBytes: MAX_IMAGE_BYTES + 1,
  });
  if (badImg.ok || badImg.code !== 'PAYLOAD_TOO_LARGE') {
    throw new Error('Oversized image was not rejected with PAYLOAD_TOO_LARGE.');
  }

  // 3. Oversized text (>200KB) fails safely
  const badTxt = validateAttachment({
    id: 'a2',
    kind: 'text',
    name: 'huge.txt',
    mimeType: 'text/plain',
    sizeBytes: MAX_TEXT_BYTES + 1,
  });
  if (badTxt.ok || badTxt.code !== 'PAYLOAD_TOO_LARGE') {
    throw new Error('Oversized text attachment was not rejected with PAYLOAD_TOO_LARGE.');
  }

  // 4. Draft without ownerScope is blocked
  const nullScope = validateAndAuthorizeDraft(
    {
      ownerScope: null,
      projectId: 'p1',
      projectTitle: 'Demo',
      promptDraft: 'test',
      savedAt: '2026-12-27T12:00:00.000Z',
      schemaVersion: 1,
    },
    'account-a',
  );
  if (nullScope.ok || nullScope.code !== 'OWNER_SCOPE_MISMATCH') {
    throw new Error('Draft with null ownerScope was not blocked.');
  }

  // 5. Draft belonging to another account is blocked
  const wrongScope = validateAndAuthorizeDraft(
    {
      ownerScope: 'account-b',
      projectId: 'p1',
      projectTitle: 'Demo',
      promptDraft: 'secret',
      savedAt: '2026-12-27T12:00:00.000Z',
      schemaVersion: 1,
    },
    'account-a',
  );
  if (wrongScope.ok || wrongScope.code !== 'OWNER_SCOPE_MISMATCH') {
    throw new Error('Draft with mismatched ownerScope was not blocked.');
  }

  // 6. Envelope response validation works
  const envelope = parseApiResponse({ ok: true, data: goodMsg.data }, MessageSchema);
  if (!envelope.ok) throw new Error('Valid API envelope failed parsing.');

  // 7. DraftRecord schema smoke check
  const goodDraft = DraftRecordSchema.safeParse({
    ownerScope: 'account-a',
    projectId: 'p1',
    projectTitle: 'Demo',
    promptDraft: 'test',
    savedAt: '2026-12-27T12:00:00.000Z',
    schemaVersion: 1,
  });
  if (!goodDraft.success) throw new Error('Valid DraftRecord failed parsing.');
}

const violations = checkBackwardsCompatibility();
if (violations.length > 0) {
  console.error(
    `Breaking contract change detected without bumping major CONTRACT_VERSION (currently ${CONTRACT_VERSION}):`,
  );
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

runRuntimeAssertions();
console.log(`Contract check PASSED (version ${CONTRACT_VERSION}).`);
