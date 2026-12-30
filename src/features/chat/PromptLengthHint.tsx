import { useId, useState } from 'react';
import { FileText, ListTree } from 'lucide-react';
import { MobileBottomSheet } from '../../components/MobileBottomSheet';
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

  const action =
    'min-h-[44px] sm:min-h-[32px] px-2.5 rounded-[10px] text-[12px] font-medium inline-flex items-center gap-1.5 text-[var(--accent)] hover:bg-white/[0.06] transition-colors';

  return (
    <>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--muted)]">
        {over ? (
          <span role="alert" className="text-[var(--danger)]">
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
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className={action} onClick={() => setFields(parseFields(value))}>
            <ListTree className="w-3.5 h-3.5" aria-hidden="true" />
            Rozdeliť do polí
          </button>
          {over && (
            <button type="button" className={action} onClick={onAttach}>
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              {attachLabel}
            </button>
          )}
        </span>
      </div>

      <MobileBottomSheet open={fields !== null} onClose={() => setFields(null)} title="Rozdeliť zadanie">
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
                <label htmlFor={`${formId}-${field}`} className="block text-[13px] font-medium text-[var(--text)]">
                  {field}
                </label>
                <textarea
                  id={`${formId}-${field}`}
                  rows={3}
                  value={fields[field]}
                  placeholder={FIELD_HINTS[field]}
                  onChange={e => setFields({ ...fields, [field]: e.target.value })}
                  className="mt-1 w-full resize-y rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[14px] leading-[1.45] text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--border-strong)]"
                />
              </div>
            ))}
            <button
              type="submit"
              className="min-h-[44px] rounded-[12px] bg-[var(--text)] text-[var(--bg-canvas)] text-[14px] font-semibold"
            >
              Použiť v zadaní
            </button>
          </form>
        )}
      </MobileBottomSheet>
    </>
  );
}
