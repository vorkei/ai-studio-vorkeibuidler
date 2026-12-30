import { useId, useState } from 'react';
import { FileText, ListTree } from 'lucide-react';
import { Button, Dialog, Textarea } from '../../components/ui';
import { MAX_PROMPT_LENGTH } from '../../../shared/contracts';
import { formatCount } from '../../lib/utils';
import {
  COUNTER_FROM_LENGTH,
  PROMPT_FIELDS,
  SPLIT_OFFER_LENGTH,
  composeFields,
  parseFields,
  type PromptFields,
} from './promptFields';

const FIELD_HINTS: Record<(typeof PROMPT_FIELDS)[number], string> = {
  Účel: 'Čo má aplikácia vyriešiť a pre koho',
  Údaje: 'Čo sa v nej eviduje a ukladá',
  Funkcie: 'Čo v nej má človek vedieť spraviť',
  Obmedzenia: 'Čo v nej byť nemá, vzhľad, pravidlá',
};

export interface PromptLengthHintProps {
  value: string;
  onChange: (value: string) => void;
  /** Turns the whole text into an attached file. */
  onAttach: () => void;
  attachLabel?: string;
}

/** Shown under a long request: how much fits, and what to do with the rest. */
export function PromptLengthHint({
  value,
  onChange,
  onAttach,
  attachLabel = 'Priložiť ako súbor',
}: PromptLengthHintProps) {
  const [fields, setFields] = useState<PromptFields | null>(null);
  const formId = useId();
  const length = value.trim().length;
  const over = length > MAX_PROMPT_LENGTH;
  if (length <= SPLIT_OFFER_LENGTH && !fields) return null;

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
        {over ? (
          <span role="alert" className="text-danger">
            Zadanie má {formatCount(length)} znakov, zmestí sa {formatCount(MAX_PROMPT_LENGTH)}. Skráť ho alebo
            ho prilož ako súbor.
          </span>
        ) : (
          <span>
            {length >= COUNTER_FROM_LENGTH
              ? `${formatCount(length)} / ${formatCount(MAX_PROMPT_LENGTH)} znakov`
              : 'Dlhé zadanie môžeš rozdeliť, AI sa v ňom lepšie vyzná.'}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            icon={<ListTree className="w-4 h-4" aria-hidden="true" />}
            onClick={() => setFields(parseFields(value))}
          >
            Rozdeliť do polí
          </Button>
          {over && (
            <Button variant="ghost" icon={<FileText className="w-4 h-4" aria-hidden="true" />} onClick={onAttach}>
              {attachLabel}
            </Button>
          )}
        </span>
      </div>

      <Dialog open={fields !== null} onClose={() => setFields(null)} title="Rozdeliť zadanie">
        {fields && (
          <form
            className="flex flex-col gap-3"
            onSubmit={e => {
              e.preventDefault();
              onChange(composeFields(fields));
              setFields(null);
            }}
          >
            {PROMPT_FIELDS.map(field => (
              <div key={field}>
                <label htmlFor={`${formId}-${field}`} className="block text-ui font-medium text-ink">
                  {field}
                </label>
                <Textarea
                  id={`${formId}-${field}`}
                  rows={3}
                  value={fields[field]}
                  placeholder={FIELD_HINTS[field]}
                  onChange={e => setFields({ ...fields, [field]: e.target.value })}
                  className="mt-1"
                />
              </div>
            ))}
            <Button type="submit" variant="primary" size="md">
              Použiť v zadaní
            </Button>
          </form>
        )}
      </Dialog>
    </>
  );
}
