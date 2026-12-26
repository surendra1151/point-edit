import { useEffect, useState } from "react";
// @ts-ignore: the tests put it in node_modules
import { Button, Field, Input, Menu } from "tiny-kit";

export function Invite() {
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState(false);
  useEffect(() => {
    // Dev Mode holds clicks back, so the tests open things this way.
    const menu = () => setOpen(true);
    const swap = () => setLate(true);
    window.addEventListener("kit:menu", menu);
    window.addEventListener("kit:swap", swap);
    return () => {
      window.removeEventListener("kit:menu", menu);
      window.removeEventListener("kit:swap", swap);
    };
  }, []);
  return (
    <section style={{ padding: 60, width: 320, display: "grid", gap: 90, justifyItems: "start" }}>
      <Field>
        <Input placeholder="you@example.com" />
      </Field>
      <Menu open={open} items={["Viewer", "Editor"]} />
      <Button tone="main">Send invite</Button>
      {late ? (
        <Button>Cancel</Button>
      ) : (
        <Button>Cancel</Button>
      )}
    </section>
  );
}
