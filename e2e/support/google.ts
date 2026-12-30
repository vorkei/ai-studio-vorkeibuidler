import type { BrowserContext, Page } from '@playwright/test';

/** How the person or Google ends the sign-in window. */
export type GoogleEnd =
  | { as: string; verified?: boolean }
  | { error: string }
  | 'closed';

/**
 * Stands in for Google, so that the real button and the real Firebase code run without the internet.
 * Firebase loads a small script from apis.google.com, opens a window and waits for a message from it.
 */
export async function fakeGoogle(context: BrowserContext, ends: GoogleEnd[]) {
  const windows: string[] = [];
  let n = 0;
  await context.route('https://apis.google.com/**', route => {
    const onload = new URL(route.request().url()).searchParams.get('onload');
    return route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.gapi = {
          load: (_name, { callback }) => callback(),
          iframes: {
            CROSS_ORIGIN_IFRAMES_FILTER: {},
            getContext: () => ({
              open: (_options, ready) => ready({
                restyle: async () => {},
                ping: async () => {},
                register: (_name, handler) => addEventListener('message', ({ data }) => data?.fakeGoogle && handler({ authEvent: data.fakeGoogle })),
                // Firebase throws in this handler even after a good answer; the real script ignores it too.
                send: (_name, _message, answer) => setTimeout(() => { try { answer([{ webStorageSupport: true }]) } catch {} }),
              }),
            }),
          },
        };
        window[${JSON.stringify(onload)}]();`,
    });
  });
  await context.route('**/emulator/auth/handler**', async route => {
    const url = new URL(route.request().url());
    windows.push(url.href);
    const end = ends[n++] ?? 'closed';
    let event: object | null = null;
    if (end !== 'closed') {
      event = {
        type: url.searchParams.get('authType'),
        eventId: url.searchParams.get('eventId'),
        ...('error' in end ? { error: { code: end.error, message: 'fake' } } : answerOf(end.as, end.verified ?? true)),
      };
    }
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><script>${
        event ? `opener.postMessage({ fakeGoogle: ${JSON.stringify(event)} }, '*')` : 'window.close()'
      }</script>`,
    });
  });
  return { windows };
}

function answerOf(name: string, verified: boolean) {
  const token = JSON.stringify({ sub: name, email: `${name}@example.com`, email_verified: verified, name: `${name} Test` });
  return {
    urlResponse: `http://localhost/#id_token=${encodeURIComponent(token)}&providerId=google.com`,
    sessionId: 'fake',
    postBody: `id_token=${encodeURIComponent(token)}&providerId=google.com`,
  };
}

export const googleButton = (page: Page) => page.getByRole('button', { name: /Google/ });
