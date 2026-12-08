import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PointEdit } from "@point-edit/react";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <PointEdit />
  </StrictMode>,
);
