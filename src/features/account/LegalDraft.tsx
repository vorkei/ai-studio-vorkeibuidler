import { Card, Notice } from '../../components/ui';

/** Nothing here is approved. What nobody has told us stays in square brackets and must not be guessed. */
const PARTS = [
  {
    title: 'Prevádzkovateľ a kontakt',
    text: 'Právny názov, sídlo, IČO a kontaktný e-mail: [DOPLNIŤ: potvrdí prevádzkovateľ]. Zodpovedná osoba, ak je určená: [DOPLNIŤ: potvrdiť].',
  },
  {
    title: 'Aké údaje spracúvame a načo',
    text: 'Podľa použitej funkcie ide o údaje účtu, projekty, rozhovory a obsah zadaní alebo príloh. Úplný zoznam vrátane technických údajov: [DOPLNIŤ: prevádzkovateľ overí podľa dátových tokov]. Účel a právny základ pre každý účel samostatne: [DOPLNIŤ: prevádzkovateľ po právnej kontrole].',
  },
  {
    title: 'Dodávatelia a prenosy',
    text: 'Aktuálna implementácia používa Google Gemini na spracovanie požiadaviek, Firebase na prihlásenie a cloudové údaje a GitHub pri používateľom spustenom exporte. Právne názvy dodávateľov, ich roly, subdodávatelia, krajiny spracúvania a prípadné prenosy: [DOPLNIŤ: overiť podľa zmlúv a nastavení služieb].',
  },
  {
    title: 'Úložiská v prehliadači',
    text: 'Aplikácia používa úložiská prehliadača na lokálne projekty a obnovu práce. Zoznam cookies, localStorage, sessionStorage a IndexedDB, ich účely a lehoty: [DOPLNIŤ: potvrdiť úplným auditom].',
  },
  {
    title: 'Lehoty uchovávania a mazanie',
    text: 'Projekty môžeš zmazať v aplikácii. Aktuálny kód nastavuje platnosť GitHub pripojenia na 7 dní, záznamu denného limitu AI na 2 dni a súhrnného denného limitu nákladov na 40 dní. Tieto technické lehoty, fyzické odstránenie záznamov, logy, zálohy a lehoty u dodávateľov: [DOPLNIŤ: potvrdiť pred zverejnením].',
  },
  {
    title: 'Tvoje práva a sťažnosť',
    text: 'Rozsah práv, podmienky ich uplatnenia, postup a kontaktné údaje dozorného orgánu: [DOPLNIŤ: pripraviť a skontrolovať právnikom].',
  },
  {
    title: 'Spracúvanie pomocou AI',
    text: 'Rozsah údajov odosielaných modelu, pravidlá ich ďalšieho spracúvania a informácia o prípadnom automatizovanom rozhodovaní alebo profilovaní: [DOPLNIŤ: potvrdiť prevádzkovateľom a právnikom].',
  },
];

export function LegalDraft() {
  return (
    <>
      <section className="space-y-4" aria-labelledby="account-legal">
        <h2 id="account-legal" className="text-body font-semibold">
          Ochrana osobných údajov
        </h2>
        <Card className="p-4 sm:p-6 space-y-4 text-ui">
          <Notice tone="warn">
            <strong className="font-semibold">NÁVRH – na kontrolu právnikom</strong>
          </Notice>
          <p className="text-muted">
            Tento návrh nie je úplným ani schváleným oznámením. Označené údaje treba doplniť alebo overiť pred zverejnením.
          </p>
          <dl className="space-y-4">
            {PARTS.map(({ title, text }) => (
              <div key={title} className="space-y-1">
                <dt className="font-semibold">{title}</dt>
                <dd className="text-muted">{text}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </section>

      <section className="space-y-4" aria-labelledby="account-terms">
        <h2 id="account-terms" className="text-body font-semibold">
          Podmienky používania a limity AI
        </h2>
        <Card className="p-4 sm:p-6 space-y-4 text-ui">
          <Notice tone="warn">
            <strong className="font-semibold">PRACOVNÝ ZOZNAM – podmienky nie sú doplnené</strong>
          </Notice>
          <ul className="list-disc pl-4 space-y-2 text-muted">
            <li>
              Pravidlá používania, práva k zadaniam a výstupom AI: [DOPLNIŤ: prevádzkovateľ potvrdí a právnik skontroluje].
            </li>
            <li>
              Limity generovania, prípadné ceny, dostupnosť služby a postup pri chybe: [DOPLNIŤ: potvrdiť podľa skutočnej
              prevádzky].
            </li>
            <li>
              Hranice použitia AI výstupov a potreba odbornej kontroly: [DOPLNIŤ: pripraviť bez neoverených garancií].
            </li>
          </ul>
        </Card>
      </section>
    </>
  );
}
