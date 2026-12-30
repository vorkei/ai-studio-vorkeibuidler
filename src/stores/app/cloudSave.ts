import { saveCloudProjectBundle } from '../../services/persistence/cloudStore';
import { settleWithin } from '../../services/persistence/reconcile';

/** A cloud save that takes longer than this continues in the background. */
export const CLOUD_SAVE_TIMEOUT_MS = 12_000;
const cloudSavesInFlight = new Map<string, Promise<unknown>>();

export class CloudDeferredError extends Error {}

type CloudBundle = Parameters<typeof saveCloudProjectBundle>[1];
type CloudSaveResult = Awaited<ReturnType<typeof saveCloudProjectBundle>>;

/** Saves to the cloud without ever blocking local saves on a slow or missing connection. */
export async function saveToCloud(
  userId: string,
  bundle: CloudBundle,
  onLateSuccess: () => void,
): Promise<CloudSaveResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new CloudDeferredError('Zariadenie je bez pripojenia.');
  }
  const key = `${userId}:${bundle.projectId}`;
  // One save per project at a time: two parallel batches would write the same immutable documents.
  for (let running = cloudSavesInFlight.get(key); running; running = cloudSavesInFlight.get(key)) {
    if (!(await settleWithin(running.catch(() => {}), CLOUD_SAVE_TIMEOUT_MS)).done) {
      throw new CloudDeferredError('Predchádzajúce ukladanie do cloudu ešte beží.');
    }
  }
  const job = saveCloudProjectBundle(userId, bundle);
  cloudSavesInFlight.set(key, job);
  const release = () => {
    if (cloudSavesInFlight.get(key) === job) cloudSavesInFlight.delete(key);
  };
  job.then(release, release);
  const result = await settleWithin(job, CLOUD_SAVE_TIMEOUT_MS);
  if (result.done) return result.value;
  job.then(late => {
    if (late.ok) onLateSuccess();
  }).catch(() => {});
  throw new CloudDeferredError('Cloud neodpovedal včas.');
}
