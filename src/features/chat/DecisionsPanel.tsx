import { useId, useState } from 'react';
import { ListChecks } from 'lucide-react';
import { MAX_DECISIONS_LENGTH } from '../../../shared/contracts';
import { Button, Textarea } from '../../components/ui';
import { useHoldUpdate } from '../../services/appUpdate';

/** What holds for the whole project. AI reads it with every request, so the person can see and change it. */
export function DecisionsPanel({ list, onSave }: { list: string; onSave: (list: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  useHoldUpdate(draft !== null && draft !== list);
  const fieldId = useId();
  const count = list ? list.split('\n').length : 0;

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(list)}
        className="shrink-0 w-full min-h-9 px-4 border-b border-line flex items-center gap-2 text-ui text-muted hover:text-ink text-left"
      >
        <ListChecks className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Rozhodnutia projektu{count > 0 ? ` (${count})` : ''}</span>
      </button>
    );
  }

  const tooLong = draft.trim().length > MAX_DECISIONS_LENGTH;
  return (
    <form
      className="shrink-0 px-4 py-3 border-b border-line bg-surface flex flex-col gap-2"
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
      <label htmlFor={fieldId} className="text-ui font-semibold text-ink">
        Rozhodnutia projektu
      </label>
      <p id={`${fieldId}-help`} className="text-caption text-muted">
        Čo má platiť pri každej úprave, jedno na riadok. Napríklad: Ceny vždy s DPH.
      </p>
      <Textarea
        id={fieldId}
        aria-describedby={`${fieldId}-help`}
        aria-invalid={tooLong}
        autoFocus
        rows={5}
        value={draft}
        onChange={event => setDraft(event.target.value)}
      />
      <div className="flex items-center justify-between gap-2">
        <span className={`text-caption tabular-nums ${tooLong ? 'text-danger' : 'text-muted'}`}>
          {draft.trim().length} / {MAX_DECISIONS_LENGTH}
        </span>
        <div className="flex gap-2">
          <Button onClick={() => setDraft(null)}>Zrušiť</Button>
          <Button type="submit" variant="primary" disabled={tooLong}>
            Uložiť
          </Button>
        </div>
      </div>
    </form>
  );
}
