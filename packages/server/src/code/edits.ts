/**
 * Targeted edits: the AI names exact snippets of the file and their
 * replacements, instead of retyping the whole file. Everything outside the
 * snippets stays byte-for-byte as it was, so a code change can't quietly
 * damage unrelated code.
 */

export type SearchReplace = { search: string; replace: string };

export const MAX_EDITS = 12;

export function applyEdits(before: string, edits: unknown): { ok: true; code: string } | { ok: false; error: string } {
  if (!Array.isArray(edits) || edits.length === 0) return { ok: false, error: 'No "edits" were given.' };
  if (edits.length > MAX_EDITS) return { ok: false, error: `Too many edits (${edits.length}); at most ${MAX_EDITS}.` };
  let code = before;
  for (const [i, raw] of edits.entries()) {
    const edit = raw as Partial<SearchReplace>;
    if (typeof edit?.search !== "string" || typeof edit.replace !== "string") {
      return { ok: false, error: `Edit ${i + 1} needs "search" and "replace" strings.` };
    }
    if (!edit.search.trim()) return { ok: false, error: `Edit ${i + 1} has an empty "search".` };
    const at = code.indexOf(edit.search);
    if (at === -1) {
      return {
        ok: false,
        error: `Edit ${i + 1}: its "search" text is not in the file. Copy it exactly from the file, including indentation.`,
      };
    }
    if (code.indexOf(edit.search, at + 1) !== -1) {
      return { ok: false, error: `Edit ${i + 1}: its "search" text appears more than once. Include more surrounding lines.` };
    }
    code = code.slice(0, at) + edit.replace + code.slice(at + edit.search.length);
  }
  return { ok: true, code };
}
