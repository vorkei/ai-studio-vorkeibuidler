import { AppLayoutProps } from "../types";

const MIN_CONTENT_HEIGHT = "100vh";
const MAX_CONTENT_WIDTH = "400px";

const AppLayout = ({ children }: AppLayoutProps) => {
  return (
    <div className="app-layout">
      <header className="app-layout__header">
        <h1 className="app-layout__title">Pomodoro časovač</h1>
      </header>
      <main className="app-layout__main" style={{ minHeight: MIN_CONTENT_HEIGHT }}>
        <div className="app-layout__container" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
          {children}
        </div>
      </main>
      <footer className="app-layout__footer">
        <p className="app-layout__footer-text">© {new Date().getFullYear()} Pomodoro časovač</p>
      </footer>
    </div>
  );
};

export default AppLayout;