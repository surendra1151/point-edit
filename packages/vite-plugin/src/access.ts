import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { ACCESS_PARAM } from "@point-edit/core";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_NAME = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;

/**
 * Who may use Dev Mode on this dev server. The endpoints read and write the
 * project's files, so by default only this computer may: the request comes
 * from a loopback address, names a local host, and wasn't forwarded by a proxy
 * or tunnel (which would make anyone look local). No setup, nothing to share.
 */
export function isLocal(req: IncomingMessage): boolean {
  const from = req.socket?.remoteAddress ?? "";
  const host = req.headers.host ?? "";
  const forwarded = req.headers["x-forwarded-for"] ?? req.headers.forwarded ?? req.headers["x-forwarded-host"];
  return LOOPBACK.has(from) && LOCAL_NAME.test(host) && !forwarded;
}

/**
 * With `network: true`, other computers get in with the dev server's access
 * token: in a cookie the unlock link sets (browsers), or as
 * `Authorization: Bearer <token>` (agents, scripts). It never goes in the page
 * or in Git. It comes from POINT_EDIT_TOKEN (e.g. in .env.local), or is made
 * once and kept in node_modules/.cache/point-edit/token, so links keep working
 * across restarts.
 */
export function accessToken(root: string, fromEnv?: string): string {
  if (fromEnv?.trim()) return fromEnv.trim();
  const file = path.join(root, "node_modules", ".cache", "point-edit", "token");
  try {
    const kept = fs.readFileSync(file, "utf8").trim();
    if (kept.length >= 20) return kept;
  } catch {
    // Not made yet.
  }
  const token = randomBytes(24).toString("base64url");
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, token, { mode: 0o600 });
  } catch {
    // No node_modules to keep it in: it lasts while the server runs.
  }
  return token;
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** One cookie per dev server: cookies ignore ports, and two servers on localhost have different tokens. */
const cookieName = (req: IncomingMessage) => `pe_access_${(req.headers.host ?? "").split(":")[1] ?? "80"}`;

function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at <= 0 || part.slice(0, at).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(at + 1).trim());
    } catch {
      return undefined; // Damaged, so it isn't the token.
    }
  }
  return undefined;
}

/** Whether the request carries the token, by header or cookie. */
export function hasAccess(req: IncomingMessage, token: string): boolean {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ") && same(auth.slice(7).trim(), token)) return true;
  const cookie = cookieOf(req, cookieName(req));
  return cookie !== undefined && same(cookie, token);
}

/**
 * Handles the unlock link, `/any/page?pointedit=<token>`: with the right token
 * it sets the cookie and sends the browser on to `?pointedit` (which opens Dev
 * Mode), so the token doesn't stay in the address bar, history or screenshots.
 * Returns false when it's not that link, or the token is wrong.
 */
export function unlockByLink(req: IncomingMessage, res: ServerResponse, token: string): boolean {
  if (req.method !== "GET" || !req.url?.includes(`${ACCESS_PARAM}=`)) return false;
  const url = new URL(req.url, "http://localhost");
  const given = url.searchParams.get(ACCESS_PARAM);
  if (!given || !same(given, token)) return false;
  url.searchParams.delete(ACCESS_PARAM);
  const rest = url.searchParams.toString();
  res.statusCode = 302;
  res.setHeader("Set-Cookie", `${cookieName(req)}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
  res.setHeader("Location", `${url.pathname}?${ACCESS_PARAM}${rest ? `&${rest}` : ""}${url.hash}`);
  res.setHeader("Cache-Control", "no-store");
  res.end();
  return true;
}
