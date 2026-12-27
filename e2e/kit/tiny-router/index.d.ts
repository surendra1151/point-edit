import type { ReactNode } from "react";
export function Route(props: { path?: string; index?: boolean; element?: ReactNode; children?: ReactNode }): ReactNode;
export function Routes(props: { children?: ReactNode }): ReactNode;
export function Outlet(): ReactNode;
export function Link(props: { to: string; className?: string; children?: ReactNode }): ReactNode;
export function useParams(): Record<string, string | undefined>;
