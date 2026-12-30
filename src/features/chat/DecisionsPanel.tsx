import { useId, useState } from 'react';
import { ListChecks } from 'lucide-react';
import { MAX_DECISIONS_LENGTH } from '../../../shared/contracts';

/** What holds for the whole project. AI reads it with every request, so the person can see and change it. */
export function DecisionsPanel({ list, onSave }: { list: string; onSave: (list: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const fieldId = useId();
  const count = list ? list.split('\n').length : 0;

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(list)}
        className="shrink-0 w-full min-h-[44px] lg:min-h-[36px] px-3.5 border-b border-[var(--border)] flex items-center gap-2 text-[12.5px] text-[var(--muted)] hover:text-[var(--text)] text-left"
      >
        <ListChecks className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Rozhodnutia projektu{count > 0 ? ` (${count})` : ''}</span>
      </button>
    );
  }

  const tooLong = draft.trim().length > MAX_DECISIONS_LENGTH;
  return (
    <form
      className="shrink-0 px-3.5 py-3 border-b border-[var(--border)] bg-[var(--surface)] flex flex-col gap-2"
      onSubmit={event => {
        event.preventDefault();
        if (tooLong) return;
        if (draft.trim() !== list) onSave(draft);
        setDraft(null);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') setDraft(null);
      }}
    >
      <label htmlFor={fieldId} className="text-[13px] font-semibold text-[var(--text)]">
        Rozhodnutia projektu
      </label>
      <p id={`${fieldId}-help`} className="text-[12px] text-[var(--muted)]">
        Čo má platiť pri každej úprave, jedno na riadok. Napríklad: Ceny vždy s DPH.
      </p>
      <textarea
        id={fieldId}
        aria-describedby={`${fieldId}-help`}
        aria-invalid={tooLong}
        autoFocus
        rows={5}
        value={draft}
        onChange={event => setDraft(event.target.value)}
        className="w-full rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[16px] lg:text-[13.5px] text-[var(--text)] resize-y"
      />
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[11.5px] tabular-nums ${tooLong ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>
          {draft.trim().length} / {MAX_DECISIONS_LENGTH}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setDraft(null)}
            className="min-h-[44px] lg:min-h-[32px] px-3 rounded-[10px] border border-[var(--border-strong)] text-[12.5px] text-[var(--text)]"
          >
            Zrušiť
          </button>
          <button
            type="submit"
            disabled={tooLong}
            className="min-h-[44px] lg:min-h-[32px] px-3 rounded-[10px] bg-[var(--accent)] text-[var(--accent-ink)] text-[12.5px] font-semibold disabled:opacity-45"
          >
            Uložiť
          </button>
        </div>
      </div>
    </form>
  );
}
