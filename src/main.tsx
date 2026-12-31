import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import CleanApp from "./clean/CleanApp";
import "./design/base.css";
import "./design/app.css";
import "./design/proofs.css";
import "./clean/clean.css";

/** The same page serves the main window and the font cleaner's. */
const label = (
  window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }
).__TAURI_INTERNALS__?.metadata?.currentWindow?.label;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{label === "clean" ? <CleanApp /> : <App />}</React.StrictMode>,
);
