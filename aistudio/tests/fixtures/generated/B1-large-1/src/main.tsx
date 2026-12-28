import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Chýba #root element v index.html");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
