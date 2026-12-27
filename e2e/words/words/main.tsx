import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PointEdit } from "@point-edit/react";
import { Basket } from "./Basket";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Basket />
    <PointEdit />
  </StrictMode>,
);
