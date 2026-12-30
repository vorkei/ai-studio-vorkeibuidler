import type { Interactions } from '@google/genai';
import { detectAppType } from '../shared/appTypes.ts';
import type { GenerateRequestContract, GenerationMode } from '../shared/contracts/schemas.ts';
import { readModel } from './config.ts';
import type { OutputMarkers } from './generatedHtml.ts';
import { readSource } from './patch.ts';
import { outputMode, systemInstructionFor } from './prompts.ts';
import { MAX_OUTPUT_TOKENS } from './usageLimits.ts';

const THINKING_BY_MODE: Record<GenerationMode, 'low' | 'medium' | 'high'> = {
  fast: 'low',
  balanced: 'medium',
  deep: 'high',
};

const LOOKS =
  /[^a-z](?:farb|velkos|zvacs|zmens|vacsi|mensi|pism|nadpis|preklep|premenuj|medzer|okraj|zaobl|zarovna|posun|tucn|ikon|pozadi|text)/;
const WORKS =
  /[^a-z](?:pridaj|umozni|vloz|funkci|uloz|formular|graf|filter|vyhlad|export|import|prihlas|(?:vy|s|pre)pocit|tabulk|stranku|obrazovk|kalendar|rezim|triede|tried)/;

/** „Zmeň farbu nadpisu na modrú“ needs no long thinking. When in doubt it is not a small change. */
export function isSmallEdit(data: GenerateRequestContract): boolean {
  if (!data.currentHtml?.trim() || data.autoRepair || data.approvedPlan || data.attachments.length > 0) return false;
  if (data.intent === 'plan' || data.prompt.length > 160) return false;
  const text = ` ${data.prompt.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()}`;
  return LOOKS.test(text) && !WORKS.test(text);
}

type InputPart = { type: 'text'; text: string } | { type: 'image'; mime_type: string; data: string };

/**
 * Everything one request sends to the model. The server and the quality measurement in scripts/eval
 * both use it, so the measurement tests what people really get.
 */
export function buildModelRequest(
  data: GenerateRequestContract,
  markers: OutputMarkers,
  /** Why the first answer could not be used, and what it was. */
  failed?: { reason: string; answer: string },
) {
  const source = readSource(data);
  // From what changes least to what changes most: Google caches the longest beginning it has seen.
  const input: InputPart[] = [];
  const say = (text: string) => input.push({ type: 'text', text });
  if (data.decisions) say(`Platné rozhodnutia projektu (pri rozpore platí nižší riadok):\n${data.decisions}`);
  if (source) say(`Aktuálne HTML aplikácie:\n${source.text}`);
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
  const expects = source || data.intent === 'plan' ? [] : (detectAppType(data.prompt)?.expects ?? []);
  if (expects.length > 0) {
    say(`Čo ľudia od takejto aplikácie zvyčajne čakajú (zadanie má prednosť):\n${expects.map(item => `- ${item}`).join('\n')}`);
  }
  const title = data.projectTitle?.trim();
  say(`${title ? `Názov projektu: ${title}\n\n` : ''}Aktuálne zadanie používateľa:\n${data.prompt}`);
  if (data.intent !== 'plan') {
    if (failed) {
      say(
        `Tvoje predošlé zmeny sa nedali použiť: ${failed.reason}. Nič sa nezmenilo, pošli všetky zmeny znova. ` +
          `Každý hľadaný úsek skopíruj doslova z HTML a zahrň viac okolitých riadkov, aby bol jedinečný.\n` +
          `Predošlá odpoveď:\n${failed.answer}`,
      );
    }
    say(outputMode(data.intent, data.mode === 'deep', source?.patch ?? false, markers));
  }

  const systemInstruction = systemInstructionFor(data.intent, source !== null, Boolean(data.autoRepair));
  const request = {
    model: readModel(),
    input,
    system_instruction: systemInstruction,
    generation_config: {
      thinking_level: data.mode === 'balanced' && isSmallEdit(data) ? 'low' : THINKING_BY_MODE[data.mode],
      thinking_summaries: 'auto',
      max_output_tokens: MAX_OUTPUT_TOKENS,
    },
    store: false,
    stream: true,
  } satisfies Interactions.InteractionCreateParams.CreateModelInteractionParamsStreaming;

  return {
    request,
    source,
    inputChars: input.reduce(
      (sum, part) => sum + (part.type === 'text' ? part.text.length : 0),
      systemInstruction.length,
    ),
    imageCount: input.filter(part => part.type === 'image').length,
  };
}

export type ModelRequest = ReturnType<typeof buildModelRequest>;
