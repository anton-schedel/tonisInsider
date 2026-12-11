import type { APIRoute, AstroCookieSetOptions } from "astro";
import { forbidden, json } from "./http.ts";
import { KickbaseAuthError, KickbaseTokenError, type KbLogin } from "./kickbase.ts";
import { seal, unseal } from "./vault.ts";

/** Kickbase token. HttpOnly: page scripts can never read it. */
/**
 * Runs a read against Kickbase with the caller's session, as a route's answer: with the token from the cookie
 * (or a fresh login from the kept credentials), once more with a fresh login when Kickbase refuses the token.
 * 401 when there is no session to be had; 502 when Kickbase can't be reached (also when it refuses even a
 * fresh token: not reachable for now, not signed out).
 */
export async function withKickbase<T>(
  cookies: Parameters<typeof relogin>[0], key: string | undefined, doLogin: Parameters<typeof relogin>[2], read: (token: string) => Promise<T>,
): Promise<Response> {
  const signedOut = () => json({ error: "Nicht angemeldet." }, 401);
  try {
    let token = cookies.get(TOKEN_COOKIE)?.value ?? (await relogin(cookies, key, doLogin));
    if (!token) return signedOut();
    try {
      return json(await read(token));
    } catch (err) {
      if (!(err instanceof KickbaseAuthError)) throw err;
      token = await relogin(cookies, key, doLogin);
      if (!token) return signedOut();
      return json(await read(token));
    }
  } catch (err) {
    if (err instanceof KickbaseAuthError && !(err instanceof KickbaseTokenError)) return signedOut();
    return json({ error: "Kickbase ist gerade nicht erreichbar." }, 502);
  }
}

export const TOKEN_COOKIE = "kb";
/** Readable flag so pages can tell Kickbase is signed in. Contains no secret. */
export const LOGGED_IN_COOKIE = "kbin";
/** Readable Kickbase display name for the settings page. Contains no secret. */
export const KB_NAME_COOKIE = "kbn";
/** Stable Kickbase account id used to identify analytics in the browser. */
export const KB_USER_ID_COOKIE = "kbuid";
/** Last chosen league id. */
export const LEAGUE_COOKIE = "kbleague";
/** Encrypted Kickbase email + password (AES-GCM, key only on the Worker) for automatic re-login. */
export const CREDENTIALS_COOKIE = "kbc";
/** LigaInsider session cookies (HttpOnly). Same idea as the Kickbase token. */
export const LI_SESSION_COOKIE = "lis";
/** Encrypted LigaInsider username + password, so a dead session can be renewed. */
export const LI_CREDENTIALS_COOKIE = "lic";
/** Readable flag so the comment box knows someone is logged in. Contains no secret. */
export const LI_LOGGED_IN_COOKIE = "liin";
/** Readable display name. */
export const LI_NAME_COOKIE = "lin";

/** Browsers cap cookie lifetime at 400 days. */
const LONG = 400 * 24 * 60 * 60;

/** The subset of Astro's cookie jar we use (keeps this module testable). */
export type CookieJar = {
  get(name: string): { value: string } | undefined;
  set(name: string, value: string, options?: AstroCookieSetOptions): void;
  delete(name: string, options?: { path?: string }): void;
};

/** CSRF guard for POST endpoints: the browser must send our own origin. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}

/** Kickbase's token expiry; one day if it is missing or unparseable (never let a bad date break login). */
export function parseExpiry(tknex: string | undefined, now = Date.now()): Date {
  const d = new Date(tknex ?? "");
  return Number.isNaN(d.getTime()) ? new Date(now + 86_400_000) : d;
}

export function setSession(cookies: CookieJar, token: string, expires: Date, name = "", userId = ""): void {
  cookies.set(TOKEN_COOKIE, token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", expires });
  cookies.set(LOGGED_IN_COOKIE, "1", { httpOnly: false, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
  // Astro URL-encodes cookie values itself.
  if (name.trim()) cookies.set(KB_NAME_COOKIE, name.trim(), { httpOnly: false, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
  if (userId.trim()) cookies.set(KB_USER_ID_COOKIE, userId.trim(), { httpOnly: false, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
  else cookies.delete(KB_USER_ID_COOKIE, { path: "/" });
}

/** Stores the credentials encrypted in the user's own browser — only if the Worker has a key. */
export async function rememberCredentials(cookies: CookieJar, key: string | undefined, email: string, password: string): Promise<void> {
  if (!key) return;
  const sealed = await seal(JSON.stringify({ e: email, p: password }), key);
  cookies.set(CREDENTIALS_COOKIE, sealed, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
}

/**
 * Logs in again with the stored credentials. Returns the new token, or undefined if that is not possible
 * (no cookie, no key, undecryptable, or Kickbase rejects them — then the whole session is cleared).
 * KickbaseUnavailableError is rethrown so the page can say "Kickbase nicht erreichbar".
 */
export async function relogin(
  cookies: CookieJar,
  key: string | undefined,
  login: (email: string, password: string) => Promise<KbLogin>,
): Promise<string | undefined> {
  const sealed = cookies.get(CREDENTIALS_COOKIE)?.value;
  if (!sealed || !key) return undefined;
  const plain = await unseal(sealed, key);
  let creds: { e?: string; p?: string } | undefined;
  try { creds = plain ? JSON.parse(plain) : undefined; } catch { creds = undefined; }
  if (!creds?.e || !creds.p) {
    clearSession(cookies);
    return undefined;
  }
  try {
    const session = await login(creds.e, creds.p);
    setSession(cookies, session.token, parseExpiry(session.expires), session.name, session.userId);
    return session.token;
  } catch (err) {
    if (err instanceof KickbaseAuthError) {
      clearSession(cookies);
      return undefined;
    }
    throw err;
  }
}

export function clearSession(cookies: CookieJar): void {
  for (const name of [TOKEN_COOKIE, LOGGED_IN_COOKIE, KB_NAME_COOKIE, KB_USER_ID_COOKIE, LEAGUE_COOKIE, CREDENTIALS_COOKIE]) cookies.delete(name, { path: "/" });
}

const liCookies = [LI_SESSION_COOKIE, LI_CREDENTIALS_COOKIE, LI_LOGGED_IN_COOKIE, LI_NAME_COOKIE];

/** Only a same-site path. Anything else goes to the front page (no open redirect). */
export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) return "/";
  return value;
}

export function setLigaSession(cookies: CookieJar, cookieHeader: string, username: string): void {
  cookies.set(LI_SESSION_COOKIE, cookieHeader, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
  cookies.set(LI_LOGGED_IN_COOKIE, "1", { httpOnly: false, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
  cookies.set(LI_NAME_COOKIE, username.trim(), { httpOnly: false, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
}

export async function rememberLiga(cookies: CookieJar, key: string | undefined, username: string, password: string): Promise<void> {
  if (!key) return;
  const sealed = await seal(JSON.stringify({ u: username, p: password }), key);
  cookies.set(LI_CREDENTIALS_COOKIE, sealed, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: LONG });
}

export type LigaCreds = { u: string; p: string };

/** Stored LigaInsider username and password, or undefined when there is nothing usable. */
export async function ligaCredentials(cookies: CookieJar, key: string | undefined): Promise<LigaCreds | undefined> {
  const sealed = cookies.get(LI_CREDENTIALS_COOKIE)?.value;
  if (!sealed || !key) return undefined;
  const plain = await unseal(sealed, key);
  let creds: LigaCreds | undefined;
  try { creds = plain ? JSON.parse(plain) : undefined; } catch { creds = undefined; }
  return creds?.u && creds.p ? creds : undefined;
}

export function clearLigaSession(cookies: CookieJar): void {
  for (const name of liCookies) cookies.delete(name, { path: "/" });
}

/** POST /api/logout/ and /api/li-logout/: sign out with `clear`, then back to the form's "next" page. */
export const logoutRoute = (clear: (cookies: CookieJar) => void): APIRoute => async ({ request, cookies, redirect }) => {
  if (!isSameOrigin(request)) return forbidden();
  clear(cookies);
  const next = safeNext(String((await request.formData().catch(() => new FormData())).get("next") ?? ""));
  const res = redirect(next, 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
};
