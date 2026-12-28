import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '../../deploy/ops/patch-nginx-site.py');
const RUN = `import importlib.util, sys
spec = importlib.util.spec_from_file_location('p', sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
sys.stdout.write(m.patch(sys.stdin.read()))`;
const patch = (site: string) =>
  execFileSync('python3', ['-B', '-c', RUN, SCRIPT], { input: site, encoding: 'utf8' });

const server = (name: string) => `server {
    server_name ${name};
    location /p/ {
        auth_basic off;
        proxy_pass http://127.0.0.1:8790;
        proxy_set_header Host $host;
    }

    location /api/share/ {
        auth_basic off;
        proxy_pass http://127.0.0.1:8790;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8788;
    }

    location / {
        try_files $uri /index.html;
    }
}
`;

describe('patch-nginx-site.py', () => {
  it('nasmeruje /p/ na API vo všetkých server blokoch a odstráni verejný /api/share/', () => {
    const out = patch(server('a.example') + server('b.example'));
    expect(out).not.toContain('8790');
    expect(out).not.toContain('location /api/share/');
    expect(out.match(/proxy_pass http:\/\/127\.0\.0\.1:8788;/g)).toHaveLength(4);
    expect(out.match(/X-Forwarded-For \$proxy_add_x_forwarded_for;/g)).toHaveLength(4);
  });

  it('je idempotentný a nemení upstream iných ciest', () => {
    const other = `server {
    location /ine/ {
        proxy_pass http://127.0.0.1:8790;
    }
${server('x').split('\n').slice(1).join('\n')}`;
    const once = patch(other);
    expect(once).toMatch(/location \/ine\/ \{\s*proxy_pass http:\/\/127\.0\.0\.1:8790;/);
    expect(patch(once)).toBe(once);
  });

  it('pridá bezpečnostné hlavičky každému serveru aplikácie a presmerovanie nechá tak', () => {
    const redirect = `server {
    listen 80;
    location / {
        return 301 https://$host$request_uri;
    }
}
`;
    const out = patch(server('a.example') + server('b.example') + redirect);
    expect(out.endsWith(redirect)).toBe(true);
    // Raz pre server (API) a raz v location /, ktorá by inak zdedené hlavičky stratila.
    for (const header of ['X-Frame-Options SAMEORIGIN', 'Strict-Transport-Security "max-age=31536000"', 'X-Content-Type-Options nosniff'])
      expect(out.split(`add_header ${header} always;`)).toHaveLength(5);
    // Iba aplikácia: zdieľané stránky pod /p/ posielajú z API prísnejšiu hodnotu.
    expect(out.match(/location \/ \{[^}]*Referrer-Policy strict-origin-when-cross-origin always;[^}]*try_files/g)).toHaveLength(2);
    expect(out.match(/Referrer-Policy/g)).toHaveLength(2);
    expect(patch(out)).toBe(out);
  });

  it('doplní hlavičky aj tam, kde už je iba X-Frame-Options', () => {
    const frame = '    add_header X-Frame-Options SAMEORIGIN always;\n\n';
    const out = patch(server('a.example').replace('    location /api/ {', frame + '    location /api/ {'));
    expect(out).toBe(patch(server('a.example')));
  });
});
