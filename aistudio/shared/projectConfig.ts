/* Jediný zdroj konfigurácie Vite/React projektu. Používa ho šablóna, server (create aj úpravy),
   ZIP export, GitHub export a GitHub provisioner. Súbory používateľa sa neprepisujú: chýbajúce
   súbory sa doplnia a v package.json sa doplnia iba chýbajúce kľúče. */

export const PROJECT_TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    lib: ['ES2022', 'DOM', 'DOM.Iterable'],
    module: 'ESNext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    noUnusedLocals: false,
    noUnusedParameters: false,
  },
  include: ['src'],
} as const;

export const PROJECT_TSCONFIG_JSON = JSON.stringify(PROJECT_TSCONFIG, null, 2) + '\n';

export const PROJECT_VITE_CONFIG = 'import { defineConfig } from "vite";\nexport default defineConfig({});\n';

export const PROJECT_BUILD_SCRIPT = 'tsc --noEmit && vite build';

type Json = Record<string, unknown>;
export type ConfigFile = { path: string; content: string };

/** Verzie typov podľa hlavnej verzie Reactu v projekte (18 ak nie je uvedená). */
function reactTypes(pkg: Json): Record<string, string> {
  const deps = { ...((pkg.dependencies as Json | undefined) ?? {}), ...((pkg.peerDependencies as Json | undefined) ?? {}) };
  const react = typeof deps.react === 'string' ? deps.react : '';
  return /^[\^~>=\s]*19\./.test(react)
    ? { '@types/react': '^19.0.0', '@types/react-dom': '^19.0.0' }
    : { '@types/react': '^18.3.12', '@types/react-dom': '^18.3.1' };
}

/** Doplní chýbajúce konfiguračné súbory a chýbajúce devDependencies/build skript. Existujúce hodnoty nemení. */
export function ensureProjectConfig<T extends ConfigFile>(files: T[]): T[] {
  const out: T[] = files.map(f => ({ ...f }));
  const byPath = new Map(out.map(f => [f.path, f] as const));

  const pkgFile = byPath.get('package.json');
  if (pkgFile) {
    let pkg: Json | null = null;
    try { pkg = JSON.parse(pkgFile.content) as Json; } catch { pkg = null; }
    if (pkg && typeof pkg === 'object') {
      const before = JSON.stringify(pkg);
      const devDependencies = { ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}) };
      const dependencies = (pkg.dependencies as Record<string, string> | undefined) ?? {};
      const wanted = { ...reactTypes(pkg), typescript: '~5.6.2', vite: '^6.0.5' };
      for (const [name, range] of Object.entries(wanted)) {
        if (!(name in devDependencies) && !(name in dependencies)) devDependencies[name] = range;
      }
      pkg.devDependencies = devDependencies;
      const scripts = { ...((pkg.scripts as Record<string, string> | undefined) ?? {}) };
      if (!('build' in scripts)) scripts.build = PROJECT_BUILD_SCRIPT;
      if (!('dev' in scripts)) scripts.dev = 'vite';
      pkg.scripts = scripts;
      if (JSON.stringify(pkg) !== before) pkgFile.content = JSON.stringify(pkg, null, 2) + '\n';
    }
  }

  // Doplnené súbory majú action 'create', aby ich prijal aj validátor generátora (GeneratedFile).
  if (!byPath.has('tsconfig.json')) out.push({ path: 'tsconfig.json', content: PROJECT_TSCONFIG_JSON, action: 'create' } as unknown as T);
  if (!byPath.has('vite.config.ts')) out.push({ path: 'vite.config.ts', content: PROJECT_VITE_CONFIG, action: 'create' } as unknown as T);
  return out;
}
