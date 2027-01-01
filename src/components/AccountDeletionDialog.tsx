import { useAccountDeletion } from '../stores/useAccountDeletion';
import { Button, Dialog } from './ui';

/** Follows the deletion of the account after its page is gone. */
export function AccountDeletionDialog() {
  const { step, start } = useAccountDeletion();

  if (step === 'running') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim px-6" role="status">
        <p className="vk-glass rounded-lg px-6 py-5 text-ui text-ink">Mažem účet a údaje. Nezatváraj túto stránku…</p>
      </div>
    );
  }

  // The rest of the data must be read again, so closing starts the app from the beginning.
  const close = () => window.location.reload();
  return (
    <Dialog
      open={step === 'failed'}
      onClose={close}
      title="Zmazanie sa nedokončilo"
      description="Účet ešte existuje a časť údajov už môže byť zmazaná. Skontroluj pripojenie a skús to znova; aplikácia bude v mazaní pokračovať."
      width="sm"
      footer={
        <>
          <Button onClick={close}>Zavrieť</Button>
          <Button variant="danger" onClick={() => void start()} data-autofocus>
            Skúsiť znova
          </Button>
        </>
      }
    />
  );
}
