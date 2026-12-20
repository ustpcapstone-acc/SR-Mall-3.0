"use client";

/**
 * The shop's sale posts: what is running, waiting to start or over. Changes
 * stay on this page until the shop saves.
 */
import { systemNow } from "@/lib/clock";
import { useState } from "react";
import { Button, Input, InputArea, cn } from "@cloudflare/kumo";
import { ArrowCounterClockwise, Plus, Trash } from "@phosphor-icons/react";
import { confirmAction } from "@/components/confirm-dialog";
import { EmptyNote, PageTabs, Panel } from "@/components/admin/page-kit";
import { newId } from "@/components/storefront/product-list";
import { UploadBox } from "@/components/storefront/upload-box";
import {
  DEFAULT_SALE_DAYS,
  SALE_DETAILS_MAX,
  SALE_STATE_LABEL,
  SALE_TITLE_MAX,
  formatSaleDate,
  phToday,
  runAgainDates,
  saleEndDateInput,
  saleEndsAt,
  saleStartDateInput,
  saleStartsAt,
  saleState,
  saleWarnings,
  type SaleState,
} from "@/lib/post-sales";
import type { PostSale } from "@/types/storefront";

type Filter = "ALL" | SaleState;

const TONE: Record<SaleState, string> = {
  RUNNING: "text-kumo-success",
  SCHEDULED: "text-kumo-default",
  ENDED: "text-kumo-subtle",
};

function when(post: PostSale, state: SaleState) {
  if (saleEndDateInput(post) < saleStartDateInput(post)) return "Fix the dates to show it.";
  const from = formatSaleDate(saleStartsAt(post));
  const to = formatSaleDate(saleEndsAt(post));
  if (state === "RUNNING") return `Shoppers see it until ${to}.`;
  if (state === "SCHEDULED") return `Shoppers will see it from ${from} to ${to}.`;
  return `Ended ${to}. Run it again to show it.`;
}

export function SaleList({
  posts,
  onChange,
  upload,
}: {
  posts: PostSale[];
  onChange: (change: (list: PostSale[]) => PostSale[]) => void;
  upload: (file: File) => Promise<string | null>;
}) {
  const [filter, setFilter] = useState<Filter>("ALL");
  const [keptId, setKeptId] = useState<string | null>(null);
  const count = (state: SaleState) => posts.filter((p) => saleState(p) === state).length;
  // The post whose dates just changed stays put, even if it left this tab.
  const shown = filter === "ALL" ? posts : posts.filter((p) => p.id === keptId || saleState(p) === filter);

  const update = (id: string, patch: Partial<PostSale>) =>
    onChange((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const redate = (id: string, dates: Partial<PostSale>) => {
    setKeptId(id);
    update(id, dates);
  };

  const add = () => {
    const post: PostSale = {
      id: newId(),
      title: "",
      details: "",
      image_url: "",
      date: systemNow().toISOString(),
      starts_at: phToday(),
      ends_at: phToday(DEFAULT_SALE_DAYS),
    };
    onChange((list) => [post, ...list]);
    setFilter("ALL");
  };

  const remove = async (post: PostSale) => {
    const ok = await confirmAction({
      title: "Remove this post?",
      description: "It leaves your shop when you save your changes.",
      confirmLabel: "Remove post",
    });
    if (ok) onChange((list) => list.filter((p) => p.id !== post.id));
  };

  return (
    <Panel
      title="Shop sales"
      description="Sales, discounts and announcements shown on the public pages. Changes go live when you save."
      actions={
        <Button variant="primary" icon={<Plus />} onClick={add}>
          Add Post
        </Button>
      }
    >
      {posts.length === 0 ? (
        <EmptyNote title="No posts yet">Add a post to show your shop sale on the mall website.</EmptyNote>
      ) : (
        <div className="space-y-4">
          <PageTabs
            value={filter}
            onValueChange={(v) => {
              setKeptId(null);
              setFilter(v as Filter);
            }}
            tabs={[
              { value: "ALL", label: `All (${posts.length})` },
              { value: "RUNNING", label: `Running (${count("RUNNING")})` },
              { value: "SCHEDULED", label: `Scheduled (${count("SCHEDULED")})` },
              { value: "ENDED", label: `Ended (${count("ENDED")})` },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyNote title={`No ${SALE_STATE_LABEL[filter as SaleState].toLowerCase()} posts`}>Choose All to see every post.</EmptyNote>
          ) : (
            <ul className="space-y-4">
              {shown.map((post) => {
                const state = saleState(post);
                const warnings = saleWarnings(post);
                return (
                  <li key={post.id} className="rounded-lg border border-kumo-line p-4">
                    <p className="mb-3 text-sm">
                      <span className={cn("font-semibold", TONE[state])}>{SALE_STATE_LABEL[state]}.</span>{" "}
                      <span className="text-kumo-subtle">{when(post, state)}</span>
                    </p>
                    <div className="flex flex-col gap-4 sm:flex-row">
                      <UploadBox
                        url={post.image_url || ""}
                        accept="image/*,video/mp4,video/webm"
                        label="Add photo or video"
                        alt={post.title || "Sale picture"}
                        className="h-36 w-full sm:w-48"
                        onFile={async (file) => {
                          const url = await upload(file);
                          if (url) update(post.id, { image_url: url });
                        }}
                      />
                      <div className="min-w-0 flex-1 space-y-3">
                        <Input
                          label="Sale title or announcement"
                          value={post.title}
                          maxLength={SALE_TITLE_MAX}
                          onChange={(e) => update(post.id, { title: e.target.value })}
                          placeholder="e.g. 50% off this weekend"
                          className="w-full"
                        />
                        <InputArea
                          label="Details (optional)"
                          value={post.details ?? ""}
                          maxLength={SALE_DETAILS_MAX}
                          onValueChange={(v) => update(post.id, { details: v })}
                          rows={2}
                          placeholder="What is included, and any conditions"
                          className="w-full"
                        />
                        <div className="grid items-start gap-3 sm:grid-cols-2">
                          <Input
                            label="Starts on"
                            type="date"
                            value={saleStartDateInput(post)}
                            onChange={(e) => e.target.value && redate(post.id, { starts_at: e.target.value })}
                            className="w-full"
                          />
                          <Input
                            label="Ends on"
                            type="date"
                            value={saleEndDateInput(post)}
                            min={saleStartDateInput(post)}
                            onChange={(e) => e.target.value && redate(post.id, { ends_at: e.target.value })}
                            className="w-full"
                          />
                        </div>
                        {warnings.length > 0 && (
                          <ul className="space-y-1 text-sm text-kumo-warning">
                            {warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-kumo-line pt-3">
                      {state === "ENDED" && (
                        <Button size="sm" variant="secondary" icon={<ArrowCounterClockwise />} onClick={() => redate(post.id, runAgainDates())}>
                          Run again
                        </Button>
                      )}
                      <Button size="sm" variant="secondary-destructive" icon={<Trash />} onClick={() => void remove(post)}>
                        Remove post
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}
