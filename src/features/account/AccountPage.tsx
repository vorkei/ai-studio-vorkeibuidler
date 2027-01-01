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
    when: 'Keď odošleš zadanie na vytvorenie alebo úpravu, požiadaš o plán alebo spustíš automatickú opravu.',
    sent: [
      'text zadania a názov projektu; pri plánovaní aj schválený plán',
      'kontext z posledných troch výmen rozhovoru a rozhodnutia projektu',
      'kód aplikácie pri jej úprave; rozsah vynechaných vložených dát: [DOPLNIŤ: potvrdiť pri kontrole dátového toku]',
      'priložené obrázky a textové úryvky',
      'popis chyby z náhľadu pri automatickej oprave',
    ],
    note: 'Profilové údaje z Google účtu sa neposielajú ako samostatné polia. Ak ich uvedieš v zadaní alebo prílohe, môžu byť súčasťou odoslaného obsahu.',
  },
  {
    name: 'Google Firebase',
    when: 'Pri prihlásení a synchronizácii projektov do cloudu.',
    sent: [
      'identifikátor účtu, e-mail, meno a profilová fotka, ak ju účet Google poskytne',
      'cloudové projekty, správy a dostupné verzie aplikácií',
      'rozpísaný nápad z domovskej stránky',
      'označenia vymazaných projektov, aby sa neobnovili pri synchronizácii',
      'technický záznam denného limitu AI pod hashom UID; v aktuálnom kóde jeho platnosť vyprší po 2 dňoch [OVERIŤ pred zverejnením]',
    ],
    note: 'Text správy sa ukladá v cloudovom rozhovore a môže obsahovať textový úryvok prílohy. Úplný rozsah ukladania obrázkov a príloh: [DOPLNIŤ: overiť podľa dátového toku].',
  },
  {
    name: 'GitHub',
    when: 'Keď pripojíš GitHub a potom spustíš export.',
    sent: ['vybrané súbory projektu', 'názov a popis repozitára, ktorý zadáš'],
    note: 'Rozhovory a ostatné projekty sa do repozitára neposielajú. Platnosť pripojenia je v aplikácii nastavená na 7 dní alebo do odpojenia; fyzické odstránenie záznamu zo serverového úložiska: [DOPLNIŤ: overiť TTL].',
  },
  {
    name: 'Toto zariadenie',
    when: 'Projekty, rozpísaná práca a nastavenia sa ukladajú aj v prehliadači; časť práce je dostupná bez internetu.',
    sent: ['kópia projektov, rozpísaná práca a nastavenia'],
    note: 'Pri odhlásení aplikácia vymazáva svoje lokálne účtové údaje. Zálohy a údaje mimo úložísk spravovaných aplikáciou: [DOPLNIŤ: potvrdiť rozsah].',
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
          ? { tone: 'ok', text: `Export je pripravený. Počet zahrnutých projektov: ${projects}.` }
          : { tone: 'warn', text: `Export je stiahnutý, ale nepodarilo sa načítať tieto verzie: ${missing.join(', ')}.` },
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
              Stiahneš si export dostupných údajov o účte, projektoch, rozhovoroch a verziách. Ak sa niektorú verziu nepodarí
              načítať, aplikácia to oznámi. ZIP obsahuje aj súbor <span className="font-mono">udaje.json</span>.
            </p>
            <Button
              icon={<Download className="w-4 h-4" aria-hidden="true" />}
              busy={progress !== null}
              disabled={!online || progress !== null}
              onClick={() => void download()}
            >
              Stiahnuť export údajov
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
              Kam sa údaje ukladajú alebo odosielajú
            </h2>
            <p className="text-ui text-muted">
              Technický prehľad podľa aktuálnej implementácie. Úplnosť zoznamu, podmienky poskytovateľov, lehoty a prenosy treba
              potvrdiť pred zverejnením zásad ochrany údajov.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {PLACES.map(({ name, when, sent, note }) => (
              <Card key={name} className="p-4 sm:p-6 space-y-3 text-ui">
                <h3 className="text-body font-semibold">{name}</h3>
                <p className="text-muted">{when}</p>
                <ul className="list-disc pl-4 space-y-1">
                  {sent.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="text-muted">
                  <strong className="font-semibold text-ink">{name === 'Toto zariadenie' ? 'Pri odhlásení:' : 'Poznámka:'}</strong>{' '}
                  {note}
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
              Po potvrdení aplikácia spustí odstránenie účtu VORKEI, cloudových projektov a lokálnej kópie v tomto prehliadači a
              odpojí GitHub. Tvoj účet Google ani existujúce repozitáre na GitHube sa tým nezmažú.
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
        title="Zmazať účet?"
        description="Aplikácia nemá možnosť obnoviť údaje, ktoré úspešne odstráni. Ak si ich chceš ponechať, najprv si stiahni export."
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
