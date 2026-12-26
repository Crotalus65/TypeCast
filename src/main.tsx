import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./design/base.css";
import "./design/app.css";
import "./design/proofs.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
