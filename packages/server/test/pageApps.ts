import fs from "node:fs";
import path from "node:path";
import type { AppPages, ComposeRequest, NewPage, PageFacts } from "@point-edit/core";
import { createEditor } from "../src/editor.js";
import { project } from "./project.js";

/** Small apps with routes, and their pages listed, added and changed as from the page. */

export const ROUTER = `declare module "react-router-dom" {
  import type { ComponentType, ReactNode } from "react";
  export type RouteObject = { path?: string; index?: boolean; id?: string; element?: ReactNode; Component?: ComponentType; loader?: () => unknown; handle?: { title: string }; lazy?: () => Promise<{ element?: ReactNode; Component?: ComponentType }>; children?: RouteObject[] };
  export function Routes(p: { children?: ReactNode }): ReactNode;
  export function Switch(p: { children?: ReactNode }): ReactNode;
  export function Route(p: { path?: string; index?: boolean; exact?: boolean; element?: ReactNode; component?: ComponentType; children?: ReactNode }): ReactNode;
  export function BrowserRouter(p: { basename?: string; children?: ReactNode }): ReactNode;
  export function HashRouter(p: { children?: ReactNode }): ReactNode;
  export function Navigate(p: { to: string }): ReactNode;
  export function Redirect(p: { from?: string; to: string }): ReactNode;
  export function Outlet(): ReactNode;
  export function Link(p: { to: string; className?: string; children?: ReactNode }): ReactNode;
  export function NavLink(p: { to: string; className?: string; children?: ReactNode }): ReactNode;
  export function createBrowserRouter(routes: RouteObject[], options?: { basename?: string }): unknown;
}
`;
export const view = (name: string, body = `<h1>${name}</h1>`, how = "export default ") => `${how}function ${name}() {\n  return <div>${body}</div>;\n}\n`;
export const LAYOUT = `import { Link, Outlet } from "react-router-dom";

export default function Layout() {
  return (
    <>
      <nav>
        <Link to="/">Home</Link>
        <Link to="/pricing" className="link">Pricing</Link>
      </nav>
      <Outlet />
    </>
  );
}
`;
export const pages = { "src/router.d.ts": ROUTER, "src/pages/Home.tsx": view("Home"), "src/pages/Pricing.tsx": view("Pricing"), "src/Layout.tsx": LAYOUT };
export const routes = (inner: string, head = "") => `import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Pricing from "./pages/Pricing";
import Layout from "./Layout";
${head}
export const kept = [Navigate, Outlet, Layout, Home, Pricing];
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
${inner}
      </Routes>
    </BrowserRouter>
  );
}
`;
export const FLAT = '        <Route path="/" element={<Home />} />\n        <Route path="/pricing" element={<Pricing />} />\n        <Route path="*" element={<p>Not found</p>} />';

export function app(files: Record<string, string>) {
  const p = project(files);
  const editor = createEditor({ root: p.root, apply: p.apply, compose: p.compose });
  const list = async () => {
    const r = await editor.handle({ action: "pages" });
    if (!r.ok) throw new Error(r.error);
    return r as unknown as AppPages;
  };
  const add = async (more: Partial<NewPage> = {}) => {
    const now = await list();
    const r = await p.compose.handle({ action: "page", page: { name: "About", address: "/about", start: "sections", place: now.places[0]?.id ?? "", ...more } });
    if (!r.ok) return { error: r.error };
    if (r.action !== "plan") throw new Error(r.action);
    const done = p.apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return { note: r.note, id: done.applyId };
  };
  const facts = async (address: string) => {
    const r = await editor.handle({ action: "page-facts", address });
    if (!r.ok) throw new Error(r.error);
    return r as unknown as PageFacts;
  };
  const change = async (request: ComposeRequest) => {
    const r = await p.compose.handle(request);
    if (!r.ok) return { error: r.error };
    if (r.action !== "plan") throw new Error(r.action);
    const done = p.apply.write(r.planId);
    if ("error" in done) throw new Error(done.error);
    return { note: r.note ?? "", id: done.applyId, summary: r.summary };
  };
  const there = (file: string) => fs.existsSync(path.join(p.root, file));
  return { ...p, editor: editor.handle, list, add, facts, change, there };
}
