import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { startUpdates } from './services/appUpdate';
import { listenForInstall } from './services/install';
import './index.css';

listenForInstall();
// After the page has loaded, so keeping the app for offline use never slows down the first look.
if (document.readyState === 'complete') void startUpdates();
else window.addEventListener('load', () => void startUpdates(), { once: true });

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scopeLabel="Aplikácia VORKEI">
    <App />
  </ErrorBoundary>,
);
