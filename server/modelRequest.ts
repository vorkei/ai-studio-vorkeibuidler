import type { Interactions } from '@google/genai';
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

  const sections: string[] = [];
  if (data.projectTitle?.trim()) sections.push(`Názov projektu: ${data.projectTitle.trim()}`);
  if (data.decisions) sections.push(`Platné rozhodnutia projektu (pri rozpore platí nižší riadok):\n${data.decisions}`);
  if (data.history && data.history.length > 0) {
    sections.push(
      'Predchádzajúca konverzácia:\n' +
        data.history
          .slice(-6)
          .map(turn => `${turn.role === 'user' ? 'Používateľ' : 'VORKEI'}: ${turn.content}`)
          .join('\n'),
    );
  }
  if (hasCurrentHtml) sections.push(`Aktuálne HTML aplikácie (currentHtml):\n${data.currentHtml}`);
  for (const att of data.attachments) {
    if (att.kind === 'text' && att.textContent) {
      sections.push(`[Textová príloha: ${att.name}]\n${att.textContent}`);
    }
  }
  if (data.approvedPlan) sections.push(`Plán, ktorý používateľ schválil:\n${data.approvedPlan}`);
  sections.push(`Aktuálne zadanie používateľa:\n${data.prompt}`);

  const input: InputPart[] = [{ type: 'text', text: sections.join('\n\n') }];
  for (const att of data.attachments) {
    if (att.kind === 'image' && att.dataBase64) {
      input.push({ type: 'image', mime_type: att.mimeType, data: att.dataBase64 });
    }
  }
  if (data.intent !== 'plan') {
    const mode = outputMode(data.intent, data.mode === 'deep');
    input.push({ type: 'text', text: `${mode}\n${formatOutputMarkers(markers)}` });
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
