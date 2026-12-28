/** Malá appka správaním zhodná s vygenerovanou: formulár a zoznam uložený v localStorage. */
export const RUNTIME_APP_FILES = [
  { path: 'package.json', content: JSON.stringify({ name: 'rezervacie', private: true, dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1' } }, null, 2) },
  { path: 'index.html', content: '<!doctype html><html lang="sk"><head><meta charset="UTF-8"/><title>Rezervácie</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>' },
  { path: 'src/main.tsx', content: `import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
createRoot(document.getElementById('root')!).render(<App />);
` },
  { path: 'src/App.tsx', content: `import { useEffect, useState, type FormEvent } from 'react';
const KEY = 'rezervacie';
function load(): { items: string[]; durable: boolean } {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return { items: Array.isArray(value) ? value.map(String) : [], durable: true };
  } catch { return { items: [], durable: false }; }
}
export default function App() {
  const [initial] = useState(load);
  const [items, setItems] = useState(initial.items);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* stav je v pätičke */ } }, [items]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) { setError('Zadaj meno.'); return; }
    setItems(current => [...current, name.trim()]); setName(''); setError('');
  };
  return <main>
    <h1>Rezervácie</h1>
    <form onSubmit={submit} noValidate>
      <label htmlFor="name">Meno</label>
      <input id="name" value={name} onChange={event => setName(event.target.value)} />
      <button type="submit">Rezervovať</button>
      {error && <p role="alert">{error}</p>}
    </form>
    <ul aria-label="Zoznam rezervácií">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    <button type="button" onClick={() => location.reload()}>Načítať appku znova</button>
    <footer>Úložisko: {initial.durable ? 'trvalé' : 'nedostupné'}</footer>
  </main>;
}
` },
  { path: 'src/index.css', content: `*{box-sizing:border-box}body{margin:0;background:#f4f6f5;color:#17211c;font-family:system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:24px}form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
input{flex:1 1 160px;min-width:0;padding:10px;border:1px solid #9aa8a0;border-radius:8px;font:inherit}
button{padding:10px 14px;border:0;border-radius:8px;background:#1c7c4a;color:#fff;font:inherit}[role=alert]{flex-basis:100%;color:#b42318;margin:0}
ul{padding:0;list-style:none}li{margin:8px 0;padding:12px;border-radius:8px;background:#fff}footer{margin-top:16px;color:#56635c}
` },
];
