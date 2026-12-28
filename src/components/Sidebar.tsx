import {
  FolderOpen,
  Home,
  Layers,
  LayoutGrid,
  LogOut,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import { signOutAccount, type ActiveAccountInfo } from '../services/auth';
import { useStore } from '../stores/useAppStore';

interface SidebarProps {
  activeTab: string;
  onSelect: (tab: string) => void;
  onOpenProjects?: () => void;
  accountInfo?: ActiveAccountInfo;
}

export function Sidebar({ activeTab, onSelect, onOpenProjects, accountInfo }: SidebarProps) {
  const mode = useStore(s => s.mode);
  const mobileOpen = useStore(s => s.mobileSidebarOpen);
  const setMobileOpen = useStore(s => s.setMobileSidebarOpen);
  const goHome = useStore(s => s.goHome);
  const newProject = useStore(s => s.newProject);

  const content = (
    <div className="flex flex-col h-full justify-between px-4 py-5 select-none">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-2">
          <button
            type="button"
            onClick={goHome}
            className="text-[16px] font-bold tracking-tight text-[#FAFAFA] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80] rounded"
          >
            VORKEI<span className="text-[#4ADE80]">.</span>
          </button>
          <button
            type="button"
            className="lg:hidden p-1.5 rounded-md text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.06]"
            onClick={() => setMobileOpen(false)}
            aria-label="Zavrieť navigáciu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            newProject();
            goHome();
          }}
          className="w-full h-9 px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-[#052E16] font-semibold text-[13px] flex items-center justify-center gap-2 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4ADE80] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1C1C1F]"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Nový koncept
        </button>

        <nav className="space-y-1" aria-label="Hlavná navigácia">
          <button
            type="button"
            onClick={() => {
              onSelect('overview');
              goHome();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'overview' && mode === 'home'
                ? 'bg-white/[0.07] text-[#FAFAFA]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04]'
            }`}
          >
            <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
            Prehľad
          </button>

          <button
            type="button"
            onClick={() => {
              onSelect('projects');
              if (onOpenProjects) onOpenProjects();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'projects'
                ? 'bg-white/[0.07] text-[#FAFAFA]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04]'
            }`}
          >
            <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
            Projekty a žurnál
          </button>

          <button
            type="button"
            onClick={() => {
              onSelect('templates');
              useStore.getState().goEditor();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
              mode === 'editor'
                ? 'bg-white/[0.07] text-[#FAFAFA]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04]'
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" aria-hidden="true" />
            Šablóny
          </button>

          <button
            type="button"
            onClick={() => {
              onSelect('v0pack');
              useStore.getState().goV0Pack();
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 whitespace-nowrap ${
              mode === 'v0pack'
                ? 'bg-[#16A34A]/15 text-[#4ADE80]'
                : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04]'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
            v0 Balík
          </button>
        </nav>

        {accountInfo && (
          <div className="border-t border-white/[0.07] pt-5 space-y-2.5">
            <div className="px-2 flex items-center gap-2 text-[12px] font-medium text-[#A1A1AA]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" aria-hidden="true" />
              <span>Aktívny cloud účet</span>
            </div>
            <div className="rounded-lg border border-white/[0.08] bg-[#171717] px-3 py-2.5 space-y-0.5">
              <div className="text-[13px] font-medium text-[#FAFAFA] truncate">
                {accountInfo.displayName}
              </div>
              {accountInfo.email && (
                <div className="text-[11px] text-[#71717A] truncate">{accountInfo.email}</div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-white/[0.07]">
        <button
          type="button"
          onClick={() => void signOutAccount()}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.04] transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Odhlásiť a zamknúť
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[252px] shrink-0 border-r border-white/[0.07] bg-[#1B1B1E] h-full">
        {content}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <button
            type="button"
            aria-label="Zavrieť ponuku"
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] h-full bg-[#1B1B1E] border-r border-white/[0.08]">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
