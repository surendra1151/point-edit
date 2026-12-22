import { useState } from "react";
import Action from "./Action";

export default function App() {
  const [message, setMessage] = useState("Choose an action to see its state.");
  return (
    <main>
      <small>PALETTE / COMPONENTS</small>
      <h1>One component, three uses</h1>
      <section>
        <Action label="Publish" onClick={() => setMessage("Published.")} />
        <Action tone="secondary" label="Save draft" onClick={() => setMessage("Saved as a draft.")} />
        <Action tone="secondary" label="Reset" onClick={() => setMessage("Choose an action to see its state.")} />
      </section>
      <p role="status">{message}</p>
      <footer>
        Press Shift+D and open Design system. Find Action and compare its three uses before changing shared styles.
      </footer>
    </main>
  );
}
