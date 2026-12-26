import type { AgentTask } from "@point-edit/core";

/** "ProjectCard (2 of 6)" from the target when it names the component, else "Hero (Get started)". */
function elementName(task: AgentTask): string {
  const component = task.component ?? "?";
  if (!task.target || task.target === component) return component;
  return task.target.startsWith(component) ? task.target : `${component} (${task.target})`;
}

export function describeTask(task: AgentTask, snippet?: string): string {
  const where = task.file ? `${task.file}:${task.line}${task.column ? `:${task.column}` : ""}` : "unknown file";
  const lines = [
    `## ${task.id}: ${task.summary}`,
    `Status: ${task.status}`,
    `Element: <${task.tag ?? "?"}> in ${elementName(task)}, at ${where}`,
    `User's request: "${task.request}"`,
  ];
  if (task.ops.length) {
    lines.push(
      `Exact change (previewed and kept by the user): ${task.ops
        .map((op) =>
          op.op === "addClass"
            ? `add classes ${op.classes.join(" ")}`
            : op.op === "removeClass"
              ? `remove classes ${op.classes.join(" ")}`
              : op.op === "setStyle"
                ? `set ${op.property}: ${op.value}`
                : `set text to "${op.text}"`,
        )
        .join("; ")}`,
    );
  }
  lines.push(
    task.instances > 1
      ? task.scope === "instance"
        ? `Scope: only this instance (${task.instanceIndex + 1} of ${task.instances}); the other instances must not change.`
        : `Scope: all ${task.instances} instances (edit the component).`
      : "Scope: this element.",
  );
  if (task.scope === "instance" && task.instances > 1 && task.usedIn) {
    lines.push(`This instance is rendered by ${task.usedIn.component} (${task.usedIn.file}, around line ${task.usedIn.line}); make the instance-only change there.`);
  }
  if (task.reason) lines.push(`Why Point-and-Edit didn't write it itself: ${task.reason}`);
  if (task.note) lines.push(`Note: ${task.note}`);
  if (task.element) {
    lines.push(`Element now: classes "${task.element.classes.join(" ")}"${task.element.text ? `, text "${task.element.text}"` : ""}`);
    if (task.element.chain.length) lines.push(`Component chain: ${task.element.chain.join(" > ")}`);
  }
  if (task.agentSummary) lines.push(`Your last update: ${task.agentSummary}`);
  if (task.check && !task.check.ok) {
    lines.push(`Last page check: still missing ${task.check.missing.join(", ") || "nothing"}${task.check.extra.length ? `; changed where it shouldn't: ${task.check.extra.join(", ")}` : ""}`);
  }
  if (snippet) lines.push("", "Source around the element:", "```", snippet, "```");
  return lines.join("\n");
}
