import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  Code2,
  Command,
  Copy,
  Github,
  Layers,
  LifeBuoy,
  Menu,
  MousePointer2,
  Palette,
  Scan,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import "./style.css";

const repo = "https://github.com/surendra1151/point-edit";
const pages = [
  ["start", "Quickstart", MousePointer2, "Get started"],
  ["install", "Installation", Terminal, "Get started"],
  ["examples", "Example apps", Layers, "Get started"],
  ["inspect", "Inspect & diagnose", Scan, "Workflows"],
  ["compose", "Create components", Box, "Workflows"],
  ["design", "Design system", Palette, "Workflows"],
  ["ai", "AI setup", Sparkles, "Reference"],
  ["release", "Production builds", ShieldCheck, "Reference"],
  ["help", "Troubleshooting", LifeBuoy, "Reference"],
];
const examples = [
  [
    "react-vite",
    "Launch checklist",
    "React · CSS",
    "Select the heading and jump to App.jsx. Toggle tasks to see how the same source renders different states.",
  ],
  [
    "react-tailwind",
    "Event ticket",
    "TypeScript · Tailwind",
    "Select Reserve a spot, open Diagnose and preview removing the conflicting padding utility.",
  ],
  [
    "design-system",
    "Component gallery",
    "TypeScript · CSS",
    "Find Action in Design system. Compare three uses of one component before changing its styles.",
  ],
];
function Code({ children }) {
  const [state, set] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      set("Copied");
    } catch {
      set("Select text to copy");
    }
    setTimeout(() => set(""), 2000);
  }
  return (
    <div className="code">
      <pre>
        <code>{children}</code>
      </pre>
      <button aria-label="Copy code" onClick={copy}>
        {state}
        {state === "Copied" ? <Check /> : <Copy />}
      </button>
    </div>
  );
}
function Setup() {
  const [tab, set] = useState(import.meta.env.MODE === "pages" ? 1 : 0);
  return (
    <>
      <div className="tabs">
        {["From this repo", "npm beta"].map((label, i) => (
          <button key={label} aria-pressed={tab === i} onClick={() => set(i)}>
            {label}
          </button>
        ))}
      </div>
      {tab ? (
        <>
          <p>
            Use the npm beta channel in your React + Vite app. Review the proposed edits before confirming.
          </p>
          <Code>{"npx point-edit@beta init --dry-run\nnpx point-edit@beta init\nnpm run dev"}</Code>
        </>
      ) : (
        <>
          <p>
            Available now. From the repository root, use Node 22 and npm to launch a working example. No AI key needed.
          </p>
          <Code>{"npm ci\nnpm run build\nnpm run dev -w examples/react-vite"}</Code>
          <a href={repo}>
            Get the repository <ArrowUpRight />
          </a>
        </>
      )}
    </>
  );
}
function Demo() {
  const [chosen, select] = useState("title");
  const [blue, toggle] = useState(false);
  const parts = { title: ["Heading", "<h2>", "EventCard.tsx:8"], action: ["Button", "<button>", "EventCard.tsx:9"] };
  const [name, tag, line] = parts[chosen];
  return (
    <div className="demo">
      <div className="surface">
        <div className="event">
          <svg viewBox="0 0 300 93" role="img" aria-label="Sun setting over layered hills">
            <rect width="300" height="93" fill="#ffddb3" />
            <circle cx="195" cy="53" r="40" fill="#ff6234" />
            <path d="M0 50Q52 10 136 63T300 24V93H0" fill="#ef9960" />
            <path d="M0 68Q49 30 122 62T300 43V93H0" fill="#be543b" />
            <path d="M0 85Q82 81 158 58T300 82V93H0" fill="#572f3e" />
            <path d="M0 56Q130 105 300 74V93H0" fill="#27263a" />
          </svg>
          <div>
            <small>FRI, AUG 14 · 7 PM</small>
            <button
              className="title"
              aria-pressed={chosen === "title"}
              onClick={() => select("title")}
              style={{ color: blue && chosen === "title" ? "#2859df" : undefined }}
            >
              Sunset sessions
            </button>
            <button
              className="action"
              aria-pressed={chosen === "action"}
              onClick={() => select("action")}
              style={{ background: blue && chosen === "action" ? "#2859df" : undefined }}
            >
              Reserve a seat
            </button>
          </div>
        </div>
      </div>
      <div className="inspector">
        <div className="kicker">
          <Scan /> Interactive preview
        </div>
        <h3>
          {name} <code>{tag}</code>
        </h3>
        <p>Pick the title or button on the ticket to inspect its source.</p>
        <div className="file">
          <Code2 />
          {line}
        </div>
        <button className="try" onClick={() => toggle(!blue)}>
          {blue ? "Undo preview" : "Preview in blue"} <ArrowRight />
        </button>
      </div>
    </div>
  );
}
function Content({ id }) {
  switch (id) {
    case "start":
      return (
        <>
          <h1>Edit React where it runs.</h1>
          <p className="lead">
            Point at a component in your browser, discover what styled it, and preview a change before writing it to
            your code.
          </p>
          <Demo />
          <h2>Start with a working app</h2>
          <Setup />
          <h2>Make your first edit</h2>
          <ol>
            <li>
              Open the local URL Vite prints. Press <kbd>Shift</kbd> + <kbd>D</kbd> or click <b>Dev Mode</b>.
            </li>
            <li>
              On the canvas, press <kbd>C</kbd> for the live page. Select the heading to see its component and source.
            </li>
            <li>
              Open Diagnose to check styles. Try a fix in the <a href="#examples">Tailwind example</a>, inspect the diff
              and undo it.
            </li>
          </ol>
        </>
      );
    case "install":
      return (
        <>
          <p>
            Use an existing React 18 or 19 app with Vite 5–8. Node 22 is the tested baseline. Start with a Git
            checkpoint.
          </p>
          <Setup />
          <h2>Install from a local build</h2>
          <p>Run <code>npm run pack:beta</code> in this repository. In your separate npm app, set PE to the checkout path and run:</p>
          <Code>{'PE=/absolute/path/to/point-edit\nnode "$PE/packages/cli/cli.mjs" init --local "$PE/dist/beta"\nnode "$PE/packages/cli/cli.mjs" doctor'}</Code>
          <p>Keep the tarballs available for reinstalls. Local file references belong to your machine.</p>
          <h2>What init does</h2>
          <p>
            The CLI detects npm, pnpm, Yarn or Bun from packageManager or the app lockfile. It adds the Vite plugin
            before React, mounts the overlay next to your root JSX and pins matching package versions.
          </p>
          <p>
            Use <code>--dry-run</code> for a preview, <code>--no-install</code> to edit files only or <code>--yes</code>{" "}
            for unattended setup. Run <code>npx point-edit@beta doctor</code> after installation to check the files and
            versions.
          </p>
          <h2>Manual integration</h2>
          <p>
            For custom configs or multiple roots, install these beta packages and adapt the snippets to
            your existing files.
          </p>
          <Code>{"npm install -D @point-edit/vite-plugin@beta\nnpm install @point-edit/react@beta"}</Code>
          <h3>vite.config.ts</h3>
          <Code>
            {
              'import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\nimport pointEdit from "@point-edit/vite-plugin";\n\nexport default defineConfig({\n  plugins: [pointEdit(), react()],\n});'
            }
          </Code>
          <h3>src/main.tsx</h3>
          <Code>
            {
              'import { createRoot } from "react-dom/client";\nimport { PointEdit } from "@point-edit/react";\nimport App from "./App";\n\ncreateRoot(document.getElementById("root")!).render(\n  <><App /><PointEdit /></>\n);'
            }
          </Code>
          <p>Restart Vite and open Dev Mode. Keep the package import intact in production.</p>
        </>
      );
    case "examples":
      return (
        <>
          <p>
            Run from a checkout of the repository. Each app includes the real overlay and a short exercise. Source edits
            change local files.
          </p>
          <Code>{"npm ci\nnpm run build"}</Code>
          {examples.map(([folder, title, stack, desc]) => (
            <section key={folder}>
              <h2>{title}</h2>
              <small>{stack}</small>
              <p>{desc}</p>
              <Code>{"npm run dev -w examples/" + folder}</Code>
              <a href={repo + "/tree/main/examples/" + folder}>
                Browse files <ArrowUpRight />
              </a>
            </section>
          ))}
        </>
      );
    case "inspect":
      return (
        <>
          <p>
            Press Shift+D, then C from the canvas. Select a visible element. The inspector shows its component, file,
            styles and related instances.
          </p>
          <Demo />
          <h2>Ask a question</h2>
          <p>
            In the command bar, type “Why is this overflowing?” Diagnose checks live layout and CSS, including clipping,
            stacking, truncation and contrast. It cannot reconstruct a past edit from the current page.
          </p>
          <h2>Review a fix</h2>
          <p>
            Preview a suggested fix and compare it with the original. Keep the preview, then use Apply to code to review
            the diff. Direct canvas operations can write immediately. Use Cmd/Ctrl+Z before restarting Vite.
          </p>
        </>
      );
    case "compose":
      return (
        <>
          <p>
            Open the playground and switch to the canvas. Create a blank component or describe one with an{" "}
            <a href="#ai">AI provider</a>.
          </p>
          <Code>{"npm run dev"}</Code>
          <h2>Start small</h2>
          <p>
            Try a component named <code>PricingCard</code> with a heading, description and button. Set defaults for
            required data so the card can render by itself.
          </p>
          <h2>Place the component</h2>
          <p>
            New drafts live in <code>.point-edit/drafts/</code>. Inspect the draft, drag it to a destination and review
            the proposed imports and JSX. After writing, check the page and the diff in Git.
          </p>
        </>
      );
    case "design":
      return (
        <>
          <p>Start the component gallery, then open the Design system tab in Dev Mode.</p>
          <Code>{"npm run dev -w examples/design-system"}</Code>
          <h2>Follow shared styles</h2>
          <p>
            Find Action and compare its uses. A change to the component definition can affect all three buttons. Check
            the CSS variables in src/style.css before editing.
          </p>
          <h2>Share the decision</h2>
          <p>
            Approvals live under <code>.point-edit/design</code>. Review these files in Git with your team. Use{" "}
            <code>/review</code> for a proposal. Selecting a mixed file includes all its edits.
          </p>
        </>
      );
    case "ai":
      return (
        <>
          <p>
            Inspection, manual edits and CSS diagnostics work without a provider. For generated changes, configure the
            Vite development server in the app’s <code>.env.local</code>.
          </p>
          <Code>{"GROQ_API_KEY=your_key_here"}</Code>
          <p>
            Restart the server. Keep keys out of browser code and Git. Review the project context sent to your provider
            before using company source.
          </p>
          <h2>Compatible providers</h2>
          <p>
            Set <code>POINT_EDIT_BASE_URL</code> and <code>POINT_EDIT_MODEL</code> alongside the key for an
            OpenAI-compatible provider.
          </p>
          <a href={repo + "#ai-setup"}>
            Provider guide <ArrowUpRight />
          </a>
        </>
      );
    case "release":
      return (
        <>
          <p>
            Leave the default plugin configuration in place for customer builds. The overlay is excluded at build time.
            Avoid aliases that resolve the package directly to its source.
          </p>
          <Code>{"npm run build"}</Code>
          <h2>Private review only</h2>
          <p>
            To give everyone who can load a private preview access to inspection, opt in explicitly. Source tags expose
            project file names. File-writing endpoints exist only on the development server.
          </p>
          <Code>{"pointEdit({ production: true, tagInProduction: true })"}</Code>
          <h2>Check the distribution</h2>
          <p>From this repository, run the production exclusion test and a separate consumer install.</p>
          <Code>{"npm run test:production\nnpx playwright install chromium\nnpm run test:consumer -- 19 8"}</Code>
        </>
      );
    default:
      return (
        <>
          <h2>Dev Mode is missing</h2>
          <p>
            Restart Vite after setup. Open the local development URL on the same machine and append{" "}
            <code>?pointedit</code>. Check the plugin and overlay versions match. A production build excludes the
            overlay by default.
          </p>
          <h2>Init cannot recognize my project</h2>
          <p>
            Use <a href="#install">manual integration</a> for dynamic configuration, custom entry filenames, SSR and
            multiple React roots. For workspaces, run from the app directory and use the repository’s package manager.
          </p>
          <h2>Undo is unavailable</h2>
          <p>
            Server restarts expire in-memory history. Compare local changes in Git before restoring any files. If a file
            changed after review, reopen the diff.
          </p>
          <h2>Cannot install the npm beta?</h2>
          <p>
            Use the <a href="#examples">repository examples</a> to try the library locally. No registry release is required to
            run them.
          </p>
        </>
      );
  }
}
function App() {
  const [hash, setHash] = useState(location.hash.slice(1));
  const [menu, setMenu] = useState(false);
  const [query, search] = useState("");
  const dialog = useRef(null);
  const current = pages.find(([id]) => id === hash) ?? pages[0];
  const [id, label, , group] = current;
  const next = pages[pages.indexOf(current) + 1];
  function openSearch() {
    search("");
    dialog.current.showModal();
  }
  useEffect(() => {
    const update = () => {
      setHash(location.hash.slice(1));
      setMenu(false);
      window.scrollTo(0, 0);
    };
    const keys = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("hashchange", update);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("keydown", keys);
    };
  }, []);
  useEffect(() => {
    document.title = label + " · Point-and-Edit";
  }, [label]);
  const matches = pages.filter((row) =>
    (
      row[0] +
      " " +
      row[1] +
      " " +
      row[3] +
      " " +
      ({
        start: "demo setup",
        install: "cli init vite npm doctor",
        inspect: "css overflow",
        design: "tokens approval",
        compose: "drafts",
        ai: "provider groq",
        release: "deploy",
        help: "undo",
      }[row[0]] ?? "")
    )
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  return (
    <>
      <header>
        <div className="bar">
          <a className="brand" href="#start">
            <span>
              <MousePointer2 fill="white" />
            </span>
            Point-and-Edit
          </a>
          <span className="badge">Beta</span>
          <button className="search" onClick={openSearch} aria-label="Search docs">
            <Search />
            <span>Search docs</span>
            <kbd>
              <Command /> K
            </kbd>
          </button>
          <a className="github" aria-label="GitHub" href={repo}>
            <Github /> <span>GitHub</span>
            <ArrowUpRight />
          </a>
          <button className="mobile" aria-label="Toggle navigation" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {menu ? <X /> : <Menu />}
          </button>
        </div>
      </header>
      <div className="layout">
        <nav className={menu ? "open" : ""}>
          {pages.map(([key, title, Icon, section], i) => (
            <React.Fragment key={key}>
              {pages[i - 1]?.[3] !== section && <h4>{section}</h4>}
              <a href={"#" + key} aria-current={id === key ? "page" : undefined} onClick={() => setMenu(false)}>
                <Icon />
                {title}
              </a>
            </React.Fragment>
          ))}
        </nav>
        <main key={id}>
          <div className="crumb">
            <BookOpen /> Docs <ChevronDown />
            {group}
          </div>
          {id !== "start" && <h1>{label}</h1>}
          <Content id={id} />
          {next && (
            <a className="next" href={"#" + next[0]}>
              Next · {next[1]} <ArrowRight />
            </a>
          )}
        </main>
      </div>
      <dialog ref={dialog} aria-label="Search documentation">
        <div>
          <Search />
          <input
            aria-label="Search pages"
            placeholder="Find a guide…"
            autoFocus
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matches.length) {
                e.preventDefault();
                location.hash = matches[0][0];
                dialog.current.close();
              }
            }}
          />
          <button aria-label="Close" onClick={() => dialog.current.close()}>
            <X />
          </button>
        </div>
        {matches.map(([key, title, Icon]) => (
          <a key={key} href={"#" + key} onClick={() => dialog.current.close()}>
            <Icon />
            {title}
          </a>
        ))}
        {!matches.length && <p>No matching guides.</p>}
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
