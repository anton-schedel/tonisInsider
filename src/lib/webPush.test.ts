import { describe, expect, it } from "vitest";
import { blocked, readKinds } from "./pushClient.ts";
import { b64url, encrypt, fromB64url, isSubscription, parseVapidKey, sendWeb, vapidHeader, vapidPublicKey, type VapidKey } from "./webPush.ts";

async function vapidKey(): Promise<VapidKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y!, d: jwk.d! };
}

/** A browser's side: its key pair and secret, and reading a message as RFC 8291 says. */
async function browser() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const publicKey = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt: Uint8Array<ArrayBuffer>, secret: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) => {
    const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
  };
  const text = (s: string) => new Uint8Array(new TextEncoder().encode(s));
  const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));
  return {
    subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: b64url(publicKey), auth: b64url(auth) },
    async read(body: Uint8Array): Promise<string> {
      const salt = body.slice(0, 16), idLength = body[20], sender = body.slice(21, 21 + idLength), sealed = body.slice(21 + idLength);
      expect([...body.slice(16, 20)]).toEqual([0, 0, 16, 0]);
      const their = await crypto.subtle.importKey("raw", sender, { name: "ECDH", namedCurve: "P-256" }, false, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: their }, pair.privateKey, 256));
      const secret = await hkdf(auth, shared, join(text("WebPush: info\0"), publicKey, sender), 32);
      const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, text("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(salt, secret, text("Content-Encoding: nonce\0"), 12) }, key, sealed));
      expect(plain.at(-1)).toBe(2);
      return new TextDecoder().decode(plain.slice(0, -1));
    },
  };
}

describe("the site's key", () => {
  it("is read from the secret, and its public half is what browsers subscribe with", async () => {
    const key = await vapidKey();
    expect(parseVapidKey(JSON.stringify(key))).toEqual(key);
    expect(parseVapidKey(undefined)).toBeUndefined();
    expect(parseVapidKey("{}")).toBeUndefined();
    expect(parseVapidKey("nope")).toBeUndefined();
    const raw = fromB64url(vapidPublicKey(key));
    expect(raw).toHaveLength(65);
    expect(raw[0]).toBe(4);
  });

  it("signs who sends, for the push service the message goes to", async () => {
    const key = await vapidKey();
    const header = await vapidHeader(key, "https://fcm.googleapis.com/fcm/send/abc", "https://example.org", 1_800_000_000_000);
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(vapidPublicKey(key));
    const [head, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_800_000_000 + 12 * 3600, sub: "https://example.org" });
    const publicKey = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, Buffer.from(signature, "base64url"), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
  });
});

describe("a message", () => {
  it("can be read by the browser it is for, and by no other", async () => {
    const mine = await browser(), other = await browser();
    const body = await encrypt('{"title":"Michael Olise","body":"Olise fehlt im Training – Rückkehr offen","article":500}', mine.subscription);
    expect(JSON.parse(await mine.read(body))).toEqual({ title: "Michael Olise", body: "Olise fehlt im Training – Rückkehr offen", article: 500 });
    await expect(other.read(body)).rejects.toThrow();
  });

  it("goes to the browser's push service, encrypted and signed", async () => {
    const key = await vapidKey(), mine = await browser();
    const calls: { url: string; init: RequestInit }[] = [];
    const answer = (status: number) => async (url: string, init?: RequestInit) => { calls.push({ url, init: init! }); return new Response(null, { status }); };
    const notice = { title: "Michael Olise", body: "Olise fehlt im Training", article: 500 };
    expect(await sendWeb(answer(201), key, "https://example.org", mine.subscription, notice, Date.now())).toEqual({ result: "sent", detail: "201" });
    expect(calls[0].url).toBe(mine.subscription.endpoint);
    expect(calls[0].init.headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "3600", topic: "article-500" });
    expect((calls[0].init.headers as Record<string, string>).authorization).toMatch(/^vapid t=.+, k=.+$/);
    expect(JSON.parse(await mine.read(calls[0].init.body as Uint8Array))).toEqual(notice);
    expect(await sendWeb(answer(410), key, "https://example.org", mine.subscription, notice, Date.now())).toMatchObject({ result: "gone" });
    expect(await sendWeb(answer(404), key, "https://example.org", mine.subscription, notice, Date.now())).toMatchObject({ result: "gone" });
    expect(await sendWeb(answer(429), key, "https://example.org", mine.subscription, notice, Date.now())).toEqual({ result: "failed", detail: "429" });
    expect(await sendWeb(async () => { throw new Error("offline"); }, key, "https://example.org", mine.subscription, notice, Date.now())).toEqual({ result: "failed", detail: "Error: offline" });
  });
});

describe("a subscription", () => {
  it("is only taken from a browser's push service", async () => {
    const { subscription } = await browser();
    expect(isSubscription(subscription)).toBe(true);
    expect(isSubscription({ ...subscription, endpoint: "https://web.push.apple.com/abc" })).toBe(true);
    expect(isSubscription({ ...subscription, endpoint: "https://updates.push.services.mozilla.com/wpush/v2/abc" })).toBe(true);
    expect(isSubscription({ ...subscription, endpoint: "https://example.org/hook" })).toBe(false);
    expect(isSubscription({ ...subscription, endpoint: "http://fcm.googleapis.com/fcm/send/abc" })).toBe(false);
    expect(isSubscription({ ...subscription, endpoint: "https://fcm.googleapis.com.example.org/x" })).toBe(false);
    expect(isSubscription({ ...subscription, p256dh: "short" })).toBe(false);
    expect(isSubscription({ ...subscription, auth: 5 })).toBe(false);
    expect(isSubscription({})).toBe(false);
  });
});

describe("the switches on the settings page", () => {
  it("read what was chosen", () => {
    expect(readKinds('{"news":true,"lineups":false}')).toEqual({ news: true, lineups: false, results: false });
    expect(readKinds('{"results":true}')).toEqual({ news: false, lineups: false, results: true });
    expect(readKinds(null)).toEqual({ news: false, lineups: false, results: false });
    expect(readKinds("nope")).toEqual({ news: false, lineups: false, results: false });
  });

  it("say why they can't be used", () => {
    const ok = { supported: true, iosTab: false, signedIn: true, permission: "default" };
    expect(blocked(ok)).toBeUndefined();
    expect(blocked({ ...ok, signedIn: false })).toContain("Melde dich");
    expect(blocked({ ...ok, permission: "denied" })).toContain("blockiert");
    expect(blocked({ ...ok, supported: false, iosTab: true })).toContain("Home-Bildschirm");
  });
});
