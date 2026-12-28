// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { configuredProvidersWithMistralCatalog } from '../../../server/providers/runtime';
import { route as smartRoute } from '../../../server/providers/smartRouter';
import { createApp } from '../../../server/index';

const env = { MISTRAL_API_KEY: 'test-only', MISTRAL_MODEL: 'mistral-large-latest' };
const card = (id: string, chat = true, aliases: string[] = []) => ({
  id, capabilities: { completion_chat: chat }, max_context_length: 262144, aliases,
});

describe('verified Mistral model picker', () => {
  it('lists key-visible options in Hono and routes the chosen model upstream', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'POST'
        ? Response.json({ model: 'mistral-small-latest', choices: [{ message: { content: 'OK' } }] })
        : Response.json({ data: [card('codestral-latest'), card('mistral-large-latest'), card('mistral-small-latest'), card('unlisted-model')] }),
    );
    const providers = await configuredProvidersWithMistralCatalog(env, fetcher);
    const app = createApp({}, providers.defaultProvider, { providers });
    const response = await app.request('/api/ai-models');
    expect(response.status).toBe(200);
    // Katalóg codestral kartu OBSAHUJE, ale picker ju neponúka (retirement 31. 12. 2026).
    expect(await response.json()).toMatchObject({
      defaultId: 'mistral',
      models: [
        { id: 'mistral', model: 'mistral-large-latest', fallbackIds: [] },
        { id: 'mistral-small', label: 'Mistral Small (rýchle úpravy)', model: 'mistral-small-latest', fallbackIds: [] },
      ],
    });
    expect(fetcher.mock.calls[0][0]).toBe('https://api.mistral.ai/v1/models');
    await providers.route('mistral-small')[0].provider.complete([{ role: 'user', content: 'Fixture' }]);
    expect(String(fetcher.mock.calls[1][0])).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).model).toBe('mistral-small-latest');
  });

  it('neponúka codestral ani s kartou v katalógu, ani bez nej — a routing funguje ďalej', async () => {
    // Katalóg BEZ codestral karty.
    const without = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('mistral-large-latest'), card('mistral-small-latest')],
    }));
    const providersWithout = await configuredProvidersWithMistralCatalog(env, without);
    expect(providersWithout.catalog().models.map(model => model.id)).toEqual(['mistral', 'mistral-small']);
    // Katalóg S codestral kartou — aj tak sa neponúkne.
    const withCard = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('codestral-latest'), card('mistral-large-latest'), card('mistral-small-latest')],
    }));
    const providersWith = await configuredProvidersWithMistralCatalog(env, withCard);
    expect(providersWith.catalog().models.map(model => model.id)).toEqual(['mistral', 'mistral-small']);
    for (const providers of [providersWithout, providersWith]) {
      const ids = providers.catalog().models.map(model => model.id);
      expect(ids).not.toContain('codestral');
      expect(providers.route(undefined)[0].id).toBe('mistral');
      expect(providers.route('mistral-small')[0].id).toBe('mistral-small');
      const decision = smartRoute('Navrhni architektúru databázy', 'generate', { availableModels: ids });
      expect(ids).toContain(decision.model);
      expect(decision.model).not.toBe('codestral');
    }
  });

  it('devstral-latest sa v ponuke nikdy neobjaví (Mistral ho vypol, pozri lifecycle.ts)', async () => {
    const withDevstral = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('mistral-large-latest'), card('devstral-latest')],
    }));
    expect((await configuredProvidersWithMistralCatalog(env, withDevstral)).catalog().models.map(model => model.id))
      .toEqual(['mistral']);
    // Katalóg devstral kartu nemá → v ponuke nie je.
    const withoutDevstral = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('mistral-large-latest'), card('mistral-small-latest')],
    }));
    expect((await configuredProvidersWithMistralCatalog(env, withoutDevstral)).catalog().models.map(model => model.id))
      .toEqual(['mistral', 'mistral-small']);
    // Archivovaná alebo ne-chat karta sa tiež neponúkne.
    for (const devstral of [{ ...card('devstral-latest'), archived: true }, card('devstral-latest', false)]) {
      const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [card('mistral-large-latest'), devstral] }));
      expect((await configuredProvidersWithMistralCatalog(env, fetcher)).catalog().models.map(model => model.id))
        .toEqual(['mistral']);
    }
  });

  it('matches versioned catalog cards through aliases (mistral-large-XXXX ↔ mistral-large-latest)', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('mistral-large-2512', true, ['mistral-large-latest']), card('mistral-small-latest')],
    }));
    // Primárny model je mistral-large-latest → mistral-large voľba sa deduplikuje, zostáva Small.
    const providers = await configuredProvidersWithMistralCatalog(
      { ...env, MISTRAL_MODEL: 'mistral-large-latest' }, fetcher,
    );
    expect(providers.catalog().models).toMatchObject([
      { id: 'mistral', model: 'mistral-large-latest' },
      { id: 'mistral-small', model: 'mistral-small-latest' },
    ]);
  });

  it('omits missing, archived and non-chat options and dedupes the primary model', async () => {
    for (const small of [
      card('mistral-small-latest', false),
      { ...card('mistral-small-latest'), archived: true },
      card('another-model'),
    ]) {
      const fetcher = vi.fn<typeof fetch>(async () => Response.json({
        data: [small, card('codestral-latest')],
      }));
      const providers = await configuredProvidersWithMistralCatalog(env, fetcher);
      // codestral karta v katalógu je, ale picker ju neponúka; small je omitted v každom variante.
      expect(providers.catalog().models.map(model => model.id)).toEqual(['mistral']);
    }
    // Karta aliasujúca primárny model sa nepovoľuje ako druhý výber.
    const alias = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('mistral-large-2512', true, ['mistral-large-latest'])],
    }));
    expect((await configuredProvidersWithMistralCatalog(
      { ...env, MISTRAL_MODEL: 'mistral-large-latest' }, alias,
    )).catalog().models.map(model => model.id)).toEqual(['mistral']);
  });

  it('keeps configured options when catalog lookup fails and skips custom endpoints', async () => {
    const rejected = vi.fn<typeof fetch>(async () => Response.json({ error: 'denied' }, { status: 401 }));
    expect((await configuredProvidersWithMistralCatalog(env, rejected)).catalog().models).toHaveLength(1);
    const fetcher = vi.fn<typeof fetch>();
    expect((await configuredProvidersWithMistralCatalog(
      { ...env, MISTRAL_BASE_URL: 'https://example.test/v1' }, fetcher,
    )).catalog().models).toHaveLength(1);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps explicit defaults alongside additional models visible to the key', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      data: [card('codestral-latest'), card('mistral-small-latest'), card('mistral-medium-3-5', true, ['mistral-medium-latest']), card('ministral-14b-latest')],
    }));
    const providers = await configuredProvidersWithMistralCatalog({
      ...env, AI_OPENAI_ENABLED: '1', OPENAI_API_KEY: 'openai-test', OPENAI_MODEL: 'openai-test-model',
      AI_DEFAULT_MODEL: 'openai',
    }, fetcher);
    expect(providers.catalog().defaultId).toBe('openai');
    expect(providers.catalog().models.map(model => model.id)).toEqual([
      'openai', 'mistral', 'mistral-small', 'mistral-medium', 'ministral-14b',
    ]);
  });
});
