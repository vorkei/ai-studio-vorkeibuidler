import { useEffect, useState } from 'react';
import { DailyUsageSchema, createApiResponseSchema, type DailyUsage } from '../../shared/contracts';
import { fetchWithIdToken } from './auth';

const ResponseSchema = createApiResponseSchema(DailyUsageSchema);

/** What the server still allows today, or null when that is not known. */
export function useDailyUsage(online: boolean): DailyUsage | null {
  const [usage, setUsage] = useState<DailyUsage | null>(null);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    fetchWithIdToken('/api/usage', { signal: controller.signal })
      .then(response => response.json())
      .then((body: unknown) => {
        const parsed = ResponseSchema.safeParse(body);
        setUsage(parsed.success && parsed.data.ok ? parsed.data.data : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUsage(null);
      });
    return () => controller.abort();
  }, [online]);
  return usage;
}
