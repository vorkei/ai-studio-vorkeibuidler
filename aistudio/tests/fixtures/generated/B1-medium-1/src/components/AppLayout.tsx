import { ReactNode } from 'react';

export interface AppLayoutProps {
  children: ReactNode;
}

export const AppLayout = ({ children }: AppLayoutProps): JSX.Element => (
  <div className="app-layout">
    <header className="app-layout__header">
      <h1>Pomodoro Časovač</h1>
    </header>
    <main className="app-layout__main">{children}</main>
    <footer className="app-layout__footer">
      <p>© {new Date().getFullYear()} Pomodoro App</p>
    </footer>
  </div>
);