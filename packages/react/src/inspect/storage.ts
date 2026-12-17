/** The overlay's saved choices. Browsers can block storage (even reading it throws); a choice then lasts until a reload. */
export function readSaved(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked or full.
  }
}
