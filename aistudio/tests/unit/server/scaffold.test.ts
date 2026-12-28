import { describe, expect, it } from 'vitest';
import { ensureProjectConfig as withRequiredScaffold, PROJECT_TSCONFIG_JSON } from '../../../shared/projectConfig';
import { SYSTEM_GENERATE } from '../../../server/agent/prompts';
import { verifyTypes } from '../../../server/agent/verify';

describe('povinný scaffold vygenerovaného projektu', () => {
  it('doplní tsconfig.json a vite.config.ts, ak ich generátor nevytvoril', () => {
    const out = withRequiredScaffold([{ path: 'src/App.tsx', content: 'export default function App(){return null}', action: 'create' as const }]);
    const paths = out.map(f => f.path);
    expect(paths).toContain('tsconfig.json');
    expect(paths).toContain('vite.config.ts');
    expect(out.find(f => f.path === 'src/App.tsx')?.content).toContain('export default');
  });

  it('nepremaže ani neprepíše vygenerovaný tsconfig.json', () => {
    const own = { path: 'tsconfig.json', content: '{"compilerOptions":{}}', action: 'create' as const };
    const out = withRequiredScaffold([own]);
    expect(out.filter(f => f.path === 'tsconfig.json')).toHaveLength(1);
    expect(out.find(f => f.path === 'tsconfig.json')?.content).toBe(own.content);
  });

  it('kanonický tsconfig je platný JSON a zapína strict a bundler', () => {
    const parsed = JSON.parse(PROJECT_TSCONFIG_JSON);
    expect(parsed.compilerOptions.strict).toBe(true);
    expect(parsed.compilerOptions.moduleResolution).toBe('bundler');
  });
});

describe('reálna kontrola typov so scaffoldom', () => {
  it('projekt s doplneným tsconfig.json a vite.config.ts prejde kontrolou typov', async () => {
    const app = [
      { path: 'src/main.tsx', content: 'import App from "./App";\nexport default App;\n', action: 'create' as const },
      { path: 'src/App.tsx', content: 'export default function App(){ return null; }\n', action: 'create' as const },
    ];
    const result = await verifyTypes(withRequiredScaffold(app) as never);
    expect(result.fatal).toEqual([]);
    expect(result.ok).toBe(true);
  }, 60_000);
});

describe('pokyny generátora: procesy a stav po reloade', () => {
  it('obsahuje pravidlo na koncové stavy a nový štart od nuly', () => {
    expect(SYSTEM_GENERATE).toContain('koncové stavy');
    expect(SYSTEM_GENERATE).toContain('ODZNOVA');
  });
  it('obsahuje pravidlo na ukladanie stavu počas behu, nie na konci', () => {
    expect(SYSTEM_GENERATE).toContain('localStorage');
    expect(SYSTEM_GENERATE).toContain('KAŽDEJ zmene počas behu');
  });
});
