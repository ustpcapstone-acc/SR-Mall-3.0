"use client";

import { systemNow } from "@/lib/clock";
import { optimizedImage } from "@/lib/media";
import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ImagePlus,
  Megaphone,
  Mic2,
  Ticket,
  Wifi,
  X,
} from "lucide-react";
import clsx from "clsx";
import Link from "next/link";
import { Button, Dialog } from "@cloudflare/kumo";
import { submitInquiryAction } from "@/app/actions/inquiry";
import { LoginModal } from "./login-modal";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
import { isOffline } from "@/lib/drafts/online";
import { CATEGORY_MAX } from "@/lib/shop-categories";
import { formatPHDate } from "@/lib/ph-date";

const FEATURES = [
  { icon: Wifi, label: "Connectivity" },
  { icon: Mic2, label: "Stage and sound" },
  { icon: Megaphone, label: "Promo package" },
  { icon: CalendarClock, label: "Reply within 12 to 24 hours" },
] as const;

const FIELD =
  "w-full rounded-xl border border-kumo-line bg-kumo-base px-4 py-3 text-sm font-medium text-kumo-default outline-hidden transition-all placeholder:text-kumo-subtle focus:border-primary focus:ring-4 focus:ring-primary/10";

const FIELD_LABEL =
  "mb-2 block text-sm font-medium text-kumo-subtle";

const DIALOG = "max-h-[90svh] w-[calc(100vw-1.5rem)] max-w-lg overflow-y-auto p-5 sm:p-6";

/** "14:30" as "2:30 PM". */
function timeText(time: string) {
  const [h, m] = time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return time;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function ErrorNote({ message, className }: { message: string; className?: string }) {
  return (
    <div
      role="alert"
      className={clsx(
        "flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300",
        className,
      )}
    >
      <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
      <p className="text-sm font-medium leading-relaxed">{message}</p>
    </div>
  );
}

/** Turns *wrapped words* into the red italic accent used by the venue heading. */
function renderEmphasis(text: string) {
  return text.split(/(\*[^*]+\*)/g).map((part, i) => {
    if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) {
      return (
        <span key={i} className="italic text-primary">
          {part.slice(1, -1)}
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export const EventInquiryForm = ({
  isAuthenticated,
  user,
  eyebrow,
  title,
  description,
  imageUrl,
  imageAlt,
}: {
  isAuthenticated: boolean;
  user?: any;
  eyebrow?: string | null;
  title?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
}) => {
  // Only shown when the mall office typed one in Website Content.
  const eyebrowText = eyebrow?.trim();
  const headingText = title?.trim() || "Plan your next *big*\n*day* here.";
  const descriptionText =
    description?.trim() ||
    "Esports nights, sports meets, fitness events, trade shows and community gatherings. Tell us what you're planning and the events team gets back to you.";
  const [eventType, setEventType] = useState("Esports & Gaming Events");
  const [eventDate, setEventDate] = useState("");
  const [eventTime, setEventTime] = useState("");
  const [message, setMessage] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** The step after "Send inquiry": agree first, then the sent message. */
  const [agreeOpen, setAgreeOpen] = useState(false);
  const [sentOpen, setSentOpen] = useState(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const eventTypes = [
    "Esports & Gaming Events",
    "Mini Sports Competitions",
    "Fitness & Active Events",
    "Trade Shows & Exhibitions",
    "Community Gatherings",
    "Others",
  ];

  /** The visitor is writing their own kind of event. */
  const [typingOwn, setTypingOwn] = useState(false);
  const ownType = typingOwn || !eventTypes.includes(eventType) || eventType === "Others";

  // Preview the selected image without touching the upload payload.
  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  const pickImage = (file: File | undefined | null) => {
    if (file && file.type.startsWith("image/")) {
      setImageFile(file);
    }
  };

  const clearImage = () => {
    setImageFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const draft = useDraft({
    form: "customer.event-inquiry",
    enabled: isAuthenticated,
    value: { eventType, eventDate, eventTime, message, imageFile },
    initial: { eventType: eventTypes[0], eventDate: "", eventTime: "", message: "", imageFile: null as File | null },
    onRestore: (saved) => {
      setTypingOwn(false);
      setEventType(saved.eventType);
      setEventDate(saved.eventDate);
      setEventTime(saved.eventTime);
      setMessage(saved.message);
      setImageFile(saved.imageFile);
      if (!saved.imageFile && fileInputRef.current) fileInputRef.current.value = "";
    },
  });

  /** "Send inquiry" only checks the form. Nothing is sent until "I agree". */
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated || !user) {
      setSubmitError("You must be logged in to submit an inquiry.");
      return;
    }

    if (!eventDate || !eventTime) {
      setSubmitError("Please select both date and time.");
      return;
    }

    setSubmitError(null);
    setAgreeOpen(true);
  };

  const closeAgreement = () => {
    if (isSubmitting) return;
    setAgreeOpen(false);
    setSubmitError(null);
  };

  const sendInquiry = async () => {
    if (isSubmitting || !user) return;
    setIsSubmitting(true);
    setSubmitError(null);

    const result = await draft.send(async () => {
      let imageUrl = "";
      let storageKey = "";

      if (imageFile) {
        try {
          const { getCloudStorageProvider } = await import("@/lib/cloud-storage");
          const storage = getCloudStorageProvider();
          const uploadResult = await storage.uploadFile(imageFile, "inquiries");
          imageUrl = uploadResult.url;
          storageKey = uploadResult.key;
        } catch (err) {
          if (isOffline()) throw err;
          return { success: false, error: "Failed to upload the image. Please try again or remove it." };
        }
      }

      return submitInquiryAction({
        userId: user.id,
        eventType: eventType,
        eventDate: new Date(eventDate),
        eventTime: eventTime,
        message: message,
        imageUrl: imageUrl || undefined,
        storageKey: storageKey || undefined,
      });
    });

    if (!result) {
      // No connection: the note above the button says what happens to the draft.
      setIsSubmitting(false);
      setAgreeOpen(false);
      return;
    }

    if (result.success) {
      draft.clear();
      setAgreeOpen(false);
      setSentOpen(true);
      setEventDate("");
      setEventTime("");
      setMessage("");
      clearImage();
      setTypingOwn(false);
      setEventType(eventTypes[0]);
    } else {
      // The agreement stays open so they can try again.
      setSubmitError(result.error || "Failed to submit inquiry.");
    }

    setIsSubmitting(false);
  };

  return (
    <div className="relative mx-auto w-full max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)] lg:gap-10 xl:gap-12">
        {/* ── Left: venue information ───────────────────────────────────── */}
        <div>
          {eyebrowText && <p className="mb-3 text-sm font-semibold text-primary">{eyebrowText}</p>}

          <h2 className="whitespace-pre-line font-display text-3xl sm:text-4xl lg:text-5xl font-semibold leading-[1.05] tracking-tight text-kumo-default">
            {renderEmphasis(headingText)}
          </h2>

          <p className="mt-5 max-w-md text-base leading-relaxed text-kumo-subtle">
            {descriptionText}
          </p>

          <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <div
                key={feature.label}
                className="flex items-center gap-2.5 rounded-xl border border-kumo-line bg-kumo-base px-4 py-3 shadow-[0_2px_8px_-4px_rgba(33,25,27,0.12)]"
              >
                <feature.icon
                  size={17}
                  strokeWidth={1.7}
                  className="shrink-0 text-primary"
                  aria-hidden
                />
                <span className="text-sm font-semibold leading-snug text-kumo-default">
                  {feature.label}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-8 overflow-hidden rounded-2xl border border-kumo-line bg-kumo-recessed shadow-[0_18px_40px_-28px_rgba(33,25,27,0.4)]">
            {/* Set in CMS → General Settings; the built-in picture is the fallback. */}
            <img
              src={optimizedImage(imageUrl?.trim() || "/images/storefront_hero_placeholder_2_1774159273401.png", 1200)}
              alt={(imageUrl?.trim() && imageAlt?.trim()) || "SR Mall venue space"}
              loading="lazy"
              decoding="async"
              className="h-56 w-full object-cover sm:h-64 lg:h-76"
            />
          </div>
        </div>

        {/* ── Right: reservation form card ──────────────────────────────── */}
        <div className="rounded-2xl border border-kumo-line bg-kumo-base p-5 shadow-[0_30px_70px_-42px_rgba(33,25,27,0.45)] sm:p-7">
          {submitError && !agreeOpen && <ErrorNote message={submitError} className="mb-5" />}

          {!isAuthenticated ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-kumo-line bg-kumo-recessed px-6 py-16 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Ticket size={22} />
              </span>
              <h3 className="mt-4 text-lg font-semibold text-kumo-default">
                Log in to send an inquiry
              </h3>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-kumo-subtle">
                We use your verified SR Mall account so the events team can
                reply with updates.
              </p>
              <button
                suppressHydrationWarning
                onClick={() => setIsLoginModalOpen(true)}
                className="mt-6 rounded-xl bg-primary px-8 py-3 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition-all hover:bg-primary-hover hover:shadow-xl active:scale-[0.99]"
              >
                Log in to continue
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5 sm:space-y-6">
              {/* Kind of event */}
              <div>
                <p className={FIELD_LABEL}>Kind of event</p>
                <div className="flex flex-wrap gap-2.5">
                  {eventTypes
                    .filter((type) => type !== "Others")
                    .map((type) => (
                      <button
                        suppressHydrationWarning
                        key={type}
                        type="button"
                        onClick={() => {
                          setTypingOwn(false);
                          setEventType(type);
                        }}
                        aria-pressed={!ownType && eventType === type}
                        className={clsx(
                          "cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold leading-none transition-colors",
                          !ownType && eventType === type
                            ? "border-primary bg-primary text-white shadow-xs shadow-primary/25"
                            : "border-kumo-line bg-kumo-base text-kumo-default hover:border-primary/40 hover:text-primary",
                        )}
                      >
                        {type}
                      </button>
                    ))}
                  {/* "Others" is typed straight into this choice. */}
                  <input
                    suppressHydrationWarning
                    type="text"
                    aria-label="Others: type your kind of event"
                    placeholder="Others (type here)"
                    value={ownType && eventType !== "Others" ? eventType : ""}
                    onFocus={() => {
                      if (ownType) return;
                      setTypingOwn(true);
                      setEventType("Others");
                    }}
                    onChange={(e) => {
                      setTypingOwn(true);
                      setEventType(e.target.value || "Others");
                    }}
                    maxLength={CATEGORY_MAX}
                    className={clsx(
                      "w-56 max-w-full rounded-lg border px-3 py-2 text-sm font-semibold leading-none outline-hidden transition-colors focus:ring-2 focus:ring-primary/25",
                      ownType
                        ? "border-primary bg-kumo-base text-kumo-default"
                        : "border-kumo-line bg-kumo-base text-kumo-default placeholder:text-kumo-default hover:border-primary/40",
                    )}
                  />
                </div>
              </div>

              {/* Date and time */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="event-date" className={FIELD_LABEL}>
                    Date
                  </label>
                  <input
                    suppressHydrationWarning
                    id="event-date"
                    type="date"
                    min={systemNow().toISOString().split("T")[0]}
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className={FIELD}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="event-time" className={FIELD_LABEL}>
                    Time
                  </label>
                  <input
                    suppressHydrationWarning
                    id="event-time"
                    type="time"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    className={FIELD}
                    required
                  />
                </div>
              </div>

              {/* Additional information */}
              <div>
                <label htmlFor="event-message" className={FIELD_LABEL}>
                  Anything we should know? (optional)
                </label>
                <textarea
                  id="event-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  placeholder="Expected guests, setup, equipment..."
                  className={clsx(FIELD, "min-h-[108px] resize-y leading-relaxed")}
                />
              </div>

              {/* Event image attachment */}
              <div>
                <label htmlFor="event-image" className={FIELD_LABEL}>
                  Poster or reference image (optional)
                </label>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Add an image"
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    pickImage(e.dataTransfer.files?.[0]);
                  }}
                  className={clsx(
                    "relative cursor-pointer overflow-hidden rounded-2xl border border-dashed outline-hidden transition-colors focus-visible:ring-4 focus-visible:ring-primary/15",
                    isDragging
                      ? "border-primary bg-kumo-recessed"
                      : "border-kumo-line bg-kumo-recessed hover:border-primary/50",
                  )}
                >
                  {previewUrl ? (
                    <>
                      <img
                        src={previewUrl}
                        alt="Selected event reference"
                        className="h-48 w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 bg-linear-to-t from-black/65 to-transparent px-4 pb-3 pt-8 text-white">
                        <span className="min-w-0 truncate text-xs font-medium">
                          {imageFile?.name}
                        </span>
                        <span className="shrink-0 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
                          Change
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label="Remove image"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          clearImage();
                        }}
                        className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/65"
                      >
                        <X size={14} />
                      </button>
                    </>
                  ) : (
                    <span className="flex h-44 flex-col items-center justify-center gap-2 sm:h-56 lg:h-60">
                      <ImagePlus
                        size={22}
                        strokeWidth={1.6}
                        className="text-kumo-subtle"
                        aria-hidden
                      />
                      <span className="text-sm font-medium text-kumo-subtle">
                        Add an image
                      </span>
                    </span>
                  )}
                  <input
                    ref={fileInputRef}
                    id="event-image"
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => pickImage(e.target.files?.[0])}
                  />
                </div>
              </div>

              <DraftNote draft={draft} />

              {/* Submit */}
              <div className="pt-1">
                <button
                  suppressHydrationWarning
                  type="submit"
                  disabled={isSubmitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition-all hover:bg-primary-hover hover:shadow-xl active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:py-4"
                >
                  Send inquiry
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Step 1: agree before anything is sent */}
      <Dialog.Root open={agreeOpen} onOpenChange={(open) => !open && closeAgreement()}>
        <Dialog className={DIALOG}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold text-kumo-default">Before you send your inquiry</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-kumo-subtle">
                Please check the details and agree to continue.
              </Dialog.Description>
            </div>
            <Button
              variant="secondary"
              shape="square"
              icon={<X size={16} />}
              aria-label="Close"
              disabled={isSubmitting}
              onClick={closeAgreement}
            />
          </div>

          <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-xl border border-kumo-line bg-kumo-recessed p-4 text-sm">
            <dt className="text-kumo-subtle">Event</dt>
            <dd className="break-words font-medium text-kumo-default">{eventType}</dd>
            <dt className="text-kumo-subtle">Date</dt>
            <dd className="font-medium text-kumo-default">{eventDate && formatPHDate(eventDate)}</dd>
            <dt className="text-kumo-subtle">Time</dt>
            <dd className="font-medium text-kumo-default">{timeText(eventTime)}</dd>
          </dl>

          <ul className="mt-5 list-disc space-y-2 pl-5 text-sm leading-relaxed text-kumo-default">
            <li>The details I gave are correct.</li>
            <li>This is only an inquiry. My date is not booked until the events team confirms it.</li>
            <li>The events team can contact me through my SR Mall account and email about this event.</li>
            <li>
              I agree to the{" "}
              <Link href="/terms" target="_blank" className="font-medium text-primary underline underline-offset-2">
                Terms of Use
              </Link>{" "}
              and{" "}
              <Link href="/privacy" target="_blank" className="font-medium text-primary underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </li>
          </ul>

          {submitError && <ErrorNote message={submitError} className="mt-5" />}

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" className="w-full justify-center sm:w-auto" disabled={isSubmitting} onClick={closeAgreement}>
              Cancel
            </Button>
            <Button variant="primary" className="w-full justify-center sm:w-auto" loading={isSubmitting} disabled={isSubmitting} onClick={sendInquiry}>
              {isSubmitting ? "Sending..." : "I agree"}
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      {/* Step 2: it was sent */}
      <Dialog.Root open={sentOpen} onOpenChange={setSentOpen}>
        <Dialog className={DIALOG}>
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 size={44} strokeWidth={1.6} className="text-emerald-600 dark:text-emerald-400" aria-hidden />
            <Dialog.Title className="mt-4 text-lg font-semibold text-kumo-default">Inquiry sent</Dialog.Title>
            <Dialog.Description className="mt-2 max-w-sm text-sm leading-relaxed text-kumo-subtle">
              Your inquiry was sent successfully. The events team replies within 12 to 24 hours. Please check your messages for updates.
            </Dialog.Description>
            <Button variant="primary" className="mt-6 w-full justify-center" onClick={() => setSentOpen(false)}>
              Close
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />
    </div>
  );
};
