"use client";

import { openCookieSettings, saveConsent, useConsent } from "@/components/cookie-consent";
import { tiktokPlayer } from "@/lib/featured-video";

/** A TikTok video in TikTok's own player. Like the Google map, it loads only with consent to third-party content. */
export function TikTokPlayer({ id, autoplay, title = "TikTok video" }: { id: string; autoplay?: boolean; title?: string }) {
  const consent = useConsent();
  if (consent?.thirdParty) {
    return (
      <iframe
        key={id}
        title={title}
        src={tiktokPlayer(id, autoplay)}
        className="size-full border-0 bg-black"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );
  }
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 overflow-y-auto bg-slate-950 p-4 text-center text-white">
      <p className="max-w-sm text-sm">This video is from TikTok, which sets its own cookies. It loads only if you allow third-party content.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          className="h-10 cursor-pointer rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover"
          onClick={() => saveConsent(true)}
        >
          Allow and show the video
        </button>
        <button
          type="button"
          className="h-10 cursor-pointer rounded-xl border border-white/40 px-4 text-sm font-semibold text-white hover:bg-white/10"
          onClick={openCookieSettings}
        >
          Cookie settings
        </button>
      </div>
    </div>
  );
}
