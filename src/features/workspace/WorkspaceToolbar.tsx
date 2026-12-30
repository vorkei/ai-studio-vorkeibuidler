import {
  Copy,
  Download,
  Eye,
  FileDiff,
  History,
  Monitor,
  MoreHorizontal,
  MousePointerClick,
  Save,
  ScanEye,
  Search,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { Button, IconButton, Menu, Segmented, type MenuAction } from '../../components/ui';
import { useStore, type Snapshot } from '../../stores/useAppStore';
import { DEVICES, type DeviceId } from './layout';
import type { CodeEdits } from './useCodeEdits';
import type { LayoutCheck } from './useLayoutCheck';

export type CenterMode = 'preview' | 'code' | 'diff';

const DEVICE_ICONS: Record<DeviceId, typeof Eye> = { phone: Smartphone, tablet: Tablet, full: Monitor };

/** The bar above the open version: what is shown, how wide, and what can be done with it. */
export function WorkspaceToolbar({
  html,
  activeSnap,
  activeCenterMode,
  openCenter,
  device,
  setDevice,
  editMode,
  onToggleEditMode,
  historyShown,
  setHistoryShown,
  onOpenHistoryDrawer,
  onOpenSwitcher,
  onExport,
  edits: { hasUnsavedCode, commitCodeEdits, guardUnsaved },
  check: { checkingLayout, runLayoutCheck, cancelLayoutCheck },
}: {
  html: string | null;
  activeSnap: Snapshot | null;
  activeCenterMode: CenterMode;
  openCenter: (mode: CenterMode) => void;
  device: DeviceId;
  setDevice: (device: DeviceId) => void;
  editMode: boolean;
  onToggleEditMode: () => void;
  historyShown: boolean;
  setHistoryShown: (shown: boolean) => void;
  onOpenHistoryDrawer: () => void;
  onOpenSwitcher: () => void;
  onExport: () => void;
  edits: CodeEdits;
  check: LayoutCheck;
}) {
  const snapshots = useStore(s => s.snapshots);
  const viewing = useStore(s => s.viewing);
  const backToLive = useStore(s => s.backToLive);
  const manualSnapshot = useStore(s => s.manualSnapshot);
  const duplicateProject = useStore(s => s.duplicateProject);

  const menuIcon = (Icon: typeof Eye) => <Icon aria-hidden="true" />;
  const actions: MenuAction[] = [
    ...(html && activeCenterMode === 'preview'
      ? [
          {
            id: 'pick',
            label: editMode ? 'Ukončiť výber prvku' : 'Vybrať prvok',
            hint: 'Ukáž, čo má AI zmeniť',
            icon: menuIcon(MousePointerClick),
            onSelect: () => onToggleEditMode(),
          },
          {
            id: 'check',
            label: checkingLayout ? 'Zastaviť kontrolu' : 'Skontrolovať rozloženie',
            icon: menuIcon(ScanEye),
            onSelect: () => (checkingLayout ? cancelLayoutCheck() : void runLayoutCheck()),
          },
        ]
      : []),
    ...(snapshots.length > 0
      ? [
          {
            id: 'diff',
            label: 'Porovnať verzie',
            icon: menuIcon(FileDiff),
            compactOnly: true,
            onSelect: () => openCenter('diff'),
          },
        ]
      : []),
    { id: 'find', label: 'Rýchly prechod', hint: 'Ctrl+P', icon: menuIcon(Search), onSelect: () => onOpenSwitcher() },
    {
      id: 'save',
      label: hasUnsavedCode ? 'Uložiť novú verziu' : 'Vytvoriť snímku',
      icon: menuIcon(Save),
      onSelect: () => (hasUnsavedCode ? void commitCodeEdits() : void manualSnapshot()),
    },
    { id: 'copy', label: 'Duplikovať projekt', icon: menuIcon(Copy), onSelect: () => void duplicateProject() },
  ];
  return (
    <div className="px-3 py-2 border-b border-line flex flex-wrap items-center gap-2 shrink-0">
      <Segmented
        kind="toggle"
        label="Čo vidíš"
        className="max-lg:hidden"
        options={[
          { id: 'preview', label: 'Náhľad' },
          {
            id: 'code',
            label: 'Kód',
            mark: hasUnsavedCode && <span className="w-2 h-2 shrink-0 rounded-pill bg-amber" title="Neuložené úpravy" />,
          },
          { id: 'diff', label: 'Zmeny' },
        ]}
        value={activeCenterMode}
        onChange={openCenter}
      />
      {html && activeCenterMode === 'preview' && (
        <Segmented
          kind="radio"
          label="Šírka náhľadu"
          className="max-lg:hidden"
          options={DEVICES.map(({ id, label }) => {
            const Icon = DEVICE_ICONS[id];
            return { id, label, iconOnly: true, icon: <Icon aria-hidden="true" /> };
          })}
          value={device}
          onChange={setDevice}
        />
      )}
      {activeSnap && (
        <span className="text-ui text-muted tabular-nums whitespace-nowrap">
          <span className="lg:max-xl:hidden">Verzia </span>
          {activeSnap.v}
        </span>
      )}
      {viewing && (
        <Button size="tight" onClick={() => guardUnsaved('prepnúť na aktívnu verziu', backToLive)}>
          Späť na aktívnu
        </Button>
      )}

      <div className="ml-auto flex items-center gap-1">
        <IconButton
          label={historyShown ? 'Skryť históriu verzií' : 'Ukázať históriu verzií'}
          className="max-xl:hidden"
          aria-pressed={historyShown}
          variant={historyShown ? 'secondary' : 'ghost'}
          onClick={() => setHistoryShown(!historyShown)}
        >
          <History aria-hidden="true" />
        </IconButton>
        <IconButton label="História verzií" className="max-lg:hidden xl:hidden" onClick={onOpenHistoryDrawer}>
          <History aria-hidden="true" />
        </IconButton>
        <Button
          size="tight"
          variant="ghost"
          icon={<Download className="w-4 h-4" aria-hidden="true" />}
          onClick={onExport}
          disabled={!html && !activeSnap}
          title="Exportovať HTML, ZIP alebo nahrať na GitHub"
        >
          Export
        </Button>
        <Menu
          label="Akcie pracoviska"
          items={actions}
          trigger={props => (
            <IconButton label="Viac akcií pracoviska" {...props}>
              <MoreHorizontal aria-hidden="true" />
            </IconButton>
          )}
        />
      </div>
    </div>
  );
}
