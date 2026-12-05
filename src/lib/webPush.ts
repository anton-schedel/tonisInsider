// Web Push for the website (desktop browsers, and the site on an iPhone's home screen): the browser's own push
// service delivers a notification our service worker shows (public/sw.js). Two standards in a few lines each:
// VAPID (RFC 8292) says who sends, and the message is encrypted for that one browser (RFC 8291, aes128gcm).

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** Bytes in memory of their own (what WebCrypto takes). */
type Bytes = Uint8Array<ArrayBuffer>;

/** The site's key pair as a JWK (Worker secret VAPID_KEY): d is private, x and y are the public key. */
export type VapidKey = { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };

/** A browser's subscription: where its push service takes messages, and the keys to encrypt them for it. */
export type WebSubscription = { endpoint: string; p256dh: string; auth: string };

export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (text: string): Bytes => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const utf8 = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text));
const join = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

export function parseVapidKey(secret: string | undefined): VapidKey | undefined {
  try {
    const key = JSON.parse(secret ?? "") as Partial<VapidKey>;
    return key.kty === "EC" && key.crv === "P-256" && key.x && key.y && key.d ? (key as VapidKey) : undefined;
  } catch {
    return undefined;
  }
}

/** The public key as browsers want it for subscribing (65 bytes: 4, x, y). */
export function vapidPublicKey(key: Pick<VapidKey, "x" | "y">): string {
  return b64url(join(Uint8Array.of(4), fromB64url(key.x), fromB64url(key.y)));
}

/** The header that says who sends: a token for that push service, signed with our key, good for 12 hours. */
export async function vapidHeader(key: VapidKey, endpoint: string, subject: string, now: number): Promise<string> {
  const signing = await crypto.subtle.importKey("jwk", { ...key, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signing, utf8(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64url(new Uint8Array(signature))}, k=${vapidPublicKey(key)}`;
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** The message as only that browser can read it (one record: salt, record size, our one-time public key, ciphertext). */
export async function encrypt(text: string, subscription: Pick<WebSubscription, "p256dh" | "auth">): Promise<Bytes> {
  const theirs = fromB64url(subscription.p256dh);
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const ours = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const their = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: their }, pair.privateKey, 256));
  const secret = await hkdf(fromB64url(subscription.auth), shared, join(utf8("WebPush: info\0"), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12);
  // 2 after the text: the last (and only) record.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(utf8(text), Uint8Array.of(2))));
  return join(salt, Uint8Array.of(0, 0, 16, 0), Uint8Array.of(ours.length), ours, sealed);
}

/** The push services we send to: a subscription from anywhere else isn't a browser's. */
const SERVICES = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

export function isSubscription(value: { endpoint?: unknown; p256dh?: unknown; auth?: unknown }): value is WebSubscription {
  if (typeof value.endpoint !== "string" || value.endpoint.length > 1000 || typeof value.p256dh !== "string" || typeof value.auth !== "string") return false;
  if (!/^[\w-]{80,100}$/.test(value.p256dh) || !/^[\w-]{16,40}$/.test(value.auth)) return false;
  try {
    const url = new URL(value.endpoint);
    return url.protocol === "https:" && SERVICES.some((s) => s.test(url.hostname));
  } catch {
    return false;
  }
}

/** sent: the push service took it. gone: the browser unsubscribed (or the subscription was never good). */
export type WebSent = { result: "sent" | "gone" | "failed"; /** The push service's answer, or why there was none. */ detail: string };

/** `article` missing (a result without its match report yet): the notice opens the site itself. */
export async function sendWeb(
  fetchFn: Fetch, key: VapidKey, subject: string, subscription: WebSubscription,
  notice: { title: string; body: string; article?: number; key?: string }, now: number,
): Promise<WebSent> {
  try {
    const res = await fetchFn(subscription.endpoint, {
      method: "POST",
      headers: {
        authorization: await vapidHeader(key, subscription.endpoint, subject, now),
        "content-encoding": "aes128gcm", "content-type": "application/octet-stream",
        // News an hour old is no news; and a corrected post replaces its notification while it waits.
        ttl: "3600", urgency: "high", topic: notice.key ?? `article-${notice.article}`,
      },
      body: await encrypt(JSON.stringify({ title: notice.title, body: notice.body, ...(notice.article ? { article: notice.article } : {}) }), subscription),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { result: "sent", detail: String(res.status) };
    const text = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
    return { result: res.status === 404 || res.status === 410 ? "gone" : "failed", detail: `${res.status} ${text}`.trim() };
  } catch (e) {
    return { result: "failed", detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}
