export type AppKind = 'saas' | 'kanban' | 'dashboard' | 'settings';

export const KIND_INFO: Record<AppKind, { name: string; summary: string }> = {
  saas: {
    name: 'Web pre štúdio',
    summary: 'Prezentačný web s ponukou služieb, portfóliom a kontaktným formulárom.',
  },
  kanban: {
    name: 'Kanban nástenka',
    summary: 'Prehľad úloh rozdelený do troch stĺpcov s rýchlym presunom kariet.',
  },
  dashboard: {
    name: 'CRM prehľad',
    summary: 'Obchodný prehľad s metrikami, kontaktmi a stavom rozpracovaných ponúk.',
  },
  settings: {
    name: 'Blog a články',
    summary: 'Čistý zoznam článkov s editorom poznámok a kategóriami.',
  },
};

export function detectKind(prompt: string): { kind: AppKind; name: string; summary: string } {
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
