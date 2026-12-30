import { useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { errorKind } from '../../../shared/errorKind';
import { Button, Card, Dialog, Input, Notice } from '../../components/ui';
import { downloadAccountData } from '../../services/account';
import type { ActiveAccountInfo } from '../../services/auth';
import { useOnline } from '../../services/useOnline';
import { useAccountDeletion } from '../../stores/useAccountDeletion';
import { LegalDraft } from './LegalDraft';

const PLACES = [
  {
    name: 'Google Gemini',
    when: 'Keď pošleš zadanie, chceš plán alebo sa vytvorená appka sama opravuje.',
    sent: [
      'text zadania, názov projektu a schválený plán',
      'posledné tri výmeny z rozhovoru a zoznam rozhodnutí projektu',
      'kód appky, ktorú upravuješ, bez veľkých vložených obrázkov a dát',
      'obrázky a texty, ktoré priložíš',
      'popis chyby, ktorú appka v náhľade nahlásila',
    ],
    not: 'Tvoje meno, e-mail ani číslo účtu, pokiaľ ich sám nenapíšeš do zadania alebo príloh.',
  },
  {
    name: 'Google Firebase',
    when: 'Stále, keď si prihlásený. Drží tvoj účet a projekty, aby si ich mal na každom zariadení.',
    sent: [
      'e-mail, meno a adresa profilovej fotky z účtu Google',
      'projekty, rozhovory a všetky verzie s kódom',
      'rozpísaný nápad z domovskej stránky',
      'čísla vymazaných projektov, aby sa nevrátili z iného zariadenia',
      'počet dnešných požiadaviek na AI pod označením, z ktorého sa účet nedá prečítať, najviac dva dni',
    ],
    not: 'Obsah príloh v plnej veľkosti. V rozhovore ostane iba ich názov a krátka ukážka.',
  },
  {
    name: 'GitHub',
    when: 'Iba keď ho pripojíš a sám spustíš export.',
    sent: ['súbory verzie, ktorú exportuješ', 'názov a popis repozitára, ktorý zadáš'],
    not: 'Rozhovory a ostatné projekty. Prístup ku GitHubu držíme zašifrovaný najviac 7 dní alebo do odpojenia.',
  },
  {
    name: 'Toto zariadenie',
    when: 'Aby appka fungovala aj bez internetu a nič sa nestratilo.',
    sent: ['kópia projektov, rozpísaná práca a nastavenia'],
    not: 'Z účtu tu nič neostane.',
  },
];

const CONFIRM_WORD = 'VYMAZAŤ';

export function AccountPage({ account }: { account: ActiveAccountInfo }) {
  const online = useOnline();
  const startDeletion = useAccountDeletion(s => s.start);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');

  const download = async () => {
    setResult(null);
    setProgress('Pripravujem…');
    try {
      const { projects, missing } = await downloadAccountData((done, all) => setProgress(`Projekt ${done + 1} z ${all}…`));
      setResult(
        missing.length === 0
          ? { tone: 'ok', text: `Hotovo. V súbore ZIP sú všetky údaje, počet projektov: ${projects}.` }
          : { tone: 'warn', text: `Súbor je stiahnutý, ale obsah týchto verzií sa nenašiel: ${missing.join(', ')}.` },
      );
    } catch (err) {
      console.warn('Export údajov zlyhal:', errorKind(err));
      setResult({ tone: 'error', text: 'Údaje sa nepodarilo načítať celé, preto sa nič nestiahlo. Skús to znova.' });
    } finally {
      setProgress(null);
    }
  };

  const closeDialog = () => {
    setAsking(false);
    setTyped('');
  };
  const confirmed = typed.trim().toLocaleUpperCase('sk') === CONFIRM_WORD;

  return (
    <main className="flex-1 min-h-0 overflow-y-auto vk-scroll-clean bg-canvas px-4 sm:px-6 py-6 sm:py-10 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="max-w-3xl mx-auto space-y-8">
        <header className="space-y-2">
          <h1 className="text-title font-bold tracking-tight">Účet a údaje</h1>
          <p className="text-body text-muted break-words">
            {account.displayName}
            {account.email ? ` · ${account.email}` : ''}
          </p>
        </header>

        {!online && <Notice tone="offline">Na export a zmazanie účtu treba pripojenie na internet.</Notice>}

        <section className="space-y-4" aria-labelledby="account-data">
          <h2 id="account-data" className="text-body font-semibold">
            Tvoje údaje
          </h2>
          <Card className="p-4 sm:p-6 flex flex-col items-start gap-4">
            <p className="text-ui text-muted">
              Stiahneš si všetky projekty s každou verziou, rozhovory, rozpísané nápady a údaje o účte. Appky sa dajú otvoriť aj bez
              VORKEI, záznamy sú v súbore <span className="font-mono">udaje.json</span>.
            </p>
            <Button
              icon={<Download className="w-4 h-4" aria-hidden="true" />}
              busy={progress !== null}
              disabled={!online || progress !== null}
              onClick={() => void download()}
            >
              Stiahnuť všetky údaje
            </Button>
            <p role="status" className="text-ui text-muted empty:hidden">
              {progress}
            </p>
            {result && (
              <Notice tone={result.tone} role={result.tone === 'error' ? 'alert' : 'status'} className="w-full">
                {result.text}
              </Notice>
            )}
          </Card>
        </section>

        <section className="space-y-4" aria-labelledby="account-places">
          <div className="space-y-1">
            <h2 id="account-places" className="text-body font-semibold">
              Čo kam odchádza
            </h2>
            <p className="text-ui text-muted">Nič iné z tvojej práce VORKEI nikam neposiela.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {PLACES.map(({ name, when, sent, not }) => (
              <Card key={name} className="p-4 sm:p-6 space-y-3 text-ui">
                <h3 className="text-body font-semibold">{name}</h3>
                <p className="text-muted">{when}</p>
                <ul className="list-disc pl-4 space-y-1">
                  {sent.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="text-muted">
                  <strong className="font-semibold text-ink">{name === 'Toto zariadenie' ? 'Po odhlásení:' : 'Neodchádza:'}</strong> {not}
                </p>
              </Card>
            ))}
          </div>
        </section>

        <LegalDraft />

        <section className="space-y-4" aria-labelledby="account-delete">
          <h2 id="account-delete" className="text-body font-semibold">
            Zmazať účet
          </h2>
          <Card className="p-4 sm:p-6 space-y-4">
            <p className="text-ui text-muted">
              Natrvalo zmaže účet VORKEI, všetky projekty, verzie a rozhovory v cloude aj v tomto prehliadači a odpojí GitHub.
              Repozitáre na GitHube a tvoj účet Google ostanú bez zmeny.
            </p>
            <Button
              variant="danger"
              icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
              disabled={!online || progress !== null}
              onClick={() => setAsking(true)}
            >
              Zmazať účet
            </Button>
          </Card>
        </section>
      </div>

      <Dialog
        open={asking}
        onClose={closeDialog}
        title="Natrvalo zmazať účet?"
        description="Nedá sa to vrátiť a nikto ti údaje neobnoví. Ak ich chceš, najprv si ich stiahni."
        width="sm"
        footer={
          <>
            <Button onClick={closeDialog}>Zrušiť</Button>
            <Button
              variant="danger"
              disabled={!confirmed}
              onClick={() => {
                closeDialog();
                void startDeletion();
              }}
            >
              Zmazať navždy
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-2 text-ui">
          <span>
            Napíš <strong className="font-semibold">{CONFIRM_WORD}</strong>, aby bolo jasné, že to chceš:
          </span>
          <Input
            value={typed}
            onChange={e => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="w-full"
            data-autofocus
          />
        </label>
        <p className="mt-3 text-ui text-muted">Google ťa môže požiadať o nové prihlásenie.</p>
      </Dialog>
    </main>
  );
}
