import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PointEdit } from "@point-edit/react";
import { Invite } from "./Invite";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Invite />
    <PointEdit />
  </StrictMode>,
);
