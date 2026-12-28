import { useState } from 'react';
import { authApi } from '../../services/auth';

const errors: Record<string, string> = {
  rate_limit: 'Priveľa pokusov. Skús to o chvíľu znova.',
  unauthenticated: 'Relácia vypršala. Znovu sa prihlás.',
  email_not_configured: 'Odosielanie e-mailov teraz nie je dostupné. Skús to neskôr.',
  network_error: 'Spojenie sa prerušilo. Správa mohla odísť; skontroluj schránku a potom to skús znova.'
};

/* Zobrazuje sa iba účtu, o ktorom server potvrdil, že e-mail ešte nie je overený. */
export function VerifyEmailCard({ email }: { email: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const resend = async () => {
    setBusy(true);
    setResult(null);
    const res = await authApi.resendVerification();
    setResult(res.ok
      ? { ok: true, text: 'Správu sme odoslali. Otvor odkaz v tomto prehliadači do 24 hodín; platí iba najnovší. Pozri aj spam.' }
      : { ok: false, text: errors[res.error ?? ''] ?? 'Správu sa nepodarilo odoslať. Skús to neskôr.' });
    setBusy(false);
  };
  return <section className="project-storage billing-card" aria-label="Overenie e-mailu">
    <p><b>E-mail ešte nie je overený</b> · {email}</p>
    <button disabled={busy} onClick={() => void resend()}>{busy ? 'Odosielam…' : 'Poslať overovací e-mail znova'}</button>
    {result && <p role={result.ok ? 'status' : 'alert'}>{result.text}</p>}
  </section>;
}
