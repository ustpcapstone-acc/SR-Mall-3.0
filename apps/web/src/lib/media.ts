/*
 * Cloudinary image delivery.
 *
 * Uploaded images are stored at their original size (some banners are 2 MB
 * PNGs) and pages used those URLs as-is. Cloudinary can resize and re-encode
 * on delivery: f_auto picks WebP/AVIF for the browser, q_auto picks a quality
 * the eye can't tell apart, and c_limit,w_N only ever shrinks (never upscales).
 * The original file is untouched; only the delivered copy changes.
 *
 * Anything that isn't a plain Cloudinary image URL (local files, data: URLs,
 * videos, URLs that already carry a transformation) is returned unchanged.
 */
const UPLOAD = "/image/upload/";

export function optimizedImage(url: string | null | undefined, width = 1200): string {
  if (!url) return url ?? "";
  if (!url.startsWith("https://res.cloudinary.com/")) return url;
  const at = url.indexOf(UPLOAD);
  if (at === -1) return url;
  const rest = url.slice(at + UPLOAD.length);
  // Already transformed (e.g. "w_400,c_fill/..."): leave it alone.
  const first = rest.split("/")[0];
  if (/^(a|ar|b|bo|c|co|dpr|e|f|fl|g|h|l|o|q|r|t|u|w|x|y|z)_/.test(first)) return url;
  const w = Math.max(64, Math.round(width));
  return `${url.slice(0, at + UPLOAD.length)}f_auto,q_auto,c_limit,w_${w}/${rest}`;
}

export const isVideoUrl = (url: string) => url.startsWith("data:video") || /\.(mp4|webm|ogg)$/i.test(url);

/** A saved picture that can be shown: not a lost browser preview or an old stand-in. */
export const realPicture = (url?: string | null) =>
  url && !url.startsWith("blob:") && !url.includes("placeholder") ? url : null;

const VIDEO_UPLOAD = "/video/upload/";

/** Splits a plain Cloudinary video URL; null for anything else or one already transformed. */
function cloudinaryVideo(url: string | null | undefined) {
  if (!url || !url.startsWith("https://res.cloudinary.com/")) return null;
  const at = url.indexOf(VIDEO_UPLOAD);
  if (at === -1) return null;
  const rest = url.slice(at + VIDEO_UPLOAD.length);
  if (/^(a|ac|ar|br|c|du|e|eo|f|fps|h|l|q|so|sp|vc|w)_/.test(rest.split("/")[0])) return null;
  return { base: url.slice(0, at + VIDEO_UPLOAD.length), rest };
}

/**
 * A still picture from a Cloudinary video, to show while the video downloads
 * (a video with no poster is a black box until then). Taken at 1 second
 * because many phone videos open on a black frame. Undefined when the URL
 * isn't a Cloudinary video, so `poster` is simply left off.
 */
export function videoPoster(url: string | null | undefined, width = 1280): string | undefined {
  const v = cloudinaryVideo(url);
  if (!v) return undefined;
  return `${v.base}so_1,f_auto,q_auto,c_limit,w_${Math.round(width)}/${v.rest.replace(/\.[a-z0-9]+$/i, ".jpg")}`;
}

/**
 * The same Cloudinary video as H.264, which every browser plays (phones often
 * record HEVC, which some desktop browsers show as a black box), at most
 * `width` wide and at an economical quality. Other URLs unchanged.
 */
export function optimizedVideo(url: string | null | undefined, width = 1280): string {
  const v = cloudinaryVideo(url);
  return v ? `${v.base}vc_h264,q_auto:eco,c_limit,w_${Math.round(width)}/${v.rest}` : (url ?? "");
}
