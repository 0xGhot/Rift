"use client";
/**
 * PWA plumbing: registers the service worker, and after the user signs in on a phone,
 * offers to add RIFT to the home screen. Android/Chrome gets the native install prompt;
 * iOS (which has no prompt API) gets the Share → Add to Home Screen steps.
 */
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Share, SquarePlus, Zap, Smartphone, Maximize2 } from "lucide-react";
import { useAuth } from "./providers";
import { Sheet, Button } from "./ui";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const SEEN_KEY = "rift:install-prompt";
const REMIND_AFTER_MS = 14 * 24 * 3600 * 1000;

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isPhone = () => window.matchMedia("(pointer: coarse)").matches;

function recentlySeen() {
  try {
    const at = Number(localStorage.getItem(SEEN_KEY) || 0);
    return Date.now() - at < REMIND_AFTER_MS;
  } catch {
    return true;
  }
}
function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    /* private mode */
  }
}

export function InstallPrompt() {
  const { me } = useAuth();
  const pathname = usePathname();
  const deferred = useRef<InstallEvent | null>(null);
  const [canPrompt, setCanPrompt] = useState(false);
  const [open, setOpen] = useState<"android" | "ios" | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
    }
    const onPrompt = (e: Event) => {
      e.preventDefault(); // we show our own sheet at a better moment
      deferred.current = e as InstallEvent;
      setCanPrompt(true);
    };
    const onInstalled = () => {
      markSeen();
      setOpen(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Offer it once the user is signed in, on a phone, outside onboarding, and not more than every two weeks.
  useEffect(() => {
    if (!me || pathname.startsWith("/settings") || isStandalone() || !isPhone() || recentlySeen()) return;
    const kind = canPrompt ? "android" : isIos() ? "ios" : null;
    if (!kind) return;
    const t = setTimeout(() => setOpen(kind), 1500);
    return () => clearTimeout(t);
  }, [me, pathname, canPrompt]);

  const close = () => {
    markSeen();
    setOpen(null);
  };

  async function install() {
    const e = deferred.current;
    if (!e) return close();
    await e.prompt();
    await e.userChoice.catch(() => null);
    deferred.current = null;
    setCanPrompt(false);
    close();
  }

  return (
    <Sheet open={open !== null} onClose={close}>
      <div className="px-6 pb-6 pt-6 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" className="mx-auto size-16 rounded-2xl shadow-[0_0_40px_-8px_rgba(143,123,255,0.7)]" />
        <h2 className="mt-4 text-xl font-bold tracking-tight">Add RIFT to your home screen</h2>
        <p className="mx-auto mt-1.5 max-w-[19rem] text-[14px] text-muted">Open it like an app, one tap from your home screen.</p>

        <div className="mt-5 grid grid-cols-3 gap-2 text-[12px] text-muted">
          <Perk icon={<Maximize2 className="size-4" />} label="Full screen" />
          <Perk icon={<Zap className="size-4" />} label="Opens fast" />
          <Perk icon={<Smartphone className="size-4" />} label="Feels native" />
        </div>

        {open === "ios" ? (
          <ol className="mt-5 space-y-2.5 rounded-2xl border border-line bg-surface-2/60 p-4 text-left text-[14px]">
            <Step n={1}>
              Tap <Share className="mx-1 inline size-4 -translate-y-px text-rift" /> <b>Share</b> in your browser&apos;s toolbar
            </Step>
            <Step n={2}>
              Choose <SquarePlus className="mx-1 inline size-4 -translate-y-px text-rift" /> <b>Add to Home Screen</b>
            </Step>
            <Step n={3}>
              Tap <b>Add</b> in the top corner
            </Step>
          </ol>
        ) : null}

        <div className="mt-5 space-y-2">
          {open === "android" && (
            <Button variant="primary" size="lg" className="w-full" onClick={() => void install()}>
              Install RIFT
            </Button>
          )}
          <Button variant={open === "ios" ? "primary" : "ghost"} size={open === "ios" ? "lg" : "md"} className="w-full" onClick={close}>
            {open === "ios" ? "Got it" : "Not now"}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

function Perk({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-surface-2/60 px-2 py-3">
      <span className="text-rift">{icon}</span>
      {label}
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-rift-soft text-[12px] font-bold text-rift">{n}</span>
      <span>{children}</span>
    </li>
  );
}
