"use client";

import { systemTime } from "@/lib/clock";
import { confirmAction } from "@/components/confirm-dialog";
import React, { useState, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { Button, InputArea, Select, cn } from "@cloudflare/kumo";
import { REVIEW_MAX_LENGTH } from "@/lib/comment-moderation";
import { ArrowUp, Star, MessageSquare, LogIn, AlertTriangle, X } from "lucide-react";
import clsx from "clsx";
import {
  submitReviewAction,
  getApprovedReviewsAction,
  editMyReviewAction,
  deleteMyReviewAction,
  getMyReviewAction,
  type PublicReviewSort,
  type ReviewCursor,
} from "@/app/actions/review";
import { LoginModal } from "@/components/login-modal";
import { useAuth } from "@/app/providers";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";

interface FeedbackSectionProps {
  isAuthenticated: boolean;
  tenantId?: string;
  title?: string | null;
  description?: string | null;
}

interface Review {
  id: string;
  userId?: string;
  rating: number;
  comment?: string;
  createdAt: string;
  /** The shop's public reply, if any. */
  reply?: string | null;
  repliedAt?: string | null;
  user: {
    name: string;
    email?: string;
    role?: string;
  };
}

/** Reviews longer than this many characters start shortened, with "Read more". */
const SHORT_TEXT = 280;

/** A review's words; a long one starts at a few lines and opens in place. */
function ReviewText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > SHORT_TEXT || text.split("\n").length > 5;
  return (
    <div className="mt-3">
      <p className={cn("whitespace-pre-line text-base leading-relaxed text-kumo-default wrap-anywhere", long && !open && "line-clamp-4")}>{text}</p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="mt-1 cursor-pointer text-sm font-medium text-primary hover:underline"
        >
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

/** How many reviews load at first, and each time the visitor nears the end of the list. */
const PAGE = 4;
const MORE = 8;

const SORTS: Record<PublicReviewSort, string> = {
  newest: "Newest first",
  highest: "Highest rating",
  lowest: "Lowest rating",
};

const starsText = (n: number) => `${n} ${n === 1 ? "star" : "stars"}`;

const RATING_WORDS = ["Poor", "Fair", "Good", "Very good", "Excellent"];

type Summary = { total: number; average: number; counts: number[] };

/** Five stars, filled up to `value` (an average fills part of a star), read out as one phrase. */
function Stars({ value }: { value: number }) {
  return (
    <span role="img" aria-label={`${Math.round(value * 10) / 10} out of 5 stars`} className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = Math.min(Math.max(value - (n - 1), 0), 1);
        return (
          <span key={n} aria-hidden className="relative size-4">
            <Star className="absolute inset-0 size-4 text-kumo-subtle" />
            {filled > 0 && (
              <span className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: `${filled * 100}%` }}>
                <Star className="size-4 max-w-none fill-primary text-primary" />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Grey cards in the shape of a review, shown while reviews load. */
function ReviewSkeletons({ count }: { count: number }) {
  return (
    <ul role="status" aria-label="Loading reviews" className="space-y-3">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} aria-hidden className="rounded-2xl border border-kumo-line bg-kumo-base p-4 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="size-11 shrink-0 animate-pulse rounded-full bg-kumo-recessed" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-1/3 animate-pulse rounded bg-kumo-recessed" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-kumo-recessed" />
            </div>
          </div>
          <div className="mt-4 space-y-2">
            <div className="h-3 w-full animate-pulse rounded bg-kumo-recessed" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-kumo-recessed" />
          </div>
        </li>
      ))}
    </ul>
  );
}

export const FeedbackSection = ({
  isAuthenticated,
  tenantId,
  title,
  description,
}: FeedbackSectionProps) => {
  const titleText = title?.trim() || "Customer Experiences";
  const descriptionText =
    description?.trim() || "Real feedback from our valued visitors and tenants";
  const { user } = useAuth();

  const effectiveTenantId = tenantId || undefined;
  const pathname = usePathname();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // Nothing loads until the visitor scrolls near this section.
  const [near, setNear] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);
  /** Where the next page starts; null when every review is listed. */
  const [next, setNext] = useState<ReviewCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // A reload replaces the list: an older "more" answer is then dropped.
  const listRun = useRef(0);
  const [myApproved, setMyApproved] = useState<Review | null>(null);
  const [sort, setSort] = useState<PublicReviewSort>("newest");
  /** Only this star rating is listed; null lists all. */
  const [stars, setStars] = useState<number | null>(null);
  /** A new sort or star rating is loading; the old list stays, faded. */
  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);
  /** The scrolling list, and the line near its end that loads the next reviews. */
  const listBox = useRef<HTMLDivElement>(null);
  const listEnd = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState({ down: false, end: false });

  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [myPendingReview, setMyPendingReview] = useState<any>(null);
  const [languageWarning, setLanguageWarning] = useState<{
    offense: number;
    muted: boolean;
    mutedUntil?: string;
    message: string;
  } | null>(null);
  const [mutedUntil, setMutedUntil] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const isCommentingPaused = Boolean(
    mutedUntil && new Date(mutedUntil).getTime() > systemTime(),
  );

  // ── Data Loaders ───────────────────────────────────────
  const loadMyPendingReview = async (userId: string) => {
    try {
      const result = await getMyReviewAction(userId, effectiveTenantId);
      const mine = result.success ? (result.data as any) : null;
      setMyPendingReview(mine && !mine.isApproved ? mine : null);
      // It may be further down than what has loaded so far.
      setMyApproved(mine?.isApproved && !mine.isSpam ? { ...mine, user: { name: user?.name ?? "You" } } : null);
    } catch {
      setMyPendingReview(null);
      setMyApproved(null);
    }
  };

  const loadReviews = async () => {
    const run = ++listRun.current;
    setIsLoading(true);
    setSwitching(false);
    setSwitchFailed(false);
    setMoreFailed(false);
    try {
      const result = await getApprovedReviewsAction(effectiveTenantId, { take: PAGE, sort, stars });
      if (run !== listRun.current) return;
      if (result.success && result.data) {
        listBox.current?.scrollTo({ top: 0, behavior: "instant" });
        setReviews(result.data as Review[]);
        setSummary(result.summary ?? null);
        setNext(result.next ?? null);
      }
      setLoadFailed(!result.success);
      if (user?.id) {
        await loadMyPendingReview(user.id);
      } else {
        setMyPendingReview(null);
        setMyApproved(null);
      }
    } catch (error) {
      console.error("Failed to load reviews:", error);
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  };

  /** Lists the reviews again in another order, or for one star rating. */
  const changeView = async (nextSort: PublicReviewSort, nextStars: number | null) => {
    const before = { sort, stars };
    const run = ++listRun.current;
    setSort(nextSort);
    setStars(nextStars);
    setSwitching(true);
    setSwitchFailed(false);
    setMoreFailed(false);
    const result = await getApprovedReviewsAction(effectiveTenantId, { take: PAGE, sort: nextSort, stars: nextStars }).catch(() => null);
    if (run !== listRun.current) return;
    setSwitching(false);
    if (result?.success && result.data) {
      listBox.current?.scrollTo({ top: 0, behavior: "instant" });
      setReviews(result.data as Review[]);
      setSummary(result.summary ?? null);
      setNext(result.next ?? null);
    } else {
      setSort(before.sort);
      setStars(before.stars);
      setSwitchFailed(true);
    }
  };

  const loadMore = async () => {
    if (!next || loadingMore) return;
    const run = listRun.current;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const result = await getApprovedReviewsAction(effectiveTenantId, { after: next, take: MORE, sort, stars });
      if (run !== listRun.current) return;
      if (!result.success || !result.data) return setMoreFailed(true);
      const rows = result.data as Review[];
      setNext(result.next ?? null);
      setReviews((list) => [...list, ...rows.filter((r) => !list.some((x) => x.id === r.id))]);
    } catch {
      if (run === listRun.current) setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  /** Shows the "back to first" button and the fade while there is more below. */
  const trackScroll = () => {
    const box = listBox.current;
    if (!box) return;
    const down = box.scrollTop > 300;
    const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    setScrolled((was) => (was.down === down && was.end === end ? was : { down, end }));
  };

  // ── Derived ────────────────────────────────────────────
  const myReview = user
    ? (reviews.find((r) => r.userId === user.id) ?? myApproved ?? undefined)
    : undefined;

  // ── Effects ────────────────────────────────────────────
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || near) return;
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "300px" });
    seen.observe(section);
    return () => seen.disconnect();
  }, [near]);

  useEffect(() => {
    if (near) loadReviews();
  }, [near, user?.id, effectiveTenantId]);

  // The next reviews load just before the visitor reaches the end of the list.
  // After a failure it waits for "Try again" instead of asking over and over.
  // Fast scrolling can report "out of view, in view" in one go, so every entry counts.
  useEffect(() => {
    trackScroll();
    const end = listEnd.current;
    if (!end || !next || loadingMore || switching || moreFailed) return;
    const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && loadMore(), {
      root: listBox.current,
      rootMargin: "0px 0px 400px 0px",
    });
    watch.observe(end);
    return () => watch.disconnect();
  }, [next, loadingMore, switching, moreFailed, reviews]);

  useEffect(() => {
    if (myReview && rating === 0) {
      setRating(myReview.rating);
      setComment(myReview.comment || "");
    }
  }, [myReview]);

  const draft = useDraft({
    form: "customer.review",
    scope: [effectiveTenantId ?? "mall"],
    enabled: !isLoading,
    editing: Boolean(myReview),
    value: { rating, comment },
    initial: { rating: myReview?.rating ?? 0, comment: myReview?.comment || "" },
    onRestore: (saved) => {
      setRating(saved.rating);
      setComment(saved.comment);
    },
  });

  const handleDelete = async () => {
    if (!user || !user.id) return;
    if (!(await confirmAction({ title: "Delete your review?", description: "This can't be undone.", confirmLabel: "Delete review" }))) return;
    setIsSubmitting(true);
    try {
      const result = await deleteMyReviewAction(user.id, effectiveTenantId);
      if (result.success) {
        draft.clear();
        setSubmitMessage({
          type: "success",
          message: "Your review has been removed.",
        });
        setRating(0);
        setComment("");
        setMyPendingReview(null);
        setTimeout(loadReviews, 800);
      } else {
        setSubmitMessage({
          type: "error",
          message: result.error || "Failed to delete review.",
        });
      }
    } catch (error) {
      setSubmitMessage({ type: "error", message: "An error occurred." });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (rating === 0) {
      setSubmitMessage({
        type: "error",
        message: "Please select a rating before submitting.",
      });
      return;
    }

    if (!user || (!user.id && !isAuthenticated)) {
      setSubmitMessage({
        type: "error",
        message: "Please sign in again to continue.",
      });
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitMessage(null);

    try {
      const result = await draft.send(async () =>
        myReview
          ? await editMyReviewAction(user.id, rating, comment, effectiveTenantId)
          : await submitReviewAction(user.id, rating, comment, effectiveTenantId),
      );
      if (!result) return;

      const payload = result as any;
      if (payload.inappropriate) {
        setLanguageWarning({
          offense: Number(payload.offense) || 1,
          muted: Boolean(payload.muted),
          mutedUntil: payload.mutedUntil,
          message:
            payload.warning ||
            payload.error ||
            "Your comment contains inappropriate language.",
        });
        if (payload.muted && payload.mutedUntil) {
          setMutedUntil(payload.mutedUntil);
        }
        setSubmitMessage(null);
        return;
      }

      if (result.success) {
        draft.clear();
        setSubmitMessage({
          type: "success",
          message: result.message || "Thanks for sharing your experience!",
        });
        setRating(0);
        setComment("");
        setTimeout(loadReviews, 800);
      } else {
        setSubmitMessage({
          type: "error",
          message: result.error || "Failed to submit review.",
        });
      }
    } catch (error) {
      setSubmitMessage({
        type: "error",
        message: "An unexpected error occurred. Please try again.",
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const dismissLanguageWarning = () => {
    if (!languageWarning) return;
    const canEdit = !languageWarning.muted;
    setLanguageWarning(null);
    if (canEdit) {
      setTimeout(() => commentRef.current?.focus(), 50);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffInHours = Math.floor(
      (now.getTime() - date.getTime()) / (1000 * 60 * 60),
    );

    if (diffInHours < 1) return "Just now";
    if (diffInHours < 24)
      return `${diffInHours} hour${diffInHours > 1 ? "s" : ""} ago`;
    if (diffInHours < 48) return "Yesterday";

    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
    });
  };

  // Your own review comes first, so Edit and Delete are always in reach.
  const pinned = myReview && (!stars || myReview.rating === stars) ? myReview : undefined;
  const ordered = pinned ? [pinned, ...reviews.filter((r) => r.id !== pinned.id)] : reviews;
  const matching = summary ? (stars ? summary.counts[stars - 1] : summary.total) : 0;
  const formTitle = myReview ? "Edit your review" : "Share your experience";

  return (
    <>
      <div
        id="feedback"
        ref={sectionRef}
        className="screen-section bg-linear-to-b from-kumo-recessed to-kumo-base py-16 sm:py-20 lg:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Section Header */}
          <div className="mb-10 text-center sm:mb-14">
            <h2 className="mb-3 font-display text-3xl font-semibold tracking-tight text-kumo-default sm:text-4xl lg:text-5xl">
              {titleText}
            </h2>
            <p className="mx-auto max-w-xl text-base text-kumo-subtle">{descriptionText}</p>
          </div>

          {/* One column on phones, so the form is never hidden off to the side. */}
          <div className="grid gap-6 lg:grid-cols-2 lg:gap-12">
            <div className="min-w-0 space-y-4">
              {summary && summary.total > 0 && (
                <div className="flex items-center gap-4 rounded-2xl border border-kumo-line bg-kumo-base p-4 sm:gap-8 sm:p-6">
                  <div className="flex shrink-0 flex-col items-center gap-1">
                    <p className="font-display text-4xl font-semibold text-kumo-default sm:text-5xl">{summary.average.toFixed(1)}</p>
                    <Stars value={summary.average} />
                    <p className="text-sm text-kumo-subtle">
                      {summary.total.toLocaleString()} {summary.total === 1 ? "review" : "reviews"}
                    </p>
                  </div>
                  {/* Pick a row to read only those reviews; pick it again for all. */}
                  <ul className="min-w-0 flex-1" aria-label="Reviews by star rating">
                    {[5, 4, 3, 2, 1].map((n) => {
                      const count = summary.counts[n - 1];
                      return (
                        <li key={n}>
                          <button
                            type="button"
                            aria-pressed={stars === n}
                            aria-label={`Show only ${starsText(n)}, ${count.toLocaleString()} ${count === 1 ? "review" : "reviews"}`}
                            disabled={count === 0}
                            onClick={() => changeView(sort, stars === n ? null : n)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg px-2 py-1 text-sm text-kumo-subtle transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                              count > 0 && "cursor-pointer hover:bg-kumo-recessed",
                              stars === n && "bg-primary/10 font-semibold text-kumo-default hover:bg-primary/10",
                            )}
                          >
                            <span className="w-12 shrink-0 text-left">{starsText(n)}</span>
                            <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-kumo-line">
                              <span className="block h-full rounded-full bg-primary" style={{ width: `${(count / summary.total) * 100}%` }} />
                            </span>
                            <span className="w-11 shrink-0 text-right tabular-nums text-kumo-default">{count.toLocaleString()}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* The form sits below the list on phones. */}
              <a
                href="#feedback-form"
                className="flex h-11 items-center justify-center rounded-xl border border-kumo-line bg-kumo-base text-sm font-semibold text-primary hover:border-primary lg:hidden"
              >
                {myReview ? "Edit your review" : "Write a review"}
              </a>

              {myPendingReview && (
                <div className="rounded-2xl border border-kumo-line bg-kumo-warning-tint p-4">
                  <p className="text-sm font-semibold text-kumo-default">Your review is not shown yet. The mall office is checking it.</p>
                  {myPendingReview.comment && (
                    <p className="mt-1 whitespace-pre-line text-sm text-kumo-default wrap-anywhere">{myPendingReview.comment}</p>
                  )}
                </div>
              )}

              {isLoading && reviews.length === 0 ? (
                <ReviewSkeletons count={PAGE} />
              ) : loadFailed && reviews.length === 0 ? (
                <div className="space-y-3 rounded-2xl border border-dashed border-kumo-line bg-kumo-base px-4 py-8 text-center">
                  <p className="text-sm text-kumo-subtle">We couldn't load the reviews.</p>
                  <Button variant="secondary" onClick={() => loadReviews()}>
                    Try again
                  </Button>
                </div>
              ) : ordered.length > 0 ? (
                <>
                  <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <p aria-live="polite" className="text-sm text-kumo-subtle">
                      {switching
                        ? "Loading reviews..."
                        : `Showing ${ordered.length.toLocaleString()} of ${Math.max(matching, ordered.length).toLocaleString()}${stars ? ` with ${starsText(stars)}` : ""}`}
                      {stars && (
                        <button type="button" onClick={() => changeView(sort, null)} className="ml-2 cursor-pointer font-medium text-primary hover:underline">
                          Show all
                        </button>
                      )}
                    </p>
                    {summary && summary.total > PAGE && !stars && (
                      <Select
                        aria-label="Sort reviews"
                        value={sort}
                        items={SORTS}
                        onValueChange={(v) => v != null && v !== sort && changeView(v as PublicReviewSort, stars)}
                        className="w-40"
                      >
                        {Object.entries(SORTS).map(([value, label]) => (
                          <Select.Option key={value} value={value}>
                            {label}
                          </Select.Option>
                        ))}
                      </Select>
                    )}
                  </div>
                  {switchFailed && (
                    <p role="alert" className="text-sm text-kumo-danger">
                      We couldn&apos;t load those reviews. Try again.
                    </p>
                  )}
                  <div className="relative">
                    <div
                      ref={listBox}
                      onScroll={trackScroll}
                      tabIndex={0}
                      role="region"
                      aria-label="Reviews, scroll to read more"
                      className={cn(
                        "max-h-[min(36rem,70svh)] [scrollbar-width:thin] space-y-3 overflow-y-auto rounded-2xl pr-1 focus-visible:outline-2 focus-visible:outline-primary sm:pr-2",
                        !scrolled.end && "mask-b-from-[calc(100%-3rem)]",
                      )}
                    >
                      <ul aria-busy={switching} className={cn("space-y-3 transition-opacity", switching && "opacity-50")}>
                        {ordered.map((review) => {
                          const mine = Boolean(user && user.id === review.userId);
                          const text = review.comment?.trim();
                          return (
                            <li key={review.id} className="overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base p-4 sm:p-6">
                              <div className="flex items-start gap-3">
                                <div aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">
                                  {review.user?.name ? review.user.name.charAt(0).toUpperCase() : "U"}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <h3 className="truncate text-base font-semibold text-kumo-default">
                                    {review.user?.name || "Anonymous"}
                                    {mine && <span className="font-normal text-kumo-subtle"> (you)</span>}
                                    {review.user?.role === "ADMIN" && <span className="font-normal text-kumo-subtle"> (mall staff)</span>}
                                  </h3>
                                  <div className="flex flex-wrap items-center gap-x-2">
                                    <Stars value={review.rating} />
                                    <span className="text-sm text-kumo-subtle">{formatDate(review.createdAt)}</span>
                                  </div>
                                </div>
                              </div>
                              {text && <ReviewText text={text} />}
                              {review.reply && (
                                <div className="mt-3 border-l-2 border-primary/40 pl-3">
                                  <p className="text-sm font-semibold text-primary">Reply from the shop</p>
                                  <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-kumo-subtle wrap-anywhere">{review.reply}</p>
                                </div>
                              )}
                              {mine && (
                                <div className="mt-3 flex gap-4 border-t border-kumo-line pt-3">
                                  <a
                                    href="#feedback-form"
                                    onClick={() => {
                                      setRating(review.rating);
                                      setComment(review.comment || "");
                                    }}
                                    className="text-sm font-semibold text-primary hover:underline"
                                  >
                                    Edit
                                  </a>
                                  <button
                                    type="button"
                                    onClick={handleDelete}
                                    disabled={isSubmitting}
                                    className="cursor-pointer text-sm font-semibold text-kumo-danger hover:underline disabled:opacity-50"
                                  >
                                    Delete
                                  </button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      <div ref={listEnd} aria-hidden className="h-px" />
                      {loadingMore && <ReviewSkeletons count={2} />}
                      {moreFailed && (
                        <div role="alert" className="flex flex-col items-center gap-2 py-3 text-center">
                          <p className="text-sm text-kumo-danger">We couldn&apos;t load more reviews.</p>
                          <Button variant="secondary" onClick={loadMore}>
                            Try again
                          </Button>
                        </div>
                      )}
                      {!next && reviews.length > PAGE && (
                        <p className="py-3 text-center text-sm text-kumo-subtle">You&apos;ve reached the last review.</p>
                      )}
                    </div>
                    {scrolled.down && (
                      <button
                        type="button"
                        aria-label="Back to the first review"
                        onClick={() => listBox.current?.scrollTo({ top: 0, behavior: "smooth" })}
                        className="absolute bottom-3 left-1/2 flex h-10 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-xl border border-kumo-line bg-kumo-base px-4 text-sm font-semibold text-primary shadow-lg hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <ArrowUp size={16} aria-hidden />
                        Back to first
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-dashed border-kumo-line bg-kumo-base px-4 py-8 text-center">
                  <MessageSquare size={24} aria-hidden className="mx-auto mb-2 text-kumo-subtle" />
                  <p className="text-sm text-kumo-subtle">No reviews yet. Be the first to share your experience.</p>
                </div>
              )}
            </div>

            {/* Right Column: Submit Form */}
            <div id="feedback-form" className="min-w-0 scroll-mt-24 lg:sticky lg:top-24 lg:self-start">
              <div className="rounded-2xl border border-kumo-line bg-kumo-base p-5 shadow-xl sm:p-6 lg:p-8">
                <h3 className="mb-5 font-display text-2xl font-semibold tracking-tight text-kumo-default">
                  {isAuthenticated ? formTitle : "Share your experience"}
                </h3>

                {!isAuthenticated ? (
                  <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-kumo-line bg-kumo-recessed p-6 text-center sm:p-10">
                    <LogIn size={28} aria-hidden className="mb-3 text-primary" />
                    <h4 className="text-lg font-semibold text-kumo-default">Sign in to leave a review</h4>
                    <p className="mb-5 mt-1 text-sm text-kumo-subtle">Tell us what you loved about your visit.</p>
                    <Button variant="primary" size="lg" className="w-full justify-center" onClick={() => setIsLoginModalOpen(true)}>
                      Sign in
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {isCommentingPaused && mutedUntil && (
                      <div className="flex items-start gap-2 rounded-xl bg-kumo-danger-tint p-3 text-kumo-danger">
                        <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
                        <p className="text-sm font-medium">
                          Commenting is paused until{" "}
                          {new Date(mutedUntil).toLocaleString("en-PH", {
                            month: "long",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                          .
                        </p>
                      </div>
                    )}

                    {submitMessage && (
                      <p
                        role={submitMessage.type === "error" ? "alert" : "status"}
                        className={cn(
                          "rounded-xl p-3 text-sm font-medium",
                          submitMessage.type === "success" ? "bg-kumo-success-tint text-kumo-success" : "bg-kumo-danger-tint text-kumo-danger",
                        )}
                      >
                        {submitMessage.message}
                      </p>
                    )}

                    <div className="space-y-1">
                      <p className="text-sm font-medium text-kumo-default" id="rating-label">
                        Your rating
                      </p>
                      <div role="group" aria-labelledby="rating-label" className="flex flex-wrap items-center gap-x-1">
                        {RATING_WORDS.map((word, i) => (
                          <button
                            suppressHydrationWarning
                            type="button"
                            key={word}
                            onClick={() => setRating(i + 1)}
                            disabled={isSubmitting}
                            aria-label={`${i + 1} ${i === 0 ? "star" : "stars"}, ${word}`}
                            aria-pressed={rating === i + 1}
                            className="cursor-pointer rounded-lg p-1 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-primary active:scale-95 disabled:opacity-50"
                          >
                            <Star aria-hidden className={cn("size-8 transition-colors", i < rating ? "fill-primary text-primary" : "text-kumo-subtle")} />
                          </button>
                        ))}
                        <span className="ml-2 text-sm text-kumo-subtle" aria-live="polite">
                          {rating ? RATING_WORDS[rating - 1] : "Tap a star"}
                        </span>
                      </div>
                    </div>

                    <InputArea
                      ref={commentRef}
                      label="Your review (optional)"
                      value={comment}
                      onValueChange={setComment}
                      placeholder="What did you enjoy? What could be better?"
                      disabled={isSubmitting || isCommentingPaused}
                      rows={5}
                      maxLength={REVIEW_MAX_LENGTH}
                      className="w-full"
                    />
                    <p
                      aria-live="polite"
                      className={cn(
                        "-mt-1 text-right text-xs tabular-nums",
                        comment.length >= REVIEW_MAX_LENGTH ? "font-medium text-kumo-danger" : "text-kumo-subtle",
                      )}
                    >
                      {comment.length.toLocaleString()} / {REVIEW_MAX_LENGTH.toLocaleString()} characters
                    </p>

                    <DraftNote draft={draft} />

                    <Button
                      variant="primary"
                      size="lg"
                      className="w-full justify-center"
                      onClick={handleSubmit}
                      loading={isSubmitting}
                      disabled={isSubmitting || rating === 0 || isCommentingPaused}
                    >
                      {isCommentingPaused ? "Commenting paused" : myReview ? "Save changes" : "Share review"}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {languageWarning && (
        <div
          className="fixed inset-0 z-120 flex items-center justify-center bg-charcoal/80 p-4 backdrop-blur-md animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="language-warning-title"
          onClick={dismissLanguageWarning}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-kumo-base shadow-2xl animate-scale-in"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="p-6 sm:p-8 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div
                  className={clsx(
                    "flex h-14 w-14 items-center justify-center rounded-2xl",
                    languageWarning.muted
                      ? "bg-red-500/10 text-red-500"
                      : "bg-amber-500/10 text-amber-500",
                  )}
                >
                  <AlertTriangle size={26} />
                </div>
                <button
                  type="button"
                  onClick={dismissLanguageWarning}
                  aria-label="Close warning"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-kumo-recessed text-kumo-subtle transition-colors hover:bg-kumo-tint"
                >
                  <X size={16} strokeWidth={3} />
                </button>
              </div>

              <div className="space-y-2">
                <h3
                  id="language-warning-title"
                  className="text-xl font-semibold tracking-tight text-kumo-default"
                >
                  {languageWarning.muted
                    ? "Commenting paused"
                    : `Warning ${languageWarning.offense} of 2`}
                </h3>
                <p className="text-sm font-medium leading-relaxed text-kumo-subtle">
                  {languageWarning.muted
                    ? `Your comment was not posted. Commenting is paused for 24 hours${
                        languageWarning.mutedUntil
                          ? `, until ${new Date(
                              languageWarning.mutedUntil,
                            ).toLocaleString("en-PH", {
                              month: "long",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}`
                          : ""
                      }. Please keep future comments respectful.`
                    : languageWarning.message}
                </p>
              </div>

              {!languageWarning.muted && (
                <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs font-bold leading-relaxed text-amber-700 dark:text-amber-400">
                  Your comment was not posted. Revise it to continue. A third
                  inappropriate comment will pause commenting for 24 hours.
                </div>
              )}
            </div>

            <div className="border-t border-kumo-line bg-kumo-recessed p-5">
              <button
                type="button"
                onClick={dismissLanguageWarning}
                className="w-full rounded-2xl bg-primary px-4 py-3.5 text-xs font-semibold text-white shadow-xl shadow-primary/20 transition-all hover:bg-primary-hover active:scale-95"
              >
                {languageWarning.muted ? "I understand" : "Edit my comment"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Login Modal */}
      <LoginModal
        // Signing in brings the visitor back to these reviews.
        nextPath={`${pathname}#feedback`}
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />
    </>
  );
};
