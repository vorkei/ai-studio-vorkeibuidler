import {
  FolderOpen,
  Home,
  Layers,
  LayoutGrid,
  LogOut,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { ActiveAccountInfo } from '../services/auth';
import { useSignOut } from '../stores/useSignOut';
import { useStore } from '../stores/useAppStore';
import { PWAInstallButton } from './PWAInstallButton';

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
  const hasActiveProject = useStore(s => s.snapshots.length > 0 || s.messages.length > 0);

  const navigateAndClose = (fn: () => void) => {
    fn();
    setMobileOpen(false);
  };

  const content = (
    <div className="flex flex-col h-full justify-between px-3.5 py-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] select-none">
      <div className="space-y-5">
        <div className="flex items-center justify-between px-1.5">
          <button
            type="button"
            onClick={() => navigateAndClose(goHome)}
            className="text-[17px] font-bold tracking-tight text-[var(--text)] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-[8px]"
          >
            VORKEI<span className="text-[var(--accent)]">.</span>
          </button>
          <button
            type="button"
            className="lg:hidden vk-circle-btn"
            onClick={() => setMobileOpen(false)}
            aria-label="Zavrieť navigáciu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() =>
            navigateAndClose(() => {
              const { saveOpenEditor } = useStore.getState();
              if (saveOpenEditor && !saveOpenEditor()) return;
              newProject();
              goHome();
            })
          }
          className="w-full min-h-[42px] px-3.5 rounded-[999px] bg-[var(--accent)] hover:opacity-92 active:scale-[0.98] text-[var(--accent-ink)] font-semibold text-[13px] flex items-center justify-center gap-2 transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
          Nový projekt
        </button>

        <nav className="space-y-1" aria-label="Hlavná navigácia">
          <button
            type="button"
            onClick={() =>
              navigateAndClose(() => {
                onSelect('overview');
                goHome();
              })
            }
            className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 rounded-[12px] text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'overview' && mode === 'home'
                ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
            Domov
          </button>

          {hasActiveProject && (
            <button
              type="button"
              onClick={() =>
                navigateAndClose(() => {
                  onSelect('workspace');
                  useStore.getState().setMode('work');
                })
              }
              className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 rounded-[12px] text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap ${
                mode === 'work'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/30'
                  : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05] border border-transparent'
              }`}
            >
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              Pracovisko
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              navigateAndClose(() => {
                onSelect('projects');
                if (onOpenProjects) onOpenProjects();
              })
            }
            className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 rounded-[12px] text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'projects'
                ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
            Projekty
          </button>

          <button
            type="button"
            onClick={() =>
              navigateAndClose(() => {
                onSelect('templates');
                useStore.getState().goEditor();
              })
            }
            className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 rounded-[12px] text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap ${
              mode === 'editor'
                ? 'bg-[var(--surface-elevated)] text-[var(--text)] border border-[var(--border)]'
                : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" aria-hidden="true" />
            Šablóny
          </button>

          <button
            type="button"
            onClick={() =>
              navigateAndClose(() => {
                onSelect('v0pack');
                useStore.getState().goV0Pack();
              })
            }
            className={`w-full min-h-[40px] flex items-center gap-2.5 px-3 rounded-[12px] text-[13.5px] font-medium transition-colors duration-150 whitespace-nowrap ${
              mode === 'v0pack'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/30'
                : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-white/[0.05] border border-transparent'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
            v0 Balík
          </button>
        </nav>
      </div>

      <div className="pt-3.5 border-t border-[var(--border)] space-y-2.5">
        {accountInfo && (
          <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[999px] bg-[var(--surface-elevated)] border border-[var(--border-strong)] flex items-center justify-center text-[11px] font-semibold text-[var(--text)] shrink-0">
              {accountInfo.initials}
            </div>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[var(--text)] truncate">
                {accountInfo.displayName}
              </div>
              {accountInfo.email && (
                <div className="text-[11px] text-[var(--muted)] truncate">{accountInfo.email}</div>
              )}
            </div>
          </div>
        )}

        <PWAInstallButton variant="sidebar" />

        <button
          type="button"
          onClick={() => void useSignOut.getState().start()}
          className="w-full min-h-[38px] flex items-center gap-2 px-3 rounded-[10px] text-[12.5px] text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Odhlásiť sa
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[236px] shrink-0 border-r border-[var(--border)] bg-[var(--bg-outer)] h-[100dvh]">
        {content}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <button
            type="button"
            aria-label="Zavrieť ponuku"
            className="fixed inset-0 bg-black/65 backdrop-blur-[4px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-[100dvh] vk-glass border-r border-[var(--border-strong)] shadow-2xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
