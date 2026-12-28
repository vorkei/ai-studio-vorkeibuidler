import { useStore } from '../../stores/useAppStore';

export async function openLocalWorkspace(projectId: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const store = useStore.getState();
  await store.restoreFromDb(projectId);
  if (signal?.aborted) return;
  const updated = useStore.getState();
  if (updated.liveId) {
    updated.setMode('work');
    updated.setMview('canvas');
  } else {
    updated.setMode('home');
  }
}
