import { Children, createContext, createElement as h, useContext, useEffect, useState } from "react";

/** As much of a router as the tests need: routes in routes, `index`, `:id` and `*`. */
const Within = createContext(null);
const Params = createContext({});
export const Route = () => null;
export const Outlet = () => useContext(Within);
export const useParams = () => useContext(Params);
export function Link({ to, ...rest }) {
  return h("a", {
    ...rest,
    href: to,
    onClick: (e) => {
      e.preventDefault();
      history.pushState(null, "", to);
      dispatchEvent(new Event("popstate"));
    },
  });
}
const split = (path) => path.split("/").filter(Boolean);
function match(routes, parts) {
  let best = null;
  for (const { props } of Children.toArray(routes)) {
    const own = split(props.path ?? "");
    const all = own[0] === "*";
    if (!all && own.some((p, i) => (p.startsWith(":") ? !parts[i] : p !== parts[i]))) continue;
    const params = Object.fromEntries(own.flatMap((p, i) => (p.startsWith(":") ? [[p.slice(1), parts[i]]] : [])));
    const rest = parts.slice(own.length);
    const inner = props.children ? match(props.children, rest) : null;
    if (props.children ? !inner : !all && rest.length) continue;
    const found = { score: (all ? -1 : own.reduce((n, p) => n + (p.startsWith(":") ? 1 : 2), 0)) + (inner?.score ?? 0), params: { ...params, ...inner?.params }, element: inner ? h(Within.Provider, { value: inner.element }, props.element) : props.element };
    if (!best || found.score > best.score) best = found;
  }
  return best;
}
export function Routes({ children }) {
  const [at, setAt] = useState(location.pathname);
  useEffect(() => {
    const moved = () => setAt(location.pathname);
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);
  const found = match(children, split(at));
  return found && h(Params.Provider, { value: found.params }, found.element);
}
