import { cloneElement, createElement as h, forwardRef } from "react";
import { createPortal } from "react-dom";

// Stands in for a component library: what it draws has no tags, and it does what real ones do. It wraps
// the words in pieces of its own, opens a menu elsewhere on the page, and draws copies of its children.
export const Button = forwardRef(({ children, tone, ...rest }, ref) =>
  h("button", { ref, type: "button", className: "kit-button", ...rest }, h("span", { className: "kit-inner" }, h("span", { className: "kit-label" }, children))),
);
export const Menu = ({ open, items }) =>
  h("div", { className: "kit-menu" }, "Role", open && createPortal(h("ul", { className: "kit-list", style: { position: "fixed", top: 20, left: 420 } }, items.map((i) => h("li", { key: i }, i))), document.body));
export const Field = ({ children }) => h("div", { className: "kit-field" }, cloneElement(children, { "aria-label": "Email" }));
export const Input = (props) => h("input", props);
