import { useState } from "react";

const items = ["Check the landing page", "Review the launch email", "Schedule the announcement"];

export default function App() {
  const [done, setDone] = useState([items[0]]);
  return (
    <main>
      <small>ORBIT / RELEASE 01</small>
      <h1>Launch checklist</h1>
      <progress aria-label="Launch progress" value={done.length} max={items.length} />
      <p>
        {done.length} of {items.length} complete
      </p>
      {items.map((item) => (
        <label key={item}>
          <input
            type="checkbox"
            checked={done.includes(item)}
            onChange={(event) => setDone(event.target.checked ? [...done, item] : done.filter((v) => v !== item))}
          />
          {item}
        </label>
      ))}
      <footer>Press Shift+D, switch to the page with C and select the heading to find its source.</footer>
    </main>
  );
}
