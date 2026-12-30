import fs from 'node:fs';
import path from 'node:path';
import { answerRequest, prepareCall, type AnswerInput } from '../../server/answer.ts';
import type { GenerationOutcome } from '../../server/generation.ts';
import { GenerateRequestSchema, type GenerateRequestContract } from '../../shared/contracts/schemas.ts';
import { improveVersion, REPAIRS_BY_MODE, type AppHealth } from '../../src/features/workspace/autoRepair.ts';
import { describeLostParts } from '../../src/features/workspace/lostParts.ts';
import { repairPrompt } from '../../src/features/workspace/previewCheck.ts';
import { conversationFor } from '../../src/features/chat/projectContext.ts';
import type { EvalCase, Step } from './cases.ts';
import { REFERENCE_APPS } from './referenceApps.ts';

/** One saved answer. It holds the generated app, never a key or anything about a person. */
export interface Answer {
  html: string | null;
  text: string;
  /** What the person would see instead of an app. */
  error: string | null;
  ms: number;
  usd: number;
  /** How many times the automatic check asked for a repair. */
  repairs: number;
  /** What the person is told about after an edit. */
  lostParts: boolean;
  tokens: GenerationOutcome['tokens'];
}

const NO_TOKENS = { input: 0, cached: 0, output: 0, thought: 0 };

export interface Task {
  evalCase: EvalCase;
  step: Step;
  repeat: number;
  /** The newest good version, or null before the first one. */
  previous: string | null;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export type Source = (task: Task) => Promise<Answer>;

export class BudgetSpent extends Error {}

const answerFile = (dir: string, { evalCase, step, repeat }: Task) =>
  path.join(dir, 'answers', `${evalCase.id}-${repeat + 1}-${step}.json`);

/** The apps written by hand; free, and it shows that the whole measurement works. */
export const referenceSource: Source = async ({ evalCase, step }) => ({
  html: REFERENCE_APPS[evalCase.id].build(step === 'edit2'),
  text: 'Vzorová appka.',
  error: null,
  ms: 0,
  usd: 0,
  repairs: 0,
  lostParts: false,
  tokens: NO_TOKENS,
});

export function replaySource(dir: string): Source {
  return async task => {
    const file = answerFile(dir, task);
    if (!fs.existsSync(file)) throw new Error(`Chýba uložená odpoveď ${file}.`);
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Answer;
  };
}

/** The same request the app sends, checked by the same schema. */
export const requestFor = ({ evalCase, step, previous, history }: Task): GenerateRequestContract =>
  GenerateRequestSchema.parse({
    projectId: `eval-${evalCase.id}`,
    projectTitle: evalCase.title,
    prompt: evalCase[step],
    mode: 'balanced',
    intent: 'code',
    currentHtml: previous,
    history: conversationFor(
      history.map(({ role, content }) => ({ role, text: content })),
      previous !== null,
      '',
    ),
  });

/** One answer the way the server makes it. `buyRetry` keeps a second call within the budget. */
async function askModel(input: Pick<AnswerInput, 'apiKey' | 'data' | 'first' | 'buyRetry'>): Promise<Answer> {
  const answer: Answer = { html: null, text: '', error: null, ms: 0, usd: 0, repairs: 0, lostParts: false, tokens: { ...NO_TOKENS } };
  const outcomes = await answerRequest({
    ...input,
    signal: new AbortController().signal,
    send: event => {
      if (event.type === 'text') answer.text += event.delta;
      else if (event.type === 'html') answer.html = event.html;
      else if (event.type === 'error') answer.error = event.error.message;
      else if (event.type === 'done') answer.lostParts = Boolean(event.lost && describeLostParts(event.lost));
    },
  });
  for (const outcome of outcomes) {
    answer.usd += outcome.cost / 1e6;
    addTokens(answer.tokens, outcome.tokens);
  }
  // A call that Google refused says nothing about the quality, so it is not saved as an answer.
  if (outcomes.at(-1)?.refusedByGoogle) throw new Error(`Google volanie odmietol: ${answer.error}`);
  return answer;
}

function addTokens(sum: Answer['tokens'], more: Answer['tokens']): void {
  for (const key of ['input', 'cached', 'output', 'thought'] as const) sum[key] += more[key];
}

export type Ask = typeof askModel;

/**
 * Calls the real model and repairs the answer the way the app does. Answers are saved at once, so an
 * interrupted run goes on where it stopped.
 */
export function liveSource(
  dir: string,
  apiKey: string,
  maxUsd: number,
  check: (html: string) => Promise<AppHealth>,
  ask: Ask = askModel,
): Source {
  let spent = 0;
  let reserved = 0;
  const askWithinBudget = async (data: GenerateRequestContract) => {
    let held = 0;
    const hold = (micros: number) => {
      const most = micros / 1e6;
      if (spent + reserved + most > maxUsd) return false;
      reserved += most;
      held += most;
      return true;
    };
    const first = prepareCall(data);
    if (!hold(first.reservation)) {
      throw new BudgetSpent(`Ďalšie volanie by mohlo prekročiť strop ${maxUsd} USD (minuté ${spent.toFixed(2)} USD).`);
    }
    let cost: number | null = null;
    try {
      const answer = await ask({ apiKey, data, first, buyRetry: async micros => hold(micros) });
      cost = answer.usd;
      return answer;
    } finally {
      reserved -= held;
      // Without a result nobody knows the price, so the whole estimate counts as spent.
      spent += cost ?? held;
    }
  };

  fs.mkdirSync(path.join(dir, 'answers'), { recursive: true });
  return async task => {
    const file = answerFile(dir, task);
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Answer;
      spent += saved.usd;
      return saved;
    }
    const startedAt = performance.now();
    const request = requestFor(task);
    const answer = await askWithinBudget(request);
    if (answer.html) {
      const improved = await improveVersion(answer.html, REPAIRS_BY_MODE[request.mode], {
        check,
        repair: async (html, issues) => {
          const repaired = await askWithinBudget({
            ...request,
            prompt: repairPrompt(issues),
            currentHtml: html,
            history: undefined,
            autoRepair: true,
          });
          answer.usd += repaired.usd;
          addTokens(answer.tokens, repaired.tokens);
          return repaired.lostParts ? null : repaired.html;
        },
      });
      answer.html = improved.html;
      answer.repairs = improved.attempts;
    }
    answer.ms = Math.round(performance.now() - startedAt);
    fs.writeFileSync(file, JSON.stringify(answer, null, 1));
    return answer;
  };
}
