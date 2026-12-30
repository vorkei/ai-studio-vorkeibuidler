import { detectAppType } from '../../shared/appTypes';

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

/** What a new version is called in the history; an unknown type is just an app. */
export function detectKind(prompt: string): { kind: string; name: string } {
  const type = detectAppType(prompt);
  return type ? { kind: type.id, name: type.name } : { kind: 'app', name: 'Nová aplikácia' };
}
