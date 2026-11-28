"use client";

import { AdminDialog } from "@/components/admin/page-kit";

/** A proof of payment shown large, with a way to open it on its own. */
export function ProofImage({ url }: { url: string }) {
  return (
    <figure className="space-y-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt="Payment proof sent by the tenant"
        className="max-h-[60svh] w-full rounded-lg border border-kumo-line bg-kumo-recessed object-contain"
      />
      <figcaption>
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-kumo-link hover:underline">
          Open full size in a new tab
        </a>
      </figcaption>
    </figure>
  );
}

/** Small picture of a proof; pressing it opens the large view. */
export function ProofThumbnail({ url, onClick, label = "View proof" }: { url: string; onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="flex cursor-pointer items-center gap-3 rounded-lg text-left">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" className="size-16 shrink-0 rounded-lg border border-kumo-line bg-kumo-recessed object-cover" />
      <span className="text-sm font-medium text-kumo-link underline-offset-2 hover:underline">{label}</span>
    </button>
  );
}

export function ProofDialog({
  url,
  description,
  onClose,
}: {
  url: string;
  description?: string;
  onClose: () => void;
}) {
  return (
    <AdminDialog open onClose={onClose} title="Payment proof" description={description}>
      <ProofImage url={url} />
    </AdminDialog>
  );
}
