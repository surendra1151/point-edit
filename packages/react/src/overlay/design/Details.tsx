import { useState } from "react";
import { Pencil, Replace, Tag, Trash2 } from "lucide-react";
import type { DesignStyle, DesignUse } from "@point-edit/core";
import { can } from "../../config";
import { openInEditor } from "../../inspect/openSource";
import { Dialog, dialogButton } from "../compose/Dialog";
import { ApproveButton, isStyle, label, likeLabel, times, type Item } from "./items";
import { ChangeForm, hasTheme, isName, NameField, NO_THEME, PickStyle, swapsFor, ValueField, type OnChange } from "./StyleForms";

type Props = {
  item: Item;
  /** Every style, to pick another one from. */
  styles: DesignStyle[];
  el?: Element;
  onApprove: () => void;
  onChange: OnChange;
  onShow: (el: Element) => void;
  onClose: () => void;
};

type Doing = "look" | "replace" | "edit" | "name" | "delete";

const FROM = { app: "Defined in your app's theme.", tailwind: "One of Tailwind's defaults.", code: "Written directly in the code, not in a theme." };
const UNDO = "You can undo this only until the dev server restarts. After that, it can't be undone.";

/** One component or value: where it's used, and what you can do with it. */
export function Details({ item, styles, el, onApprove, onChange, onShow, onClose }: Props) {
  const [doing, setDoing] = useState<Doing>("look");
  const name = isStyle(item) ? label(item) : item.name;
  if (doing !== "look") return <Change doing={doing} item={item} styles={styles} name={name} onChange={onChange} onBack={() => setDoing("look")} onClose={onClose} />;

  // Tailwind's own can't be deleted, and a component only once nothing uses it.
  const canDelete = isStyle(item) ? item.from === "app" && item.editable : item.count === 0;
  return (
    <Dialog title={name} border="border-white/20" onClose={onClose}>
      <Facts item={item} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {/* Its own box: on a card it sinks to the bottom. */}
        <span className="flex">
          <ApproveButton item={item} name={name} onApprove={onApprove} />
        </span>
        {can("design") && isStyle(item) && item.editable && <Action icon={Pencil} text="Edit" onClick={() => setDoing("edit")} />}
        {can("design") && isStyle(item) && item.from === "code" && <Action icon={Tag} text="Add to theme" onClick={() => setDoing("name")} />}
        {can("design") && isStyle(item) && item.count > 0 && <Action icon={Replace} text="Replace" onClick={() => setDoing("replace")} />}
        {can("design") && canDelete && <Action icon={Trash2} text={isStyle(item) && item.overrides ? "Reset" : "Delete"} onClick={() => setDoing("delete")} />}
        <span className="flex-1" />
        {el && (
          <button type="button" onClick={() => onShow(el)} className={`${dialogButton} bg-white/10 hover:bg-white/15`}>
            Show on the canvas
          </button>
        )}
        <button type="button" data-first="" onClick={onClose} className={`${dialogButton} text-white/80 hover:bg-white/10`}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

function Action({ icon: Icon, text, onClick }: { icon: typeof Pencil; text: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-md bg-white/10 px-1.5 py-1 text-[11px] font-semibold text-white/80 hover:bg-white/15">
      <Icon size={12} /> {text}
    </button>
  );
}

function Facts({ item }: { item: Item }) {
  const [note, setNote] = useState<string | null>(null);
  const { approved } = item;
  const go = async (use: DesignUse) => setNote(await openInEditor({ ...use, id: "", component: "" }));
  return (
    <>
      <div id="pe-dialog-text" className="mt-2 space-y-1.5 text-white/75">
        {isStyle(item) ? (
          <p>
            <code className="break-all text-amber-100">{item.value}</code>
            {item.px !== undefined && item.name !== "full" && item.value !== `${item.px}px` ? ` (${item.px}px)` : ""}. {FROM[item.from]}
          </p>
        ) : (
          <button type="button" onClick={() => void go(item)} className="break-all text-left font-mono text-amber-100 hover:underline">
            {item.file}:{item.line}
          </button>
        )}
        {isStyle(item) && item.like && <p className="text-amber-200">Nearly the same as {likeLabel(item)}. It was probably meant to be that one.</p>}
        {approved && (
          <p>
            {approved.changed ? "It changed since it was approved" : "Approved"}
            {approved.by ? ` by ${approved.by}` : ""} on {approved.at}.
          </p>
        )}
        <p>
          {times(item.count)}
          {item.count ? ":" : "."}
        </p>
      </div>
      {item.uses.length > 0 && (
        <ul className="mt-1.5 max-h-60 overflow-auto rounded-md border border-white/15 bg-white/5 py-1">
          {item.uses.map((u, i) => (
            <li key={i}>
              <button type="button" onClick={() => void go(u)} title="Open in your editor" className="w-full truncate px-2 py-0.5 text-left font-mono text-[11px] text-white/80 hover:bg-white/10">
                {u.file}:{u.line}
              </button>
            </li>
          ))}
          {item.count > item.uses.length && <li className="px-2 py-0.5 text-white/50">and {item.count - item.uses.length} more</li>}
        </ul>
      )}
      {note && (
        <p role="alert" className="mt-2 text-amber-200">
          {note}
        </p>
      )}
    </>
  );
}

type ChangeProps = { doing: Exclude<Doing, "look">; item: Item; styles: DesignStyle[]; name: string; onChange: OnChange; onBack: () => void; onClose: () => void };

function Change({ doing, item, styles, name, onChange, onBack, onClose }: ChangeProps) {
  const [value, setValue] = useState(isStyle(item) ? item.value : "");
  const [newName, setNewName] = useState("");
  const [other, setOther] = useState((isStyle(item) && swapsFor(styles, item).find((s) => s.name === item.like)?.name) || "");
  const form = { onChange, onCancel: onBack };

  if (!isStyle(item) || doing === "delete") {
    const reset = isStyle(item) && item.overrides;
    const needsOther = isStyle(item) && !reset && item.count > 0;
    return (
      <Dialog key="delete" role="alertdialog" title={reset ? `Reset ${name}?` : `Delete ${name}?`} border="border-red-400/40" onClose={onClose}>
        <div id="pe-dialog-text" className="mt-2 space-y-2 text-white/75">
          <p>
            {!isStyle(item)
              ? `Nothing uses it. This deletes the component and its file, ${item.file}.`
              : reset
                ? "This takes your value out of the theme, and Tailwind's own value comes back everywhere it's used."
                : needsOther
                  ? `${times(item.count)}. Those places need another value, or they'd lose theirs.`
                  : "This takes it out of your theme. Nothing uses it."}
          </p>
          <p className="rounded-md border border-red-400/30 bg-red-500/10 px-2 py-1.5 text-red-100">You see the exact change before it's written. {UNDO}</p>
        </div>
        <ChangeForm
          {...form}
          danger
          go={reset ? "Review reset" : "Review delete"}
          ready={!needsOther || Boolean(other)}
          change={() =>
            isStyle(item) ? { do: "delete", kind: item.kind, name: item.name, with: needsOther ? other : undefined } : { do: "delete", kind: "component", name: item.name, file: item.file }
          }
        >
          {needsOther && <PickStyle text="Use instead" styles={styles} not={item} value={other} onValue={setOther} />}
        </ChangeForm>
      </Dialog>
    );
  }

  const { kind } = item;
  if (doing === "replace")
    return (
      <Dialog key="replace" title={`Replace ${name}`} border="border-white/20" onClose={onClose}>
        <p id="pe-dialog-text" className="mt-2 text-white/75">
          {times(item.count)}. Every place gets the other value; you see them all before anything is written.
        </p>
        <ChangeForm {...form} go="Review change" ready={Boolean(other)} change={() => ({ do: "replace", kind, name: item.name, with: other })}>
          <PickStyle text="Use instead" styles={styles} not={item} value={other} onValue={setOther} />
        </ChangeForm>
      </Dialog>
    );
  if (doing === "name")
    return (
      <Dialog key="name" title={`Add ${name} to your theme`} border="border-white/20" onClose={onClose}>
        <p id="pe-dialog-text" className="mt-2 text-white/75">
          {hasTheme() ? "Give it a name, and the places that write it out use the name instead." : NO_THEME}
        </p>
        <ChangeForm {...form} go="Review change" ready={hasTheme() && isName(newName)} change={() => ({ do: "create", kind, name: newName.trim(), value: item.value, instead: item.name })}>
          <NameField kind={kind} name={newName} onName={setNewName} />
        </ChangeForm>
      </Dialog>
    );
  return (
    <Dialog key="edit" title={`Edit ${name}`} border="border-white/20" onClose={onClose}>
      <p id="pe-dialog-text" className="mt-2 text-white/75">
        {item.count ? `${times(item.count)}; all of them change together.` : "Nothing uses it yet."}
        {item.from === "tailwind" ? " It's one of Tailwind's own, so your theme will override it." : ""}
      </p>
      <ChangeForm {...form} go="Review change" ready={Boolean(value.trim()) && value.trim() !== item.value} change={() => ({ do: "edit", kind, name: item.name, value })}>
        <ValueField kind={kind} value={value} onValue={setValue} />
      </ChangeForm>
    </Dialog>
  );
}
