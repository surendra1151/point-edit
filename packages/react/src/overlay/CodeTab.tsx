import { useState, type ReactNode } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { can, runtimeConfig } from "../config";
import { componentProps, draftIdOf, previewValue, type SourceLocation } from "../inspect/componentInfo";
import { copyText } from "./CopyButton";
import CodeView from "./CodeView";
import {
  EDITOR_OPTIONS,
  canOpenLocally,
  getCustomTemplate,
  getEditorChoice,
  githubUrl,
  openInEditor,
  setCustomTemplate,
  setEditorChoice,
  type EditorChoice,
} from "../inspect/openSource";
import { isCanvas } from "./describe";
import { Section } from "./Section";

/** Where the selected part is in the code, and that code. */

const MAX_PROPS = 20;

function SourceActions({ source }: { source: SourceLocation }) {
  const [editor, setEditor] = useState<EditorChoice>(getEditorChoice);
  const [template, setTemplate] = useState(getCustomTemplate);
  const [message, setMessage] = useState<string | null>(null);
  const local = canOpenLocally();
  const github = githubUrl(source);
  const path = `${source.file}:${source.line}:${source.column}`;

  const open = async () => {
    setMessage(null);
    const error = await openInEditor(source);
    if (error) setMessage(error);
  };

  const copy = async () => {
    setMessage((await copyText(path)) ? "Copied path" : "Couldn't copy the path.");
  };

  return (
    <div className="space-y-2">
      <code className="block break-all rounded bg-white/5 px-2 py-1.5 font-mono text-xs text-white/80">{path}</code>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={open}
          className="inline-flex items-center gap-1.5 rounded bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-200"
        >
          <ExternalLink size={13} />
          {local ? "Open in editor" : "View on GitHub"}
        </button>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10"
        >
          <Copy size={13} /> Copy path
        </button>
        {local && github && (
          <a
            href={github}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2.5 py-1 text-xs hover:bg-white/10"
          >
            GitHub
          </a>
        )}
      </div>
      {local && (
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-2 text-xs text-white/60">
            Editor
            <select
              value={editor}
              onChange={(e) => {
                const value = e.target.value as EditorChoice;
                setEditor(value);
                setEditorChoice(value);
              }}
              className="rounded-lg pe-field px-1.5 py-0.5 text-xs text-white"
            >
              {EDITOR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {editor === "custom" && (
            <input
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value);
                setCustomTemplate(e.target.value);
              }}
              placeholder="zed://file/{path}:{line}:{column}"
              className="rounded-lg pe-field px-2 py-1 font-mono text-[11px] text-white placeholder:text-white/55"
            />
          )}
        </div>
      )}
      {message && <p className="text-xs text-white/60" role="status">{message}</p>}
    </div>
  );
}

type Props = {
  selected: Element;
  info: { source: SourceLocation | null; own: boolean; classes: string[]; props: ReturnType<typeof componentProps> | null };
  /** The components it's in, where no other tab has them. */
  chain: ReactNode;
  onEditCode: (source: SourceLocation) => void;
};

export default function CodeTab({ selected, info, chain, onEditCode }: Props) {
  const propEntries = info.props ? Object.entries(info.props).filter(([key]) => key !== "children") : [];
  return (
    <>
        <Section title="Source">
          {!info.own && info.source && !isCanvas(selected) && (
            <p className="mb-2 text-xs text-white/60">
              This element has no JSX of its own (likely rendered by a library). Showing the nearest component that renders it.
            </p>
          )}
          {draftIdOf(info.source?.file) ? (
            // A draft isn't in the project's code yet: edit it below, and placing it adds it to the code.
            <p className="text-xs text-white/60">
              This draft isn't in your code yet. Edit it below, and place it on the page to add it.
            </p>
          ) : info.source ? (
            <SourceActions source={info.source} />
          ) : (
            <p className="text-xs text-white/60">No source information for this element.</p>
          )}
        </Section>

        {info.source && runtimeConfig().sourceEndpoint && (
          <Section title="Code">
            <CodeView
              source={info.source}
              onEdit={runtimeConfig().editEndpoint && can("code") ? () => onEditCode(info.source!) : undefined}
            />
          </Section>
        )}

        {info.classes.length > 0 && (
          <Section title={`Classes (${info.classes.length})`}>
            <div className="flex flex-wrap gap-1">
              {info.classes.map((c, i) => (
                <code key={`${c}-${i}`} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-white">
                  {c}
                </code>
              ))}
            </div>
          </Section>
        )}

        {info.source && (
          <Section title={`Props of ${info.source.component}`}>
            {info.props === null ? (
              <p className="text-xs text-white/50">
                Props are readable in dev builds (production minifies component names).
              </p>
            ) : propEntries.length === 0 ? (
              <p className="text-xs text-white/50">No props.</p>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
                {propEntries.slice(0, MAX_PROPS).map(([key, value]) => (
                  <div key={key} className="contents">
                    <dt className="text-white/80">{key}</dt>
                    <dd className="min-w-0 break-all text-white/80">{previewValue(value)}</dd>
                  </div>
                ))}
                {propEntries.length > MAX_PROPS && (
                  <p className="col-span-2 text-white/55">+{propEntries.length - MAX_PROPS} more</p>
                )}
              </dl>
            )}
          </Section>
        )}
      {chain}
    </>
  );
}
