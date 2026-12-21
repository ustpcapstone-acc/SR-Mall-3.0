/** The home page's featured video: a video file, or a public TikTok video shown in TikTok's own player. */

const parse = (url: string | null | undefined) => {
  try {
    return new URL(String(url ?? "").trim());
  } catch {
    return null;
  }
};
const onHost = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

/** The video's number in a full TikTok link; null for anything else. */
export function tiktokId(url: string | null | undefined): string | null {
  const u = parse(url);
  if (!u || u.protocol !== "https:" || !onHost(u.hostname, "tiktok.com")) return null;
  return u.pathname.match(/\/(?:video|v|player\/v1|embed(?:\/v2)?)\/(\d{8,25})(?:\.html)?(?:\/|$)/)?.[1] ?? null;
}

/** A link from TikTok's Share button (vt.tiktok.com/...), which leads to the full one. */
export function isShortTiktok(url: string | null | undefined): boolean {
  const u = parse(url);
  if (!u || u.protocol !== "https:" || u.pathname.length < 2) return false;
  return ["vt.tiktok.com", "vm.tiktok.com"].includes(u.hostname) || (/^(www\.)?tiktok\.com$/.test(u.hostname) && u.pathname.startsWith("/t/"));
}

export const tiktokPlayer = (id: string, autoplay = false) =>
  `https://www.tiktok.com/player/v1/${id}?loop=1&rel=0&music_info=0&description=0${autoplay ? "&autoplay=1" : ""}`;

/** Pages that show a video but aren't a video file, so the site can't play them. */
const VIDEO_PAGES = ["youtube.com", "youtu.be", "facebook.com", "fb.watch", "instagram.com", "drive.google.com", "vimeo.com"];

/** Why a link can't be used, or null when it can. Empty means the default mall video. */
export function videoProblem(url: string | null | undefined): string | null {
  const text = String(url ?? "").trim();
  if (!text || text.startsWith("/vid/")) return null;
  const u = parse(text);
  if (!u || u.protocol !== "https:") return "This isn't a video link. Paste a link that starts with https://, or upload the video.";
  if (isShortTiktok(text)) return "Wait while we get the full TikTok link, or paste the full link from your browser.";
  if (onHost(u.hostname, "tiktok.com"))
    return tiktokId(text) ? null : "Paste the link of one TikTok video, like https://www.tiktok.com/@name/video/123...";
  if (VIDEO_PAGES.some((site) => onHost(u.hostname, site)))
    return "Links from this website can't play here. Upload the video, or paste a TikTok link.";
  return null;
}
