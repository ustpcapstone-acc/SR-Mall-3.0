"use client";

import { AdminDialog } from "@/components/admin/page-kit";

const isVideoUrl = (url: string) => url.startsWith("data:video") || /\.(mp4|webm|ogg)$/i.test(url);

/** A card's picture or video, or a note that there is none. With `onView`, pressing the picture opens it. */
export function Thumb({ url, alt, empty = "No image", onView }: { url?: string | null; alt: string; empty?: string; onView?: () => void }) {
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-kumo-recessed">
      {!url ? (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-kumo-subtle">{empty}</p>
      ) : isVideoUrl(url) ? (
        <video src={url} className="absolute inset-0 size-full object-cover" autoPlay muted loop playsInline aria-label={alt} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} className="absolute inset-0 size-full object-cover" />
      )}
      {url && onView && (
        <button
          type="button"
          onClick={onView}
          aria-label={`View image of ${alt}`}
          className="absolute inset-0 cursor-zoom-in focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-kumo-brand"
        />
      )}
    </div>
  );
}

/** The whole picture, uncropped, with a way to open it on its own. */
export function FullImage({ url, alt }: { url: string; alt: string }) {
  return (
    <figure className="space-y-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} className="max-h-[60svh] w-full rounded-lg border border-kumo-line bg-kumo-recessed object-contain" />
      <figcaption>
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-kumo-link hover:underline">
          Open full size in a new tab
        </a>
      </figcaption>
    </figure>
  );
}

export function ImageDialog({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  return (
    <AdminDialog open onClose={onClose} size="lg" title={title}>
      <FullImage url={url} alt={title} />
    </AdminDialog>
  );
}

/** A small button that opens the file picker. */
export function FileButton({
  accept,
  onChange,
  disabled,
  children,
}: {
  accept: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="inline-flex h-6.5 cursor-pointer items-center rounded-md border border-kumo-line px-2 text-xs font-medium text-kumo-default hover:bg-kumo-tint focus-within:ring-2 focus-within:ring-kumo-brand has-disabled:pointer-events-none has-disabled:opacity-60">
      {children}
      <input type="file" accept={accept} disabled={disabled} className="sr-only" onChange={onChange} />
    </label>
  );
}
