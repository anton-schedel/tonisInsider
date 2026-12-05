import { fromB64url } from "./webPush.ts";

// The notifications' three switches on the Einstellungen page (the website's side of webPush.ts). What the reader
// chose is kept in this browser (localStorage) next to the browser's own subscription; the site is told both.

export type Kinds = { news: boolean; lineups: boolean; results: boolean };
const NONE: Kinds = { news: false, lineups: false, results: false };
const any = (k: Kinds) => k.news || k.lineups || k.results;
const STORE = "push";

export function readKinds(raw: string | null): Kinds {
  try {
    const k = JSON.parse(raw ?? "{}") as Partial<Kinds>;
    return { news: k.news === true, lineups: k.lineups === true, results: k.results === true };
  } catch {
    return { ...NONE };
  }
}

/** Why the switches can't be used here, in words for the reader; undefined when they can. */
export function blocked(env: { supported: boolean; iosTab: boolean; signedIn: boolean; permission: string }): string | undefined {
  if (env.iosTab) return "Auf dem iPhone gibt es Mitteilungen, wenn du TonInsider zum Home-Bildschirm hinzufügst (Teilen → Zum Home-Bildschirm) und von dort öffnest.";
  if (!env.supported) return undefined;
  if (!env.signedIn) return "Melde dich unten mit Kickbase oder LigaInsider an: Die Mitteilungen richten sich nach deinem Team und deiner Scoutingliste.";
  if (env.permission === "denied") return "Mitteilungen von TonInsider sind in diesem Browser blockiert. Erlaube sie in den Einstellungen des Browsers für diese Seite.";
  return undefined;
}

const signedIn = () => /(?:^|; )(?:kbin|liin)=1/.test(document.cookie);

async function tell(subscription: PushSubscription, kinds: Kinds): Promise<boolean> {
  const json = subscription.toJSON();
  const res = await fetch("/api/push-web/", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth, ...kinds }),
  }).catch(() => undefined);
  return !!res?.ok;
}

/** This browser's subscription; with `create`, asked for (the browser asks the reader on the first time). */
async function subscription(create: boolean): Promise<PushSubscription | undefined> {
  const registration = create ? await navigator.serviceWorker.register("/sw.js") : await navigator.serviceWorker.getRegistration("/");
  if (!registration) return undefined;
  const have = await registration.pushManager.getSubscription();
  if (have || !create) return have ?? undefined;
  const res = await fetch("/api/push-web/");
  if (!res.ok) return undefined;
  const { key } = (await res.json()) as { key: string };
  await navigator.serviceWorker.ready;
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) });
}

/** Sets the section up: shown where the browser can, the switches as last chosen, each change told to the site. */
export async function pushSettings(doc: Document): Promise<void> {
  const section = doc.querySelector<HTMLElement>("[data-push]");
  if (!section) return;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  // An iPhone or iPad in a browser tab: push only exists for the site on the home screen.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const iosTab = ios && !supported;
  if (!supported && !iosTab) return;
  // A site without its push key can't send any: the section stays away.
  if (!(await fetch("/api/push-web/").then((r) => r.ok).catch(() => false))) return;
  section.hidden = false;
  const note = section.querySelector<HTMLElement>("[data-push-note]")!;
  const boxes = [...section.querySelectorAll<HTMLInputElement>("[data-push-kind]")];
  const say = (text: string | undefined) => { note.textContent = text ?? ""; note.hidden = !text; };

  const draw = async () => {
    const why = blocked({ supported, iosTab, signedIn: signedIn(), permission: supported ? Notification.permission : "default" });
    // Only what the browser really is subscribed to counts as on.
    const have = supported && !why ? await subscription(false).catch(() => undefined) : undefined;
    const kinds = have ? readKinds(localStorage.getItem(STORE)) : { ...NONE };
    for (const box of boxes) {
      box.checked = kinds[box.dataset.pushKind as keyof Kinds];
      box.disabled = !!why;
    }
    say(why);
  };

  for (const box of boxes) {
    box.addEventListener("change", async () => {
      const kinds = Object.fromEntries(boxes.map((b) => [b.dataset.pushKind, b.checked])) as Kinds;
      for (const b of boxes) b.disabled = true;
      try {
        if (any(kinds)) {
          const sub = await subscription(true);
          if (!sub || !(await tell(sub, kinds))) throw new Error("not kept");
        } else {
          const sub = await subscription(false);
          if (sub) { await tell(sub, kinds); await sub.unsubscribe(); }
        }
        localStorage.setItem(STORE, JSON.stringify(kinds));
        await draw();
        // Mein Team keeps the squad for the notifications when it loads: once now, so they start without opening it.
        if (any(kinds) && /(?:^|; )kbin=1/.test(document.cookie)) void fetch("/mein-team/").catch(() => {});
      } catch {
        await draw();
        if (!note.textContent) say("Das hat gerade nicht geklappt. Versuch es gleich nochmal.");
      }
    });
  }
  await draw();
}
