import { useEffect, useMemo, useRef, useState } from "react";
import { Command as CommandIcon, Mic, MousePointerClick, Snowflake, Volume2, VolumeX, X } from "lucide-react";
import { POINT_EDIT, runtimeConfig } from "../config";
import { teamLabel } from "@point-edit/core";
import { isTyping } from "../inspect/events";
import { useSpeech } from "./useSpeech";
import { creates } from "./creates";

export type BarCommand = {
  /** Typed after the slash, e.g. "diagnose". */
  name: string;
  hint: string;
  /** "component" offers component names as completions; "text" takes free text. */
  arg?: "component" | "text";
  /** Greyed out (and refused) when nothing is selected. */
  needsSelection?: boolean;
  run: (arg: string) => void;
};

type Props = {
  /** What a request would edit, e.g. "ProjectCard (all 6)"; null when nothing is selected. */
  target: string | null;
  commands: BarCommand[];
  componentNames: string[];
  /** A plain request for the AI. */
  onPrompt: (text: string) => void;
  /** A request for something new on the page. */
  onCreate: (text: string) => void;
  /** The conversation about a new component, when one is open: plain text goes to it. */
  chat: "open" | "busy" | null;
  /** The conversation is shown in here. */
  chatSlot: (el: HTMLElement | null) => void;
  /** Increment to focus the input (Cmd/Ctrl+K, Ask AI). */
  focusSignal: number;
  frozen: boolean;
  message: string | null;
  /** A button beside the message, such as Retry. */
  messageAction?: { label: string; run: () => void } | null;
  /** An AI request is in flight. */
  busy: boolean;
  onExit: () => void;
  /** Which view Dev Mode shows: the canvas of cards or the live page. */
  onCanvas: boolean;
  onView: (canvas: boolean) => void;
  /** Answers and preview summaries are read aloud. */
  voiceOut: boolean;
  onToggleVoice: () => void;
};

type Suggestion = { value: string; label: string; hint: string; disabled?: boolean };

const CHIPS = ["/diagnose", "/select ", "/apply", "/agent ", "/freeze", "/voice"];
const canSpeak = typeof speechSynthesis !== "undefined";

/** `select Header`, `go to Header` and `find search` work without the slash. */
function normalise(input: string): string {
  const text = input.trim();
  const goTo = /^(?:go to|select)\s+(.+)$/i.exec(text);
  if (goTo) return `/select ${goTo[1]}`;
  const find = /^find\s+(.+)$/i.exec(text);
  if (find) return `/find ${find[1]}`;
  return text;
}

export default function CommandBar({
  target,
  commands,
  componentNames,
  onPrompt,
  onCreate,
  chat,
  chatSlot,
  focusSignal,
  frozen,
  message,
  messageAction,
  busy,
  onExit,
  onCanvas,
  onView,
  voiceOut,
  onToggleVoice,
}: Props) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const speech = useSpeech((text) => setValue(text));

  const chatting = chat !== null;
  useEffect(() => {
    if (focusSignal > 0 || chatting) input.current?.focus();
  }, [focusSignal, chatting]);

  // Hold V to talk (outside text fields), like a walkie-talkie.
  useEffect(() => {
    if (!speech.supported) return;
    const down = (e: KeyboardEvent) => {
      if (e.repeat || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "v") return;
      e.preventDefault();
      speech.start();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "v") speech.stop();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [speech.supported, speech.start, speech.stop]);

  const suggestions = useMemo<Suggestion[]>(() => {
    const text = value.trimStart();
    if (!text.startsWith("/")) return [];
    const [rawName, ...rest] = text.slice(1).split(" ");
    const name = rawName.toLowerCase();
    const argText = rest.join(" ").toLowerCase();
    const exact = commands.find((c) => c.name === name);

    // Completing an argument: `/select Proj` → ProjectCard, ProjectGrid.
    if (exact?.arg === "component" && text.includes(" ")) {
      return componentNames
        .filter((n) => n.toLowerCase().includes(argText))
        .slice(0, 8)
        .map((n) => ({ value: `/${exact.name} ${n}`, label: n, hint: "Select this component" }));
    }
    if (text.includes(" ")) return [];
    return commands
      .filter((c) => c.name.startsWith(name))
      .map((c) => ({
        value: `/${c.name}${c.arg ? " " : ""}`,
        label: `/${c.name}`,
        hint: c.needsSelection && !target ? `${c.hint} (select something first)` : c.hint,
        disabled: c.needsSelection && !target,
      }));
  }, [value, commands, componentNames, target]);

  useEffect(() => setActive(0), [suggestions.length]);

  const run = (raw: string) => {
    setError(null);
    const text = normalise(raw);
    if (!text) return;
    if (!text.startsWith("/")) {
      if (busy || chat === "busy") {
        setError("Still working on the last request.");
        return;
      }
      const isNew = chatting || creates(text, target !== null);
      if (!target && !isNew) {
        setError("Select what to change first, or ask for something new.");
        return;
      }
      (isNew ? onCreate : onPrompt)(text);
      setValue("");
      // Hand the keyboard back so the preview's K / B / X work straight away. Cmd+K returns here.
      // A conversation goes on.
      if (!isNew) input.current?.blur();
      return;
    }
    const [rawName, ...rest] = text.slice(1).split(" ");
    const command = commands.find((c) => c.name === rawName.toLowerCase());
    const arg = rest.join(" ").trim();
    if (!command) {
      setError(`Unknown command /${rawName}. Type / to see them all.`);
      return;
    }
    if (command.needsSelection && !target) {
      setError(`/${command.name} needs a selection.`);
      return;
    }
    if (command.arg && !arg) {
      setValue(`/${command.name} `);
      setError(`/${command.name} needs ${command.arg === "component" ? "a component's name" : "some text"}: type it after the command.`);
      return;
    }
    command.run(arg);
    setValue("");
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && suggestions.length) {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && suggestions.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Tab" && suggestions.length) {
      e.preventDefault();
      setValue(suggestions[active].value);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = suggestions[active];
      // Enter on a highlighted suggestion completes it, unless the typed text is already a full command.
      const typedName = value.trim().slice(1).split(" ")[0];
      const typedIsCommand = commands.some((c) => c.name === typedName.toLowerCase());
      if (pick && !pick.disabled && (!typedIsCommand || value.trim().includes(" "))) run(pick.value);
      else run(value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (value) setValue("");
      else input.current?.blur();
    }
  };

  const { team, ai } = runtimeConfig();
  const status = error ?? speech.error ?? (busy ? "Thinking…" : message);
  const placeholder = chatting ? "Answer the AI" : target ? `Describe a change, or type / for commands` : "Select something, or say what to add";

  return (
    <div
      {...{ [POINT_EDIT.overlayAttr]: "" }}
      className="fixed bottom-4 left-1/2 w-[min(600px,calc(100vw-2rem))] -translate-x-1/2"
      style={{ zIndex: POINT_EDIT.zIndex + 2 }}
    >
      {focused && suggestions.length > 0 && (
        <ul
          role="listbox"
          id="pe-command-suggestions"
          aria-label="Commands"
          className="absolute bottom-full mb-2 max-h-64 w-full overflow-y-auto rounded-xl border border-white/15 bg-neutral-950/95 p-1 text-xs text-white shadow-2xl backdrop-blur"
        >
          {suggestions.map((s, i) => (
            <li
              key={s.value}
              role="option"
              aria-selected={i === active}
              aria-disabled={s.disabled}
              // mousedown, not click: keep focus in the input.
              onMouseDown={(e) => {
                e.preventDefault();
                if (!s.disabled) run(s.value);
              }}
              onMouseEnter={() => setActive(i)}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 ${i === active ? "bg-white/10" : ""} ${s.disabled ? "opacity-40" : ""}`}
            >
              <span className="font-mono text-amber-200">{s.label}</span>
              <span className="truncate text-white/50">{s.hint}</span>
            </li>
          ))}
        </ul>
      )}

      <div
        className="rounded-xl border border-amber-400/40 bg-neutral-950/95 px-3 py-2 text-white shadow-2xl backdrop-blur"
        // Anywhere on the bar that isn't a control of its own is the field.
        onMouseDown={(e) => {
          if ((e.target as Element).closest("button, input, textarea, a, select, [role=log]")) return;
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <MousePointerClick size={12} className="shrink-0 text-amber-300" />
            <span className="shrink-0 font-semibold text-amber-300">
              Dev Mode{team !== "developer" && <span className="font-normal text-amber-200/80"> · {teamLabel(team)} team</span>}
            </span>
            <span role="group" aria-label="View" className="inline-flex shrink-0 rounded-md bg-white/10 p-0.5">
              {(
                [
                  [true, "Canvas", "Show the page as cards (C)"],
                  [false, "Live page", "Back to the live page (C)"],
                ] as const
              ).map(([canvas, label, title]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={onCanvas === canvas}
                  title={title}
                  onClick={() => onView(canvas)}
                  className={`rounded px-1.5 py-px font-semibold ${onCanvas === canvas ? "bg-amber-400 text-black" : "text-white/60 hover:text-white"}`}
                >
                  {label}
                </button>
              ))}
            </span>
            <span className="truncate text-white/50">{chatting ? "New component" : target ? `Editing: ${target}` : "Nothing selected"}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-2">
            {ai && (
              <span
                title={ai.demo ? "No API key: a few built-in demo answers work. Add a key to .env.local for real ones." : `Answers come from ${ai.model}`}
                className="hidden max-w-36 truncate text-white/40 sm:inline"
              >
                {ai.demo ? "Demo AI" : ai.model}
              </span>
            )}
            {canSpeak && (
              <button
                type="button"
                onClick={onToggleVoice}
                aria-pressed={voiceOut}
                aria-label={voiceOut ? "Stop reading answers aloud" : "Read answers aloud"}
                title={voiceOut ? "Voice on (/voice)" : "Voice off (/voice)"}
                className={`rounded p-0.5 hover:bg-white/10 ${voiceOut ? "text-amber-300" : "text-white/50 hover:text-white"}`}
              >
                {voiceOut ? <Volume2 size={13} /> : <VolumeX size={13} />}
              </button>
            )}
            {frozen && (
              <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-sky-200">
                <Snowflake size={11} /> Frozen
              </span>
            )}
            <button
              type="button"
              onClick={onExit}
              aria-label="Exit Dev Mode (Shift+D)"
              title="Exit Dev Mode (Shift+D)"
              className="rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
            >
              <X size={13} />
            </button>
          </span>
        </div>

        <div ref={chatSlot} />
        <div className="flex items-center gap-2">
          <CommandIcon size={15} className="shrink-0 text-white/40" />
          <input
            ref={input}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={speech.listening ? "Listening… release to stop" : placeholder}
            aria-label="Command bar"
            role="combobox"
            aria-expanded={focused && suggestions.length > 0}
            aria-controls="pe-command-suggestions"
            className="min-w-0 flex-1 bg-transparent py-1 text-sm text-white outline-none placeholder:text-white/35"
          />
          <kbd className="hidden shrink-0 rounded border border-white/20 px-1 font-mono text-[10px] text-white/50 sm:inline">
            ⌘K
          </kbd>
          {speech.supported && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                speech.start();
              }}
              onPointerUp={speech.stop}
              onPointerLeave={speech.stop}
              aria-label="Hold to talk (or hold V)"
              title="Hold to talk (or hold V)"
              aria-pressed={speech.listening}
              className={`shrink-0 rounded-md p-1.5 ${speech.listening ? "bg-red-500 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
            >
              <Mic size={15} />
            </button>
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {status ? (
            <p role="status" className={`text-[11px] ${error || speech.error ? "text-red-300" : "text-amber-200"}`}>
              {status}
              {status === message && messageAction && (
                <button
                  type="button"
                  onClick={messageAction.run}
                  className="ml-2 rounded bg-amber-400 px-1.5 py-px font-semibold text-black hover:bg-amber-300"
                >
                  {messageAction.label}
                </button>
              )}
            </p>
          ) : (
            !chatting &&
            CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setValue(chip);
                  input.current?.focus();
                }}
                className="rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-white/60 hover:bg-white/10 hover:text-white"
              >
                {chip.trim()}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
