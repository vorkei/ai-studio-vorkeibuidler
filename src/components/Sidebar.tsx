import type { ReactNode } from 'react';
import { FolderOpen, Home, LayoutGrid, LogOut, PanelsTopLeft, Plus, X } from 'lucide-react';
import type { ActiveAccountInfo } from '../services/auth';
import { useSignOut } from '../stores/useSignOut';
import { useStore } from '../stores/useAppStore';
import { PWAInstallButton } from './PWAInstallButton';
import { Button, Dialog, IconButton, Wordmark } from './ui';

interface SidebarProps {
  projectsOpen: boolean;
  onOpenProjects: () => void;
  accountInfo: ActiveAccountInfo;
}

function NavItem({ icon, active, onClick, children }: { icon: ReactNode; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`w-full min-h-10 px-3 flex items-center gap-3 rounded-md text-ui font-medium [&>svg]:w-4 [&>svg]:h-4 ${
        active ? 'bg-raised text-ink [&>svg]:text-accent' : 'text-muted hover:text-ink hover:bg-hover'
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

export function Sidebar({ projectsOpen, onOpenProjects, accountInfo }: SidebarProps) {
  const mode = useStore(s => s.mode);
  const mobileOpen = useStore(s => s.mobileSidebarOpen);
  const setMobileOpen = useStore(s => s.setMobileSidebarOpen);
  const goHome = useStore(s => s.goHome);
  const hasActiveProject = useStore(s => s.snapshots.length > 0 || s.messages.length > 0);

  const go = (run: () => void) => () => {
    run();
    setMobileOpen(false);
  };
  const startNew = () => {
    const { saveOpenEditor, newProject } = useStore.getState();
    if (saveOpenEditor && !saveOpenEditor()) return;
    newProject();
    goHome();
  };

  const content = (
    <div className="flex flex-col h-full gap-6 overflow-y-auto vk-scroll-clean px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <button type="button" onClick={go(goHome)} aria-label="VORKEI, domov" className="px-3 min-h-9 rounded-sm">
          <Wordmark className="text-title" />
        </button>
        {mobileOpen && (
          <IconButton label="Zavrieť navigáciu" onClick={() => setMobileOpen(false)}>
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>

      <Button variant="primary" className="w-full" icon={<Plus className="w-4 h-4" aria-hidden="true" />} onClick={go(startNew)}>
        Nový projekt
      </Button>

      <nav className="space-y-1" aria-label="Hlavná navigácia">
        <NavItem icon={<Home aria-hidden="true" />} active={mode === 'home' && !projectsOpen} onClick={go(goHome)}>
          Domov
        </NavItem>
        {hasActiveProject && (
          <NavItem
            icon={<PanelsTopLeft aria-hidden="true" />}
            active={mode === 'work' && !projectsOpen}
            onClick={go(() => useStore.getState().setMode('work'))}
          >
            Pracovisko
          </NavItem>
        )}
        <NavItem icon={<FolderOpen aria-hidden="true" />} active={projectsOpen} onClick={go(onOpenProjects)}>
          Projekty
        </NavItem>
        <NavItem
          icon={<LayoutGrid aria-hidden="true" />}
          active={mode === 'editor' && !projectsOpen}
          onClick={go(() => useStore.getState().goEditor())}
        >
          Šablóny
        </NavItem>
      </nav>

      <div className="mt-auto space-y-3">
        <PWAInstallButton variant="sidebar" />
        <div className="flex items-center gap-3 pt-3 border-t border-line">
          <span
            className="w-9 h-9 rounded-pill bg-raised flex items-center justify-center text-caption font-semibold shrink-0"
            aria-hidden="true"
          >
            {accountInfo.initials}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-ui font-medium truncate">{accountInfo.displayName}</div>
            {accountInfo.email && <div className="text-caption text-muted truncate">{accountInfo.email}</div>}
          </div>
          <IconButton label="Odhlásiť sa" onClick={() => void useSignOut.getState().start()}>
            <LogOut aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 border-r border-line bg-outer h-dvh">{!mobileOpen && content}</aside>
      <Dialog open={mobileOpen} onClose={() => setMobileOpen(false)} title="Navigácia" place="left" bare>
        {content}
      </Dialog>
    </>
  );
}
