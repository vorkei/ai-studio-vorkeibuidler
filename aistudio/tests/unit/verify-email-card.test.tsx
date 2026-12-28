import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VerifyEmailCard } from '../../src/features/auth/VerifyEmailCard';
import { ProjectLibrary } from '../../src/features/projects/ProjectLibrary';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const button = () => screen.getByRole('button', { name: 'Poslať overovací e-mail znova' });

describe('resending the verification e-mail', () => {
  it('sends only after a click and confirms an accepted message', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    render(<VerifyEmailCard email="a@example.test" />);
    expect(screen.getByText(/a@example\.test/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(button());
    expect(await screen.findByRole('status')).toHaveTextContent('Správu sme odoslali');
    expect(fetch.mock.calls).toHaveLength(1);
    expect(fetch.mock.calls[0][0]).toBe('/api/auth/resend-verification');
    expect(fetch.mock.calls[0][1]?.method).toBe('POST');
  });
  it.each([
    ['rate_limit', 429, 'Priveľa pokusov'],
    ['email_send_failed', 503, 'nepodarilo odoslať'],
    ['email_not_configured', 503, 'nie je dostupné']
  ])('reports %s without claiming success', async (error, status, text) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error }, { status })));
    render(<VerifyEmailCard email="a@example.test" />);
    fireEvent.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByText(/Správu sme odoslali/)).not.toBeInTheDocument();
    expect(button()).toBeEnabled();
  });
  it.each([['a@example.test', 1], [undefined, 0]])('project library with unverifiedEmail=%s shows %i card', (unverifiedEmail, count) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    render(<ProjectLibrary enabled onClose={() => {}} unverifiedEmail={unverifiedEmail} />);
    expect(screen.queryAllByRole('region', { name: 'Overenie e-mailu' })).toHaveLength(count);
  });
});
