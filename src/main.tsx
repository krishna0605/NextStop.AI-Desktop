import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/geist";
import "./App.css";
import App from "./App";
import { CaptureLabView } from "./views/CaptureLabView";

const RootComponent =
  typeof window !== "undefined" && window.location.hash === "#capture-lab"
    ? CaptureLabView
    : App;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootComponent />
  </React.StrictMode>,
);


