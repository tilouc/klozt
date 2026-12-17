import "@fontsource-variable/familjen-grotesk";
import "@fontsource-variable/familjen-grotesk/wght-italic.css";
import "@fontsource-variable/chivo-mono";
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Disabled for Chrome Extension (MV3 uses the manifest background service worker instead)
// if ("serviceWorker" in navigator && import.meta.env.PROD) {
//   window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js"));
// }
