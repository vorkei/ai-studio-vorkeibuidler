import { Card, Notice } from '../../components/ui';

/** Nothing here is approved. What nobody has told us stays in square brackets and must not be guessed. */
const PARTS = [
  {
    title: 'Kto údaje spracúva',
    text: 'Prevádzkovateľ: [doplniť názov, sídlo a IČO]. Kontakt pre otázky o údajoch: [doplniť e-mail].',
  },
  {
    title: 'Prečo ich spracúvame',
    text: 'Aby sme ti mohli poskytnúť službu: prihlásenie, ukladanie projektov, tvorbu s AI a export. Právny základ: [doplniť].',
  },
  {
    title: 'Komu ich odovzdávame',
    text: 'Spoločnosti Google (Gemini a Firebase) a, iba ak si ho pripojíš, službe GitHub. Zmluvy a prenos mimo EÚ: [doplniť].',
  },
  {
    title: 'Ako dlho ich držíme',
    text: 'Projekty a účet do chvíle, keď ich zmažeš. Technické záznamy servera bez obsahu zadaní: [doplniť dobu]. Zálohy: [doplniť].',
  },
  {
    title: 'Aké máš práva',
    text: 'Údaje si môžeš stiahnuť a účet zmazať priamo tu. Opravu, obmedzenie alebo námietku pošli na kontakt vyššie. Sťažnosť môžeš podať na Úrad na ochranu osobných údajov Slovenskej republiky.',
  },
];

export function LegalDraft() {
  return (
    <section className="space-y-4" aria-labelledby="account-legal">
      <h2 id="account-legal" className="text-body font-semibold">
        Ochrana osobných údajov
      </h2>
      <Card className="p-4 sm:p-6 space-y-4 text-ui">
        <Notice tone="warn">
          <strong className="font-semibold">NÁVRH – na kontrolu právnikom</strong>
        </Notice>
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
  );
}
