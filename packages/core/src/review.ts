/** Dev only: Send for review, which puts what Point-and-Edit changed on a branch and opens a pull request. */
export const DEV_REVIEW_ENDPOINT = "/__point-edit/review";

/** A file Point-and-Edit changed, against the last commit. */
export type ReviewFile = { file: string; status: "added" | "modified" | "deleted"; diff: string };

/** A kept change nobody wrote to the code yet: it goes in the pull request for a developer to make. */
export type ReviewNote = { summary: string; target: string; file?: string; line?: number; details?: string };

export type ReviewRequest =
  | { action: "look" }
  | { action: "send"; title: string; note?: string; files: string[]; requests?: ReviewNote[] };

export type ReviewResponse =
  | { ok: true; action: "look"; team: string; base: string; files: ReviewFile[] }
  | {
      ok: true;
      action: "send";
      /** "pr": a pull request with the files; "issue": only requests, so a GitHub issue. */
      kind: "pr" | "issue";
      branch?: string;
      /** The pull request or issue, or the page that opens one when `gh` couldn't. */
      url?: string;
      opened: boolean;
    }
  | { ok: false; error: string };
