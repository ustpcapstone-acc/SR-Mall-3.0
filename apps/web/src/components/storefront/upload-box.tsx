"use client";

import React from "react";
import { cn } from "@cloudflare/kumo";
import { Camera } from "@phosphor-icons/react";
import { isVideoUrl } from "@/lib/media";

/** A picture box that opens the file picker. */
export function UploadBox({
  url,
  accept,
  label,
  alt,
  className,
  onFile,
}: {
  url: string;
  accept: string;
  label: string;
  alt: string;
  className: string;
  onFile: (file: File) => void;
}) {
  return (
    <label
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-kumo-line bg-kumo-recessed text-center focus-within:ring-2 focus-within:ring-kumo-brand hover:border-kumo-brand",
        className,
      )}
    >
      <input
        type="file"
        className="sr-only"
        accept={accept}
        aria-label={url ? "Change file" : label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same file can be picked again after a failed upload.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      {!url ? (
        <span className="flex flex-col items-center gap-1 p-2 text-sm text-kumo-subtle">
          <Camera size={20} aria-hidden />
          {label}
        </span>
      ) : (
        <>
          {isVideoUrl(url) ? (
            <video src={url} autoPlay muted loop playsInline className="absolute inset-0 size-full object-cover" aria-label={alt} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={alt} className="absolute inset-0 size-full object-cover" />
          )}
          <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-xs font-medium text-white">Change</span>
        </>
      )}
    </label>
  );
}
