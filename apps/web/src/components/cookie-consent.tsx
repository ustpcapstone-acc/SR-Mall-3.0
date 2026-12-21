"use client";

/**
 * Cookie consent (EU ePrivacy / GDPR). Nothing optional loads before a choice;
 * rejecting is one click, like accepting; the choice can be changed at any
 * time from "Cookie settings" in the footer. The list of what each choice
 * covers is in lib/legal.ts and on /cookies.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { COOKIE_CONSENT_VERSION } from "@/lib/legal";

const COOKIE = "srmall_consent";
const MAX_AGE = 60 * 60 * 24 * 182; // 6 months
const EVENT = "srmall-consent";
const OPEN_EVENT = "srmall-consent-open";

export type Consent = { v: number; thirdParty: boolean; at: string };

function read(): Consent | null {
  if (typeof document === "undefined") return null;
  const raw = document.cookie.split("; ").find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  try {
    const c = JSON.parse(decodeURIComponent(raw.slice(COOKIE.length + 1))) as Consent;
    return c.v === COOKIE_CONSENT_VERSION ? c : null;
  } catch {
    return null;
  }
}

let cached: { raw: string; value: Consent | null } | null = null;
function snapshot(): Consent | null {
  const raw = typeof document === "undefined" ? "" : document.cookie;
  if (!cached || cached.raw !== raw) cached = { raw, value: read() };
  return cached.value;
}

export function saveConsent(thirdParty: boolean) {
  const value: Consent = { v: COOKIE_CONSENT_VERSION, thirdParty, at: new Date().toISOString() };
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** The visitor's choice; null until they made one (and on the server). */
export function useConsent(): Consent | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/** Opens the settings dialog (footer link, Cookie Policy page). */
export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const btn = "inline-flex h-10 cursor-pointer items-center justify-center rounded-xl px-4 text-sm font-semibold transition-colors";
const primary = `${btn} bg-primary text-white hover:bg-primary-hover`;
// Reject looks the same as Accept, so neither is pushed.
const equal = primary;
const quiet = `${btn} border border-kumo-line bg-kumo-base text-kumo-default hover:bg-kumo-recessed`;

export function CookieConsent() {
  const consent = useConsent();
  const [mounted, setMounted] = useState(false);
  const [settings, setSettings] = useState(false);
  const [thirdParty, setThirdParty] = useState(false);

  useEffect(() => {
    // The banner depends on a cookie, so it appears after the page loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
    const open = () => {
      setThirdParty(read()?.thirdParty ?? false);
      setSettings(true);
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);

  useEffect(() => {
    if (!settings) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSettings(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settings]);

  if (!mounted) return null;

  const choose = (allow: boolean) => {
    saveConsent(allow);
    setSettings(false);
  };

  return (
    <>
      {!consent && !settings && (
        <section
          role="region"
          aria-label="Cookie choice"
          className="fixed inset-x-3 bottom-3 z-[2000] mx-auto max-w-3xl rounded-2xl border border-kumo-line bg-kumo-base p-4 text-kumo-default shadow-2xl sm:p-5"
        >
          <h2 className="text-base font-semibold">Cookies on SR Mall</h2>
          <p className="mt-1 text-sm leading-relaxed text-kumo-subtle">
            We use cookies that the site needs to work, such as keeping you signed in. With your OK we also load Google Maps and TikTok
            videos, which set their own cookies. We use no analytics or ad cookies. You can change this any time under Cookie settings.{" "}
            <Link href="/cookies" className="font-medium text-kumo-link underline">
              Cookie Policy
            </Link>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={equal} onClick={() => choose(false)}>
              Reject non-essential
            </button>
            <button type="button" className={primary} onClick={() => choose(true)}>
              Accept all
            </button>
            <button
              type="button"
              className={quiet}
              onClick={() => {
                setThirdParty(false);
                setSettings(true);
              }}
            >
              Settings
            </button>
          </div>
        </section>
      )}

      {settings && (
        <div className="fixed inset-0 z-[2001] flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => setSettings(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cookie-settings-title"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-kumo-base p-5 text-kumo-default shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="cookie-settings-title" className="text-lg font-semibold">
              Cookie settings
            </h2>
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-kumo-line p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">Strictly necessary</p>
                  <span className="text-sm text-kumo-subtle">Always on</span>
                </div>
                <p className="mt-1 text-sm text-kumo-subtle">
                  Signing in, remembering this choice, your theme and favourites. Sign-in forms also use Google reCAPTCHA to stop bots.
                </p>
              </div>
              <label className="block cursor-pointer rounded-xl border border-kumo-line p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">Third-party content</span>
                  <input
                    type="checkbox"
                    className="size-5 cursor-pointer accent-[var(--color-primary)]"
                    checked={thirdParty}
                    onChange={(e) => setThirdParty(e.target.checked)}
                  />
                </div>
                <span className="mt-1 block text-sm text-kumo-subtle">
                  The Google map on the About page and TikTok videos on the home page. Google and TikTok set their own cookies and may use
                  them for their purposes.
                </span>
              </label>
              <p className="text-sm text-kumo-subtle">
                Turning this off stops Google Maps and TikTok videos loading from now on. Cookies they already set can be deleted in your browser settings. Details
                are in the{" "}
                <Link href="/cookies" className="font-medium text-kumo-link underline" onClick={() => setSettings(false)}>
                  Cookie Policy
                </Link>
                .
              </p>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" className={quiet} onClick={() => choose(false)}>
                Reject non-essential
              </button>
              <button type="button" className={quiet} onClick={() => choose(true)}>
                Accept all
              </button>
              <button type="button" className={primary} onClick={() => choose(thirdParty)}>
                Save my choice
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** A Google Maps embed that loads only with consent to third-party content. */
export function ConsentedMapEmbed({ src, title = "Map to SR Mall", className }: { src: string; title?: string; className?: string }) {
  const consent = useConsent();
  if (consent?.thirdParty) {
    return (
      <iframe
        title={title}
        src={src}
        className={className}
        style={{ border: 0 }}
        allowFullScreen
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
      />
    );
  }
  return (
    <div className={`${className ?? ""} flex flex-col items-center justify-center gap-3 bg-kumo-recessed p-6 text-center`}>
      <p className="max-w-sm text-sm text-kumo-subtle">
        This map is from Google, which sets its own cookies. It loads only if you allow third-party content.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className={primary} onClick={() => saveConsent(true)}>
          Allow and show the map
        </button>
        <button type="button" className={quiet} onClick={openCookieSettings}>
          Cookie settings
        </button>
      </div>
    </div>
  );
}
