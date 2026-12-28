import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BarChart3, Columns3, FileText, Globe, Search } from 'lucide-react';
import { KIND_INFO, type AppKind } from '../../lib/templates';
import { useStore } from '../../stores/useAppStore';
import { QuickFileSwitcher, type QuickSwitchItem } from './QuickFileSwitcher';

const ITEMS: Array<{ kind: AppKind; icon: typeof Globe; prompt: string }> = [
  { kind: 'saas', icon: Globe, prompt: 'Web pre štúdio s ponukou služieb a kontaktným formulárom' },
  { kind: 'kanban', icon: Columns3, prompt: 'Kanban nástenka s 3 stĺpcami na správu úloh' },
  { kind: 'dashboard', icon: BarChart3, prompt: 'CRM prehľad s obchodnými metrikami a klientmi' },
  { kind: 'settings', icon: FileText, prompt: 'Jednoduchý blog so zoznamom článkov a kategóriami' },
];

export function EditorDashboard() {
  const generate = useStore(s => s.generate);
  const goHome = useStore(s => s.goHome);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setSwitcherOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const quickItems = useMemo<QuickSwitchItem[]>(
    () =>
      ITEMS.map(item => ({
        id: item.kind,
        label: `${KIND_INFO[item.kind].name} — ${KIND_INFO[item.kind].file}`,
        meta: KIND_INFO[item.kind].file,
      })),
    [],
  );

  return (
    <main className="flex-1 overflow-y-auto px-5 py-10 lg:px-10">
      <div className="max-w-[920px] mx-auto space-y-8">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <h1 className="text-[28px] font-semibold tracking-tight text-[#FAFAFA]">Šablóny projektov</h1>
            <p className="text-[14px] text-[#A1A1AA]">
              Vyber rýchly štart pre overenie ukladania verzií a histórie v aktuálnom účte.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="h-9 px-3 rounded-lg border border-white/[0.1] bg-[#1F1F22] hover:bg-[#27272B] text-[13px] font-medium text-[#A1A1AA] hover:text-[#FAFAFA] flex items-center gap-2 whitespace-nowrap"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              Hľadať
              <span className="font-mono text-[11px] text-[#71717A]">Ctrl+P</span>
            </button>
            <button
              type="button"
              onClick={goHome}
              className="h-9 px-3.5 rounded-lg border border-white/[0.1] bg-[#1F1F22] hover:bg-[#27272B] text-[13px] font-medium text-[#FAFAFA] flex items-center gap-2 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Späť domov
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {ITEMS.map(item => {
            const Icon = item.icon;
            const info = KIND_INFO[item.kind];
            return (
              <div
                key={item.kind}
                className="rounded-[12px] border border-white/[0.08] bg-[#1F1F22] p-5 flex flex-col justify-between gap-5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[#FAFAFA]">
                    <Icon className="w-4 h-4 text-[#4ADE80]" aria-hidden="true" />
                    <span>{info.name}</span>
                  </div>
                  <p className="text-[13px] text-[#A1A1AA] leading-relaxed">{info.summary}</p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                  <span className="font-mono text-[12px] text-[#71717A]">{info.file}</span>
                  <button
                    type="button"
                    onClick={() => generate(item.prompt, item.kind)}
                    className="h-8 px-3.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] text-[12px] font-semibold whitespace-nowrap"
                  >
                    Použiť šablónu
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <QuickFileSwitcher
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        items={quickItems}
        title="Rýchly výber šablóny"
        placeholder="Hľadaj šablónu alebo súbor (bez diakritiky)…"
        onSelect={selected => {
          const item = ITEMS.find(entry => entry.kind === selected.id);
          if (item) generate(item.prompt, item.kind);
        }}
      />
    </main>
  );
}
