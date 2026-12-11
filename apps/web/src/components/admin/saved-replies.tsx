"use client";

import { useState } from "react";
import { Button } from "@cloudflare/kumo";
import { BookmarkSimple, X } from "@phosphor-icons/react";
import { toast } from "sonner";

const KEY = "srmall_saved_replies";
const MAX = 12;
const LENGTH = 300;

const STARTERS = [
  "Thank you for your message. We'll get back to you shortly.",
  "Thank you. We've received your payment proof and will check it today.",
  "The mall is open daily from 10 AM to 9 PM.",
  "Please visit the mall office on the ground floor for this request.",
];

function read(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "null");
    return Array.isArray(list) ? list.filter((s) => typeof s === "string").slice(0, MAX) : STARTERS;
  } catch {
    return STARTERS;
  }
}

/**
 * Replies the office sends often, one tap to put in the reply box. Kept on this
 * computer; nothing is sent until Send is pressed.
 */
export function SavedReplies({ current, onPick }: { current: string; onPick: (text: string) => void }) {
  // The chat box only shows in the browser, so this is read once there.
  const [replies, setReplies] = useState<string[]>(() => (typeof window === "undefined" ? [] : read()));

  const store = (next: string[]) => {
    setReplies(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
  };

  const text = current.trim().slice(0, LENGTH);
  const canSave = !!text && !replies.includes(text) && replies.length < MAX;

  return (
    <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1" aria-label="Saved replies">
      {replies.map((r) => (
        <span key={r} className="inline-flex shrink-0 items-center rounded-full border border-kumo-line bg-kumo-base text-xs text-kumo-default">
          <button
            type="button"
            title={r}
            onClick={() => onPick(r)}
            className="max-w-48 cursor-pointer truncate py-1 pl-3 pr-1 text-left hover:text-primary"
          >
            {r}
          </button>
          <button
            type="button"
            aria-label={`Remove saved reply: ${r}`}
            onClick={() => store(replies.filter((x) => x !== r))}
            className="cursor-pointer rounded-full p-1 pr-2 text-kumo-subtle hover:text-kumo-danger"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      {canSave && (
        <Button className="shrink-0"
          type="button"
          size="sm"
          variant="ghost"
          icon={<BookmarkSimple />}
          onClick={() => {
            store([...replies, text]);
            toast.success("Reply saved");
          }}
        >
          Save this reply
        </Button>
      )}
    </div>
  );
}
