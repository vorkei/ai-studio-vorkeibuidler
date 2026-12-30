import { useStore } from '../../stores/useAppStore';

export async function openLocalWorkspace(projectId: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const store = useStore.getState();
  await store.restoreFromDb(projectId);
  if (signal?.aborted) return;
  const updated = useStore.getState();
  // A project can also be only a conversation about a plan.
  if (updated.liveId || updated.messages.length > 0) {
    updated.setMode('work');
    if (updated.liveId) updated.setMview('canvas');
  } else {
    updated.setMode('home');
  }
}
