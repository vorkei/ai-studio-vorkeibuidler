import fs from 'node:fs';
import path from 'node:path';
import { createOutputMarkers } from '../../server/generatedHtml.ts';
import { runGeneration, type GenerationOutcome } from '../../server/generation.ts';
import { buildModelRequest } from '../../server/modelRequest.ts';
import { estimateReservation } from '../../server/usageLimits.ts';
import { GenerateRequestSchema, type GenerateRequestContract } from '../../shared/contracts/schemas.ts';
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
  tokens: GenerationOutcome['tokens'];
}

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
  tokens: { input: 0, cached: 0, output: 0, thought: 0 },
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
    history,
  });

/** Calls the real model. Answers are saved at once, so an interrupted run goes on where it stopped. */
export function liveSource(dir: string, apiKey: string, maxUsd: number): Source {
  let spent = 0;
  let reserved = 0;
  fs.mkdirSync(path.join(dir, 'answers'), { recursive: true });
  return async task => {
    const file = answerFile(dir, task);
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Answer;
      spent += saved.usd;
      return saved;
    }
    const markers = createOutputMarkers();
    const model = buildModelRequest(requestFor(task), markers);
    const most = estimateReservation(model.inputChars, model.imageCount) / 1e6;
    if (spent + reserved + most > maxUsd) {
      throw new BudgetSpent(`Ďalšie volanie by mohlo prekročiť strop ${maxUsd} USD (minuté ${spent.toFixed(2)} USD).`);
    }
    reserved += most;
    const answer: Answer = {
      html: null,
      text: '',
      error: null,
      ms: 0,
      usd: 0,
      tokens: { input: 0, cached: 0, output: 0, thought: 0 },
    };
    const startedAt = performance.now();
    try {
      const outcome = await runGeneration({
        apiKey,
        intent: 'code',
        markers,
        model,
        signal: new AbortController().signal,
        send: event => {
          if (event.type === 'text') answer.text += event.delta;
          else if (event.type === 'html') answer.html = event.html;
          else if (event.type === 'error') answer.error = event.error.message;
        },
      });
      answer.usd = outcome.cost / 1e6;
      answer.tokens = outcome.tokens;
      // A call that Google refused says nothing about the quality, so it is not saved as an answer.
      if (outcome.refusedByGoogle) throw new Error(`Google volanie odmietol: ${answer.error}`);
    } finally {
      reserved -= most;
      spent += answer.usd;
    }
    answer.ms = Math.round(performance.now() - startedAt);
    fs.writeFileSync(file, JSON.stringify(answer, null, 1));
    return answer;
  };
}
