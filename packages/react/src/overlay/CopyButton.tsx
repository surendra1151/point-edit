import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";

/** Copies text. Pages opened over plain http from another computer have no clipboard API, so there it copies a selection. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement("textarea");
    const focused = document.activeElement as HTMLElement | null;
    box.value = text;
    box.style.cssText = "position:fixed;top:0;opacity:0";
    document.body.append(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    focused?.focus({ preventScroll: true });
    return ok;
  }
}

/** An icon that copies, then shows whether it worked. */
export default function CopyButton({
  text,
  label,
  size = 12,
  className = "shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white",
}: {
  text: () => string;
  label: string;
  size?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const now = copied === null ? label : copied ? "Copied" : "Couldn't copy";
  return (
    <button type="button" aria-label={now} title={now} onClick={() => void copyText(text()).then(setCopied)} className={className}>
      {copied === null ? <Copy size={size} /> : copied ? <Check size={size} className="text-emerald-300" /> : <X size={size} className="text-red-300" />}
    </button>
  );
}
