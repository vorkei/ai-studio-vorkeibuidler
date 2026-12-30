import type { Interactions } from '@google/genai';
import { detectAppType } from '../shared/appTypes.ts';
import type { GenerateRequestContract, GenerationMode } from '../shared/contracts/schemas.ts';
import { formatOutputMarkers, type OutputMarkers } from './generatedHtml.ts';
import { outputMode, systemInstructionFor } from './prompts.ts';
import { MAX_OUTPUT_TOKENS } from './usageLimits.ts';

const MODEL_NAME = 'gemini-helium';

const THINKING_BY_MODE: Record<GenerationMode, 'low' | 'medium' | 'high'> = {
  fast: 'low',
  balanced: 'medium',
  deep: 'high',
};

type InputPart = { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string };

/**
 * Everything one request sends to the model. The server and the quality measurement in scripts/eval
 * both use it, so the measurement tests what people really get.
 */
export function buildModelRequest(data: GenerateRequestContract, markers: OutputMarkers) {
  const hasCurrentHtml = typeof data.currentHtml === 'string' && data.currentHtml.trim().length > 0;

  // From what changes least to what changes most: Google caches the longest beginning it has seen.
  const input: InputPart[] = [];
  const say = (text: string) => input.push({ type: 'text', text });
  if (data.decisions) say(`Platné rozhodnutia projektu (pri rozpore platí nižší riadok):\n${data.decisions}`);
  if (hasCurrentHtml) say(`Aktuálne HTML aplikácie:\n${data.currentHtml}`);
  if (data.history && data.history.length > 0) {
    const turns = data.history
      .slice(-6)
      .map(turn => `${turn.role === 'user' ? 'Používateľ' : 'VORKEI'}: ${turn.content}`);
    say(`Posledné správy:\n${turns.join('\n')}`);
  }
  for (const att of data.attachments) {
    if (att.kind === 'text' && att.textContent) say(`[Textová príloha: ${att.name}]\n${att.textContent}`);
    if (att.kind === 'image' && att.dataBase64) {
      input.push({ type: 'image', mime_type: att.mimeType, data: att.dataBase64 });
    }
  }
  if (data.approvedPlan) say(`Plán, ktorý používateľ schválil:\n${data.approvedPlan}`);
  const expects = hasCurrentHtml || data.intent === 'plan' ? [] : (detectAppType(data.prompt)?.expects ?? []);
  if (expects.length > 0) {
    say(`Čo ľudia od takejto aplikácie zvyčajne čakajú (zadanie má prednosť):\n${expects.map(item => `- ${item}`).join('\n')}`);
  }
  const title = data.projectTitle?.trim();
  say(`${title ? `Názov projektu: ${title}\n\n` : ''}Aktuálne zadanie používateľa:\n${data.prompt}`);
  if (data.intent !== 'plan') {
    const mode = outputMode(data.intent, data.mode === 'deep');
    say(`${mode}\n${formatOutputMarkers(markers)}`);
  }

  const systemInstruction = systemInstructionFor(data.intent, hasCurrentHtml, Boolean(data.autoRepair));
  const request = {
    model: MODEL_NAME,
    input,
    system_instruction: systemInstruction,
    generation_config: {
      thinking_level: THINKING_BY_MODE[data.mode],
      thinking_summaries: 'auto',
      max_output_tokens: MAX_OUTPUT_TOKENS,
    },
    store: false,
    stream: true,
  } satisfies Interactions.InteractionCreateParams.CreateModelInteractionParamsStreaming;

  return {
    request,
    inputChars: input.reduce(
      (sum, part) => sum + (part.type === 'text' ? part.text.length : 0),
      systemInstruction.length,
    ),
    imageCount: input.filter(part => part.type === 'image').length,
  };
}

export type ModelRequest = ReturnType<typeof buildModelRequest>;
