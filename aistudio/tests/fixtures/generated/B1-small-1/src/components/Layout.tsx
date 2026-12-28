import { LayoutProps } from "../types";

const Layout = ({ children }: LayoutProps) => {
  return (
    <div className="app-layout">
      <header className="app-header">
        <h1 className="app-title">Pomodoro Timer</h1>
      </header>

      <main className="app-main">{children}</main>

      <footer className="app-footer">
        <p className="footer-text">© {new Date().getFullYear()} Pomodoro Timer</p>
      </footer>
    </div>
  );
};

export default Layout;