import { PAGE_CODE_KEY } from "@point-edit/core";
import { pageWindow } from "./page";

/** A request as sent, with which version of each file it names the page shows: the dev server turns it away when the file is newer. */
export function asSent(request: object): string {
  const body = JSON.stringify(request);
  const shown = (pageWindow() as unknown as Record<string, Record<string, string> | undefined>)[PAGE_CODE_KEY] ?? {};
  const versions = Object.fromEntries(Object.entries(shown).filter(([file]) => body.includes(JSON.stringify(file))));
  return JSON.stringify({ ...request, versions });
}
