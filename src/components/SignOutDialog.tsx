import { Download } from 'lucide-react';
import { useSignOut } from '../stores/useSignOut';
import { Button, Dialog } from './ui';

/** Appears only when signing out would delete work that is nowhere else. */
export function SignOutDialog() {
  const { step, unsent, backupSaved, cancel, download, leave } = useSignOut();

  if (step === 'checking' || step === 'leaving') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim px-6" role="status">
        <p className="vk-glass rounded-lg px-6 py-5 text-ui text-ink">
          {step === 'checking' ? 'Ukladám poslednú prácu…' : 'Odhlasujem…'}
        </p>
      </div>
    );
  }

  return (
    <Dialog
      open={step === 'confirm'}
      onClose={cancel}
      title="Neodoslaná práca"
      description="Toto je uložené iba v tomto prehliadači. Odhlásenie to vymaže a nedá sa to vrátiť."
      footer={
        <>
          <Button onClick={cancel} data-autofocus>
            Zrušiť
          </Button>
          <Button variant="danger" onClick={() => void leave()}>
            Odhlásiť a vymazať
          </Button>
        </>
      }
    >
      <ul className="rounded-md border border-line divide-y divide-line">
        {unsent.map((item, index) => (
          <li key={index} className="px-4 py-3">
            <div className="text-ui font-medium break-words">{item.title}</div>
            <div className="text-ui text-muted">{item.detail}</div>
          </li>
        ))}
      </ul>
      <Button className="w-full mt-4" icon={<Download className="w-4 h-4" aria-hidden="true" />} onClick={() => void download()}>
        {backupSaved ? 'Stiahnuť zálohu znova' : 'Stiahnuť zálohu'}
      </Button>
    </Dialog>
  );
}
