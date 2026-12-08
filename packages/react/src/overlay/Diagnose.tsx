import { AlertTriangle, CheckCircle2, Info, OctagonAlert, Sparkles, Wand2 } from "lucide-react";
import { CHECKS, type Diagnosis, type Finding, type Fix, type Severity } from "../inspect/diagnose";

type Props = {
  diagnosis: Diagnosis;
  onSelect: (el: Element) => void;
  onHover: (el: Element | null) => void;
  onFix: (fix: Fix) => void;
  /** An AI request or preview is already running. */
  busy: boolean;
};

const SEVERITY: Record<Severity, { icon: typeof Info; className: string; label: string }> = {
  problem: { icon: OctagonAlert, className: "text-red-300", label: "Problem" },
  warning: { icon: AlertTriangle, className: "text-amber-300", label: "Warning" },
  info: { icon: Info, className: "text-sky-300", label: "Note" },
};

/** Renders `code` spans written with backticks in finding text. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith("`") && part.endsWith("`") ? (
          <code key={i} className="rounded bg-white/10 px-1 font-mono text-[10.5px] text-white/85">
            {part.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function FindingItem({ finding, onSelect, onHover, onFix, busy }: { finding: Finding } & Omit<Props, "diagnosis">) {
  const { icon: Icon, className, label } = SEVERITY[finding.severity];
  return (
    <li className="border-t border-white/10 px-4 py-3 first:border-t-0">
      <p className="flex items-start gap-2 text-xs font-semibold text-white/90">
        <Icon size={14} className={`mt-px shrink-0 ${className}`} aria-label={label} />
        <span>{finding.title}</span>
      </p>
      <p className="mt-1 pl-[22px] text-[11px] leading-relaxed text-white/60">
        <Rich text={finding.detail} />
      </p>
      {finding.classes && finding.classes.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1 pl-[22px]">
          {finding.classes.map((c) => (
            <code key={c} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
              {c}
            </code>
          ))}
        </div>
      )}
      {(finding.related || finding.fix) && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[22px]">
          {finding.fix && (
            <button
              type="button"
              disabled={busy}
              onClick={() => finding.fix && onFix(finding.fix)}
              className="inline-flex items-center gap-1 rounded bg-amber-400 px-2 py-0.5 text-[11px] font-semibold text-black hover:bg-amber-300 disabled:opacity-40"
            >
              {finding.fix.kind === "ai" ? <Sparkles size={12} /> : <Wand2 size={12} />}
              {finding.fix.label}
            </button>
          )}
          {finding.related && (
            <button
              type="button"
              onClick={() => finding.related && onSelect(finding.related.el)}
              onMouseEnter={() => finding.related && onHover(finding.related.el)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => finding.related && onHover(finding.related.el)}
              onBlur={() => onHover(null)}
              title={finding.related.label}
              className="max-w-full truncate rounded border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10"
            >
              Select {finding.related.label.split(" · ")[0]}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** The Diagnose tab: what the CSS Detective found, with one-click fixes previewed like AI changes. */
export default function Diagnose({ diagnosis, ...actions }: Props) {
  const { findings, ran } = diagnosis;
  const failing = new Set(findings.map((f) => f.check));
  const passed = CHECKS.filter((c) => ran.includes(c.id) && !failing.has(c.id));

  return (
    <div>
      {findings.length === 0 ? (
        <p className="flex items-center gap-2 px-4 py-4 text-xs text-white/75">
          <CheckCircle2 size={15} className="text-emerald-300" /> Nothing looks wrong with this element.
        </p>
      ) : (
        <ul aria-label="Findings">
          {findings.map((f, i) => (
            <FindingItem key={`${f.check}-${i}`} finding={f} {...actions} />
          ))}
        </ul>
      )}
      {passed.length > 0 && (
        <div className="border-t border-white/10 px-4 py-3">
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300/80">Passed</h3>
          <ul className="space-y-0.5 text-[11px] text-white/50">
            {passed.map((c) => (
              <li key={c.id} className="flex items-center gap-1.5">
                <CheckCircle2 size={11} className="text-emerald-400/70" /> {c.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="border-t border-white/10 px-4 py-2 text-[10px] text-white/35">
        Fixes open as a preview first: keep, compare or discard them like AI changes.
      </p>
    </div>
  );
}
