"use client";

/**
 * Google reCAPTCHA v2, the "I'm not a robot" box. Only the public site key is
 * used here; the server checks each answer with the secret key (lib/login-guard).
 * Without a site key nothing is shown.
 */
import { useEffect, useRef, useState } from "react";
import { Button, cn } from "@cloudflare/kumo";

const SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY ?? "";

/** Whether sign-in forms should wait for the box to be ticked. */
export const captchaOn = SITE_KEY !== "";

/** Width of Google's normal box; narrower places get the compact one. */
const NORMAL_WIDTH = 304;

type Grecaptcha = {
  render: (container: HTMLElement, options: Record<string, unknown>) => number;
  reset: (widget?: number) => void;
};
type RecaptchaWindow = Window & { grecaptcha?: Grecaptcha; srmallRecaptchaReady?: () => void };

let loading: Promise<Grecaptcha> | null = null;

/** Google's script, added once for the whole visit. */
function loadRecaptcha() {
  loading ??= new Promise<Grecaptcha>((resolve, reject) => {
    const w = window as RecaptchaWindow;
    w.srmallRecaptchaReady = () => resolve(w.grecaptcha!);
    const script = document.createElement("script");
    script.src = "https://www.google.com/recaptcha/api.js?onload=srmallRecaptchaReady&render=explicit";
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error("reCAPTCHA didn't load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function Recaptcha({
  onToken,
  resetKey,
  show = true,
}: {
  /** The answer to send with the sign-in; empty when there is none. */
  onToken: (token: string) => void;
  /** Change this to clear the box, for example after a refused sign-in. */
  resetKey: number;
  /**
   * Whether to show the box. The forms wait until the email and password are
   * filled in; once shown it stays, so the box never flickers.
   */
  show?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<number | null>(null);
  const report = useRef(onToken);
  const [problem, setProblem] = useState<string | null>(null);
  // Raised by "Try again" to load the box once more.
  const [round, setRound] = useState(0);
  const [revealed, setRevealed] = useState(show);

  useEffect(() => {
    report.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (show) setRevealed(true);
  }, [show]);

  // Google's script loads while the form is open, so the box appears at once.
  useEffect(() => {
    if (captchaOn) loadRecaptcha().catch(() => {});
  }, []);

  useEffect(() => {
    if (!captchaOn || !revealed) return;
    let alive = true;
    const holder = box.current;
    // Google can't draw twice in one element, so each box gets its own.
    const spot = document.createElement("div");
    loadRecaptcha()
      .then((grecaptcha) => {
        if (!alive || !holder) return;
        holder.appendChild(spot);
        widget.current = grecaptcha.render(spot, {
          sitekey: SITE_KEY,
          // A width of zero means the page isn't being drawn yet, not that it's narrow.
          size: holder.clientWidth > 0 && holder.clientWidth < NORMAL_WIDTH ? "compact" : "normal",
          theme: document.documentElement.getAttribute("data-mode") === "dark" ? "dark" : "light",
          callback: (token: string) => {
            setProblem(null);
            report.current(token);
          },
          "expired-callback": () => {
            setProblem("The robot check expired. Please tick the box again.");
            report.current("");
          },
          "error-callback": () => {
            setProblem("The robot check lost its connection. Please tick the box again.");
            report.current("");
          },
        });
      })
      .catch(() => alive && setProblem("Couldn't load the robot check. Check your connection or ad blocker."));
    return () => {
      alive = false;
      widget.current = null;
      spot.remove();
      report.current("");
    };
  }, [round, revealed]);

  // A used or refused answer can't be sent again.
  useEffect(() => {
    if (widget.current === null) return;
    (window as RecaptchaWindow).grecaptcha?.reset(widget.current);
    report.current("");
  }, [resetKey]);

  if (!captchaOn) return null;

  // Slides open when shown. Until then it takes no room: the form's gap above it is the only one.
  return (
    <div
      aria-hidden={!revealed}
      className={cn(
        "m-0! grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
        revealed ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="overflow-hidden">
        <div className="space-y-2 pb-4">
          <div ref={box} className="flex min-h-19.5 justify-center" />
          {problem && (
            <div role="alert" className="flex flex-wrap items-center justify-center gap-2">
              <p className="text-sm text-kumo-danger">{problem}</p>
              {problem.startsWith("Couldn't load") && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setProblem(null);
                    setRound((n) => n + 1);
                  }}
                >
                  Try again
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
