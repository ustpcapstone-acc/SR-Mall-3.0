"use client";

/**
 * "How to use SR Mall" on the landing page: what a customer can do here, three
 * steps each, with a short silent video (captions are part of the picture).
 * Keep the wording in step with the pages it describes. Videos are in
 * public/videos/guide and the picture shown before playing in public/images/guide.
 */
import { useState } from "react";
import Link from "next/link";
import { Tabs } from "@cloudflare/kumo";
import { ArrowRight } from "lucide-react";
import { Reveal } from "@/components/landing/reveal";

const GUIDES = [
  {
    id: "find",
    tab: "Find products",
    needs: "No account needed.",
    media: "find-products",
    action: { href: "/products", label: "Browse products" },
    steps: [
      ["Open Products", "See what the shops at SR Mall sell."],
      ["Search or filter", "Type a product or shop name, pick a category, or sort by price."],
      ["Open an item", "Check its price, if it is available, and which unit sells it."],
    ],
  },
  {
    id: "message",
    tab: "Message a shop",
    needs: "Needs a customer account.",
    media: "message-shop",
    action: { href: "/products", label: "Pick a product" },
    steps: [
      ["Sign in", "Click Sign In. New here? Sign up with your Gmail address."],
      ["Open a product", "Choose the item you want to ask about."],
      ["Tap Inquire availability", "Your question goes to the shop, and you can chat with them on the same page."],
    ],
  },
  {
    id: "venue",
    tab: "Book the venue",
    needs: "Needs a customer account.",
    media: "book-venue",
    action: { href: "#event-inquiry", label: "Go to the event form" },
    steps: [
      ["Sign in", "In the venue section, click Log in to continue."],
      ["Describe your event", "Choose the kind of event, date and time. Add a message or a picture if you like."],
      ["Send your inquiry", "The events team replies within 12 to 24 hours. Watch your messages and notifications."],
    ],
  },
  {
    id: "store",
    tab: "Open a store",
    needs: "Use your customer account, or make a tenant account in the form.",
    media: "open-store",
    action: { href: "/become-a-tenant", label: "Become a tenant" },
    steps: [
      ["Open Become a tenant", "Already have a customer account? Sign in first."],
      [
        "Add your business",
        "Enter your business details and upload your DTI or SEC registration, BIR Form 2303 and a valid ID.",
      ],
      [
        "Send it",
        "A new account opens its tenant dashboard right away. A customer account becomes a tenant after the mall office approves it.",
      ],
    ],
  },
] as const;

export function HowToUse() {
  const [open, setOpen] = useState<string>(GUIDES[0].id);
  const guide = GUIDES.find((g) => g.id === open) ?? GUIDES[0];

  return (
    <section id="how-to-use" className="screen-section scroll-mt-20 border-y border-kumo-line bg-kumo-recessed py-16 sm:py-24">
      <Reveal className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight text-kumo-default sm:text-4xl lg:text-5xl">
          How to use SR Mall
        </h2>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-kumo-subtle sm:text-lg">
          Four things you can do on this website. Pick one, watch the short video or follow the three steps.
        </p>

        <div className="mt-8 w-full min-w-0 overflow-x-auto">
          <Tabs value={open} onValueChange={setOpen} tabs={GUIDES.map((g) => ({ value: g.id, label: g.tab }))} />
        </div>

        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12">
          <div>
            <p className="text-sm font-medium text-kumo-default">{guide.needs}</p>
            <ol className="mt-3 divide-y divide-kumo-line border-y border-kumo-line">
              {guide.steps.map(([title, text], i) => (
                <li key={title} className="flex gap-5 py-5">
                  <span aria-hidden className="w-6 shrink-0 font-display text-3xl font-semibold leading-none text-primary">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-kumo-default">{title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-kumo-subtle">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link
              href={guide.action.href}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-primary/20 transition-colors hover:bg-primary-hover"
            >
              {guide.action.label}
              <ArrowRight size={16} aria-hidden />
            </Link>
          </div>

          <figure className="overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-xl shadow-black/5">
            {/* Nothing downloads until Play. A new key loads the chosen task's video. */}
            <video
              key={guide.media}
              controls
              muted
              playsInline
              preload="none"
              poster={`/images/guide/${guide.media}.jpg`}
              aria-label={`Video: how to ${guide.tab.toLowerCase()}. The steps are written beside it.`}
              className="aspect-video w-full bg-kumo-recessed object-cover"
            >
              <source src={`/videos/guide/${guide.media}.webm`} type="video/webm" />
              Your browser can&apos;t play this video. Follow the steps written here.
            </video>
          </figure>
        </div>
      </Reveal>
    </section>
  );
}
