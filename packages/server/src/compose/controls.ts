// Standalone, unstyled JSX examples. Generated apps don't need a runtime dependency on the editor.
export const controlPatterns = {
  select: '<label>Role<select value={role} onChange={handleRole}>...</select></label>',
  button: '<button type="button" onClick={act}>Choose</button>',
  field: '<label>Search<input type="search" value={query} onChange={handleSearch} /></label>',
  checkbox: '<label><input type="checkbox" checked={active} onChange={toggle} />Active</label>',
  disclosure: '<button type="button" aria-expanded={open} aria-controls={panelId} onClick={toggle}>Details</button>',
  icon: '<button type="button" aria-label="Close" onClick={close}>{icon}</button>',
};

export function controlHint(source: string) {
  if (source.includes('type="checkbox"')) return controlPatterns.checkbox;
  if (source.includes("<select")) return controlPatterns.select;
  if (source.includes("<input")) return controlPatterns.field;
  if (source.includes("aria-expanded")) return controlPatterns.disclosure;
  if (source.includes("<button")) return controlPatterns.icon;
  return controlPatterns.button;
}
