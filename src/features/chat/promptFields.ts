/** Optional parts of a long request. Clear parts give AI a better base than one long text. */
export const PROMPT_FIELDS = ['Účel', 'Údaje', 'Funkcie', 'Obmedzenia'] as const;
export type PromptField = (typeof PROMPT_FIELDS)[number];
export type PromptFields = Record<PromptField, string>;

/** From this length the form offers to split the text; the counter appears near the limit. */
export const SPLIT_OFFER_LENGTH = 4_000;
export const COUNTER_FROM_LENGTH = 7_200;

/** Splits a text by the headings `composeFields` writes; text before them belongs to the purpose. */
export function parseFields(text: string): PromptFields {
  const fields: PromptFields = { Účel: '', Údaje: '', Funkcie: '', Obmedzenia: '' };
  let current: PromptField = 'Účel';
  const lines: Record<PromptField, string[]> = { Účel: [], Údaje: [], Funkcie: [], Obmedzenia: [] };
  for (const line of text.split('\n')) {
    const heading = PROMPT_FIELDS.find(field => line.trim() === `${field}:`);
    if (heading) current = heading;
    else lines[current].push(line);
  }
  for (const field of PROMPT_FIELDS) fields[field] = lines[field].join('\n').trim();
  return fields;
}

export function composeFields(fields: PromptFields): string {
  return PROMPT_FIELDS.filter(field => fields[field].trim())
    .map(field => `${field}:\n${fields[field].trim()}`)
    .join('\n\n');
}
