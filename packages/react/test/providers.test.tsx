// @vitest-environment happy-dom
import { act, createContext, useContext } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { withPageContext } from "../src/inspect/providers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Language = createContext<string | null>(null);
const Theme = createContext("light");
const mount = () => {
  const el = document.body.appendChild(document.createElement("div"));
  return { el, root: createRoot(el) };
};
function Draft() {
  const language = useContext(Language);
  if (!language) throw new Error("no provider");
  return (
    <p>
      {language} {useContext(Theme)}
    </p>
  );
}

it("gives a separate root the page's contexts, the nearest value first", () => {
  const page = mount();
  const tag = { "data-pe-id": "src/App.tsx:1:1:App" };
  act(() =>
    page.root.render(
      <Language.Provider value="en">
        <header {...tag} />
        <Theme.Provider value="dim">
          <Theme.Provider value="dark">
            <main {...tag} />
          </Theme.Provider>
        </Theme.Provider>
      </Language.Provider>,
    ),
  );
  const draft = mount();
  act(() => draft.root.render(withPageContext(<Draft />)));
  expect(draft.el.textContent).toBe("en dark");
  act(() => page.root.unmount());
  // With no page to read from, it renders as it is.
  expect(withPageContext("x")).toBe("x");
});
