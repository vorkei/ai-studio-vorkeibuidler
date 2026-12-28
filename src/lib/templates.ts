export type AppKind = 'saas' | 'kanban' | 'dashboard' | 'settings';

export const KIND_INFO: Record<AppKind, { name: string; file: string; summary: string }> = {
  saas: {
    name: 'Web pre štúdio',
    file: 'index.html',
    summary: 'Prezentačný web s ponukou služieb, portfóliom a kontaktným formulárom.',
  },
  kanban: {
    name: 'Kanban nástenka',
    file: 'src/Board.tsx',
    summary: 'Prehľad úloh rozdelený do troch stĺpcov s rýchlym presunom kariet.',
  },
  dashboard: {
    name: 'CRM prehľad',
    file: 'src/Dashboard.tsx',
    summary: 'Obchodný prehľad s metrikami, kontaktmi a stavom rozpracovaných ponúk.',
  },
  settings: {
    name: 'Blog a články',
    file: 'src/Articles.tsx',
    summary: 'Čistý zoznam článkov s editorom poznámok a kategóriami.',
  },
};

export const SNIPPETS: Record<AppKind, string> = {
  saas: '<main class="studio"><h1>Štúdio</h1><p>Návrh webu pripravený.</p></main>',
  kanban: '<section class="board"><div>Na spracovanie</div><div>Rozpracované</div><div>Hotovo</div></section>',
  dashboard: '<section class="crm"><h1>Prehľad klientov</h1><p>Aktívne príležitosti.</p></section>',
  settings: '<article class="blog"><h1>Články</h1><p>Zoznam publikovaných textov.</p></article>',
};

export function detectKind(prompt: string): { kind: AppKind; name: string; file: string; summary: string } {
  const lower = prompt.toLowerCase();
  const kind: AppKind = lower.includes('kanban') || lower.includes('úloh') || lower.includes('stĺpc')
    ? 'kanban'
    : lower.includes('crm') || lower.includes('dashboard') || lower.includes('prehľad')
      ? 'dashboard'
      : lower.includes('blog') || lower.includes('článk') || lower.includes('nastav')
        ? 'settings'
        : 'saas';
  return { kind, ...KIND_INFO[kind] };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapDocument(title: string, subtitle: string, prompt: string, cards: Array<[string, string]>): string {
  const cardMarkup = cards
    .map(
      ([heading, body]) =>
        `<div style="background:#1f1f22;border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:16px;">
          <div style="font-size:13px;font-weight:600;color:#fafafa;margin-bottom:6px;">${escapeHtml(heading)}</div>
          <div style="font-size:13px;color:#a1a1aa;line-height:1.5;">${escapeHtml(body)}</div>
        </div>`,
    )
    .join('');

  return `<!doctype html>
<html lang="sk">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:32px;background:#171717;color:#fafafa;font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
  <div style="max-width:760px;margin:0 auto;">
    <div style="font-size:12px;color:#4ade80;margin-bottom:8px;">Instant Draft · ${escapeHtml(title)}</div>
    <h1 style="font-size:28px;font-weight:700;margin:0 0 8px;letter-spacing:-0.02em;">${escapeHtml(subtitle)}</h1>
    <p style="font-size:14px;color:#a1a1aa;margin:0 0 24px;line-height:1.6;">Zadanie: ${escapeHtml(prompt)}</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;">${cardMarkup}</div>
  </div>
</body>
</html>`;
}

export function buildSaas(prompt: string): string {
  return wrapDocument('Web pre štúdio', 'Digitálne štúdio na mieru', prompt, [
    ['Služby', 'Stratégia, návrh rozhrania a realizácia webových riešení.'],
    ['Vybrané práce', 'Ukážky posledných projektov a prípadových štúdií.'],
    ['Kontakt', 'Rýchly formulár pre nezáväznú konzultáciu.'],
  ]);
}

export function buildKanban(prompt: string): string {
  return wrapDocument('Kanban nástenka', 'Prehľad úloh v troch stĺpcoch', prompt, [
    ['Na spracovanie', 'Návrh úvodnej obrazovky a definícia dátového modelu.'],
    ['Rozpracované', 'Izolácia konceptu na účet a kontrola obnovy.'],
    ['Hotovo', 'Vyčistenie zdieľaného sessionStorage kľúča.'],
  ]);
}

export function buildDashboard(prompt: string): string {
  return wrapDocument('CRM prehľad', 'Aktívne ponuky a klienti', prompt, [
    ['Aktívne projekty', '12 rozpracovaných kampaní a ponúk.'],
    ['Mesačný obrat', '18 450 € potvrdených objednávok.'],
    ['Úspešnosť', '42 % konverzia z úvodného stretnutia.'],
  ]);
}

export function buildSettings(prompt: string): string {
  return wrapDocument('Blog a články', 'Prehľad publikovaných textov', prompt, [
    ['Izolácia dát medzi účtami', 'Prečo lokálne koncepty nesmú zdieľať spoločný kľúč.'],
    ['Autosave bez stresu', 'Ako rozlíšiť tichú obnovu od konfliktu verzií.'],
    ['Čistý návrh rozhrania', 'Menej vizuálneho šumu v pracovnom štúdiu.'],
  ]);
}
