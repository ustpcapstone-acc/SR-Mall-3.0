"use client";

import { optimizedImage, optimizedVideo, realPicture, videoPoster } from "@/lib/media";
import { tiktokId } from "@/lib/featured-video";
import { TikTokPlayer } from "@/components/tiktok-player";
import React, { useState, useEffect, useRef } from "react";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { ShopCard } from "@/components/shop-card";
import { SeeAllCard, SpaceCard } from "@/components/space-card";
import { useFloors } from "@/lib/use-floors";
import { AdBanner } from "@/components/ad-banner";
import { UpcomingEventsSlider } from "@/components/upcoming-events-slider";
import { SalesAndPromos } from "@/components/landing/sales-and-promos";
import { TopRatedShops } from "@/components/landing/top-rated-shops";
import dynamic from "next/dynamic";
import {
  Search,
  MapPin,
  Map as MapIcon,
  Mail,
  Navigation,
  ArrowRight,
  MessageCircle,
  X,
  Loader2,
  Tag,
  ShoppingBag,
  Sparkles,
  Zap,
  Shirt,
  Coffee,
  PhilippinePeso,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/app/providers";
import { spaCache } from "@/utils/cache";
import { DigitalStorefront } from "@/types/storefront";
import { loadStorefronts, primeSharedRequest } from "@/lib/shared-request";
import { getHomePageDataAction } from "@/app/actions/home";
import { getPublicAreaSlots } from "@/app/actions/space-slot";

import { AreaSlot } from "@srmall/database";
import { getActiveMallAds, getApprovedTenantPromos } from "@/app/actions/ads";
import {
  getPublicViewConfigAction,
  getPublicViewCarouselAction,
} from "@/app/actions/cms";
import { applyThemeColor, PUBLIC_CONFIG_CACHE_KEY } from "@/lib/theme";
import { mergeSlotPatch, slotAccess, useLiveSlots } from "@/lib/slot-live";
import { toast } from "sonner";
import { ProductCard } from "@/components/product-card";
import { hasAssignedUnit, productHref } from "@/lib/products";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { useChatUnread } from "@/lib/chat-unread";
import { AboutMall } from "@/components/landing/about-mall";
import { Reveal } from "@/components/landing/reveal";
import { ShopsMarquee } from "@/components/landing/shops-marquee";

// Below the fold or opened on demand: loaded in their own chunks so the first
// screen downloads less JavaScript.
const FeedbackSection = dynamic(() => import("@/components/feedback-section").then((m) => m.FeedbackSection));
const EventInquiryForm = dynamic(() => import("@/components/event-inquiry-form").then((m) => m.EventInquiryForm));
const ChatBox = dynamic(() => import("@/components/chat-box").then((m) => m.ChatBox), { ssr: false });
const LoginModal = dynamic(() => import("@/components/login-modal").then((m) => m.LoginModal), { ssr: false });
const SpaceDetailModal = dynamic(() => import("@/components/space-detail-modal"), { ssr: false });
const MallMapGlance = dynamic(() => import("@/components/mall-map/mall-map-glance").then((m) => m.MallMapGlance), { ssr: false });

// Directory category buttons → keywords matched against the shop's category.
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  food: ["food", "beverage", "dining", "restaurant", "cafe", "coffee", "drink"],
  fashion: ["fashion", "apparel", "clothing", "wear"],
  tech: ["electronic", "tech", "gadget", "digital"],
  beauty: ["health", "wellness", "beauty", "cosmetic"],
  services: ["service"],
};

function shopMatchesCategory(category: string | null | undefined, selected: string) {
  if (selected === "All Categories") return true;
  const c = (category || "").toLowerCase();
  if (selected === "other") {
    return !Object.values(CATEGORY_KEYWORDS).some((words) => words.some((w) => c.includes(w)));
  }
  return (CATEGORY_KEYWORDS[selected] || []).some((w) => c.includes(w));
}

/** Two-line section heading: first line dark, the rest in the muted accent. */
function SectionTitleLines({
  text,
  accentClass,
  breakClassName,
}: {
  text: string;
  accentClass: string;
  breakClassName?: string;
}) {
  const [first, ...rest] = text.split(/\r?\n/);
  return (
    <>
      {first}
      {rest.length > 0 && (
        <>
          <br className={breakClassName} />{" "}
          <span className={accentClass}>{rest.join(" ")}</span>
        </>
      )}
    </>
  );
}

export default function PublicDigitalConcierge() {
  const { isAuthenticated, user } = useAuth();
  const { label: floorLabel } = useFloors();
  const [searchQuery, setSearchQuery] = useState("");
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(5);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [visibleSlotsCount, setVisibleSlotsCount] = useState(4);
  const [isLoadingMoreSlots, setIsLoadingMoreSlots] = useState(false);
  const [config, setConfig] = useState<any>(() => spaCache.get("public_config") || null);
  const [selectedCategory, setSelectedCategory] = useState("All Categories");
  const [shops, setShops] = useState<DigitalStorefront[]>(() => spaCache.get("public_shops") || []);
  const [topQuotes, setTopQuotes] = useState<Record<string, string>>(() => spaCache.get("public_top_quotes") || {});
  const [loadingShops, setLoadingShops] = useState(() => !spaCache.has("public_shops"));
  // Live unread chat count (same source as the bell's Messages tab).
  const unreadMessages = useChatUnread(user?.id).total;
  const [slots, setSlots] = useState<AreaSlot[]>(() => spaCache.get("public_slots") || []);
  const [loadingSlots, setLoadingSlots] = useState(() => !spaCache.has("public_slots"));
  const [selectedSlot, setSelectedSlot] = useState<AreaSlot | null>(null);

  // Dynamic Chat Intros
  const [chatRecipient, setChatRecipient] = useState<"shop" | "admin" | null>(
    null,
  );
  const [chatInitialShopName, setChatInitialShopName] = useState<string | null>(
    null,
  );
  const [chatInquirySlotId, setChatInquirySlotId] = useState<string | null>(
    null,
  );

  const [isVideoModalOpen, setIsVideoModalOpen] = useState(false);
  // A TikTok link plays in TikTok's own player instead.
  const tiktok = tiktokId(config?.featuredVideoUrl);
  // Featured Campaign preview: autoplays muted (browser rule); the viewer can unmute.
  const campaignVideoRef = useRef<HTMLVideoElement>(null);
  const [campaignMuted, setCampaignMuted] = useState(true);
  useEffect(() => {
    // The preview only downloads and plays while it is on screen, and never
    // starts by itself for people who ask for reduced motion.
    const video = campaignVideoRef.current;
    if (!video || typeof IntersectionObserver === "undefined") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !reduce) video.play().catch(() => {});
        else video.pause();
      },
      { threshold: 0.25 },
    );
    io.observe(video);
    return () => io.disconnect();
  }, [tiktok]);

  useEffect(() => {
    // Opening the full video silences the preview so two sounds never overlap.
    if (isVideoModalOpen && campaignVideoRef.current) {
      campaignVideoRef.current.muted = true;
      setCampaignMuted(true);
    }
  }, [isVideoModalOpen]);
  const toggleCampaignSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = campaignVideoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted) {
      if (v.volume === 0) v.volume = 1;
      void v.play().catch(() => {});
    }
    setCampaignMuted(v.muted);
  };
  const [ads, setAds] = useState<any[]>(() => spaCache.get("public_ads") || []);
  const [adsLoaded, setAdsLoaded] = useState(() => spaCache.has("public_ads"));
  const [tenantPromos, setTenantPromos] = useState<any[]>(() => spaCache.get("public_promos") || []);
  const [carouselItems, setCarouselItems] = useState<any[]>(() => spaCache.get("public_carousel") || []);
  const router = useRouter();
  // Products open their own page (/products/[shopId]/[productId]).
  const setSelectedProduct = (p: any) => {
    if (p?.shopId && p?.id) router.push(productHref(p.shopId, p.id));
  };
  const [allFeaturedProducts, setAllFeaturedProducts] = useState<any[]>(() => spaCache.get("public_featured_products") || []);
  const productsCarouselRef = useRef<HTMLDivElement>(null);
  const [activeProductIdx, setActiveProductIdx] = useState(0);

  const handleProductsScroll = () => {
    if (productsCarouselRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } =
        productsCarouselRef.current;
      const scrollPercentage = scrollLeft / (scrollWidth - clientWidth);
      const totalItemsCount = allFeaturedProducts.length + 1;
      const index = Math.round(scrollPercentage * (totalItemsCount - 1));
      if (!isNaN(index)) setActiveProductIdx(index);
    }
  };

  const scrollToProduct = (index: number) => {
    if (productsCarouselRef.current) {
      const { scrollWidth, clientWidth } = productsCarouselRef.current;
      const totalItemsCount = allFeaturedProducts.length + 1;
      const scrollTo =
        (index / (totalItemsCount - 1)) * (scrollWidth - clientWidth);
      productsCarouselRef.current.scrollTo({
        left: scrollTo,
        behavior: "smooth",
      });
    }
  };

  useEffect(() => {
    const hasCache = spaCache.has("public_shops");
    void loadHome(hasCache);

    // Scroll restoration for Featured Products
    const shouldScroll = sessionStorage.getItem("scroll_to_featured");
    if (shouldScroll === "true") {
      sessionStorage.removeItem("scroll_to_featured");
      // Execute scroll at multiple intervals to handle dynamic layout adjustments on mobile/slow networks
      const scrollDelays = [150, 450, 850, 1400, 2000];
      scrollDelays.forEach((delay) => {
        setTimeout(() => {
          const el = document.getElementById("featured-products");
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }, delay);
      });
    }

    // Refetch when page becomes visible again
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        fetchConfig();
        fetchCarousel();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  // Apply theme color from CMS config to CSS variables
  useEffect(() => {
    applyThemeColor(config?.themeColor);
  }, [config?.themeColor]);

  // Handle URL query parameters and global events to open ChatBox directly from notifications
  useEffect(() => {
    const checkChatParams = () => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      const isChatUrl = params.get("chat") === "open" || params.get("chat") === "true";
      const stored = sessionStorage.getItem("pending_chat_open");

      if (isChatUrl || stored) {
        let recipient: "shop" | "admin" | null = null;
        let shop: string | null = null;

        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            recipient = parsed.recipient || null;
            shop = parsed.shop || null;
          } catch (err) {}
          sessionStorage.removeItem("pending_chat_open");
        }

        if (!recipient) {
          const urlRecipient = params.get("recipient") as "shop" | "admin" | null;
          if (urlRecipient === "admin" || urlRecipient === "shop") {
            recipient = urlRecipient;
          }
        }
        if (!shop) {
          const urlShop = params.get("shop");
          if (urlShop) shop = decodeURIComponent(urlShop);
        }

        setIsChatOpen(true);
        if (recipient === "admin") {
          setChatRecipient("admin");
          setChatInitialShopName(null);
        } else if (recipient === "shop" || shop) {
          setChatRecipient("shop");
          setChatInitialShopName(shop || null);
        } else {
          setChatRecipient(null);
          setChatInitialShopName(null);
        }
      }
    };

    checkChatParams();

    const handleOpenMallChat = (e: any) => {
      setIsChatOpen(true);
      const recipient = e.detail?.recipient as "shop" | "admin" | null;
      const shop = e.detail?.shop as string | null;

      if (recipient === "admin") {
        setChatRecipient("admin");
        setChatInitialShopName(null);
      } else if (recipient === "shop" || shop) {
        setChatRecipient("shop");
        setChatInitialShopName(shop || null);
      } else {
        setChatRecipient(null);
        setChatInitialShopName(null);
      }
    };

    window.addEventListener("open-mall-chat", handleOpenMallChat);
    window.addEventListener("popstate", checkChatParams);
    return () => {
      window.removeEventListener("open-mall-chat", handleOpenMallChat);
      window.removeEventListener("popstate", checkChatParams);
    };
  }, []);

  // First load: one round trip for everything (see getHomePageDataAction).
  // Later refreshes (tab focus, live slots) still use the single reads below.
  const loadHome = async (hasCache: boolean) => {
    if (!hasCache) {
      setLoadingShops(true);
      setLoadingSlots(true);
    }
    let d: Awaited<ReturnType<typeof getHomePageDataAction>>;
    try {
      d = await getHomePageDataAction();
    } catch (e) {
      console.error(e);
      fetchConfig();
      fetchShops(hasCache);
      fetchSlots(hasCache);
      fetchAds(hasCache);
      fetchCarousel();
      return;
    }
    primeSharedRequest("storefronts", d.storefronts);
    void fetchConfig(d.config);
    void fetchShops(true, d.storefronts);
    void fetchSlots(true, d.slots);
    void fetchAds(true, { ads: d.ads, promos: d.promos });
    void fetchCarousel(d.carousel);
    setTopQuotes(d.quotes);
    spaCache.set("public_top_quotes", d.quotes);
  };

  const fetchConfig = async (preloaded?: Awaited<ReturnType<typeof getPublicViewConfigAction>>) => {
    try {
      const data = preloaded ?? (await getPublicViewConfigAction());
      setConfig(data);
      spaCache.set("public_config", data);
      // Shared with the navbar on every other public page (logo, name, theme).
      try {
        sessionStorage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(data));
      } catch {
        /* storage unavailable */
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchAds = async (
    isBackground = false,
    preloaded?: {
      ads: Awaited<ReturnType<typeof getActiveMallAds>>;
      promos: Awaited<ReturnType<typeof getApprovedTenantPromos>>;
    },
  ) => {
    try {
      const [adsData, tenantPromosData] = preloaded
        ? [preloaded.ads, preloaded.promos]
        : await Promise.all([getActiveMallAds(), getApprovedTenantPromos()]);
      setAds(adsData);
      setTenantPromos(tenantPromosData);
      spaCache.set("public_ads", adsData);
      spaCache.set("public_promos", tenantPromosData);
    } catch (error) {
      console.error("Public view: error fetching ads:", error);
    } finally {
      setAdsLoaded(true);
    }
  };

  const fetchCarousel = async (preloaded?: Awaited<ReturnType<typeof getPublicViewCarouselAction>>) => {
    try {
      const data = preloaded ?? (await getPublicViewCarouselAction());
      setCarouselItems(data);
      spaCache.set("public_carousel", data);
    } catch (error) {
      console.error("❌ Public view: Error fetching carousel:", error);
    }
  };

  const fetchShops = async (isBackground = false, preloaded?: Awaited<ReturnType<typeof loadStorefronts>>) => {
    if (!isBackground) setLoadingShops(true);
    const res = preloaded ?? (await loadStorefronts());
    if (res.success && res.data) {
      setShops(res.data);
      spaCache.set("public_shops", res.data);

      // Aggregate some featured products for the landing page
      const featured = res.data.flatMap((shop: any) =>
        (shop.products || []).map((p: any) => ({
          ...p,
          shopName: shop.shop_name,
          shopId: shop.id,
        })),
      );
      const randomFeatured = featured.sort(() => 0.5 - Math.random()).slice(0, 8);
      setAllFeaturedProducts(randomFeatured);
      spaCache.set("public_featured_products", randomFeatured);
    }
    setLoadingShops(false);
  };

  const fetchSlots = async (isBackground = false, preloaded?: Awaited<ReturnType<typeof getPublicAreaSlots>>) => {
    if (!isBackground) setLoadingSlots(true);
    const res = preloaded ?? (await getPublicAreaSlots());
    if (res.success && res.data) {
      setSlots(res.data);
      spaCache.set("public_slots", res.data);
    }
    setLoadingSlots(false);
  };

  // Live: a unit someone just reserved flips to Pending here without a reload.
  useLiveSlots(
    (patch) =>
      setSlots((prev) => {
        const next = mergeSlotPatch(prev as any, patch) as any;
        if (next !== prev) spaCache.set("public_slots", next);
        return next;
      }),
    () => fetchSlots(true),
  );

  const filteredShops = shops.filter((shop) => {
    const matchesSearch =
      shop.shop_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      shop.unit_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      shop.description?.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesCategory = shopMatchesCategory((shop as any).category, selectedCategory);

    return matchesSearch && matchesCategory;
  });

  const filteredSlots = slots.filter((slot) => {
    // If user types "event", "space", or "slot", show all available slots
    const isGenericSpaceSearch = ["event", "space", "slot", "available"].some(
      (term) => searchQuery.toLowerCase().includes(term),
    );

    const matchesSearch =
      slot.unit_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      isGenericSpaceSearch;

    // Show both Available and Reserved slots per user request
    return (
      matchesSearch &&
      (slot.status === "AVAILABLE" || slot.status === "RESERVED")
    );
  });

  const handleSearchClick = () => {
    const isSpaceSearch = ["event", "space", "slot", "available"].some((term) =>
      searchQuery.toLowerCase().includes(term),
    );

    if (isSpaceSearch && filteredSlots.length > 0) {
      document
        .getElementById("availability")
        ?.scrollIntoView({ behavior: "smooth" });
    } else {
      document
        .getElementById("directory")
        ?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleLoadMore = () => setVisibleCount((prev) => prev + 3);

  const handleLoadMoreSlots = () => setVisibleSlotsCount((prev) => prev + 4);

  const visibleShopsArray = filteredShops.slice(0, visibleCount);
  const hasMore = visibleCount < filteredShops.length;

  const visibleSlotsArray = filteredSlots.slice(0, visibleSlotsCount);
  const hasMoreSlots = visibleSlotsCount < filteredSlots.length;

  // Location section: same contact data and directions link the page already used.
  const contactAddress =
    config?.contactAddress || "Crossing Villanueva, Misamis Oriental, 9002, Philippines";
  const contactEmail = config?.contactEmail || config?.footerEmail || "";
  const directionsHref = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    config?.contactAddress || config?.footerAddress || "Sophie Red Mall Villanueva Misamis Oriental",
  )}`;

  return (
    <div
      className={clsx(
        "min-h-screen",
        "bg-kumo-recessed",
        "dark:bg-black",
        "font-sans",
        "selection:bg-primary",
        "selection:text-white",
        "overflow-x-hidden",
      )}
    >
      <Navbar config={config} />

      {/* High Impact Hero Carousel */}
      {/* High Impact Hero Carousel with Search */}
      <section className={clsx("w-full", "relative", "bg-black", "pt-20", "hero-enter")}>
        {/* The banner headline changes with each slide; this is the page's fixed main heading. */}
        <h1 className="sr-only">SR Mall: shops, dining and spaces in Jasaan</h1>
        <AdBanner
          ads={ads}
          tenantPromos={tenantPromos}
          extraItems={carouselItems}
          loaded={adsLoaded}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          handleSearchClick={handleSearchClick}
          shops={shops}
          allFeaturedProducts={allFeaturedProducts}
          setSelectedProduct={setSelectedProduct}
        />
      </section>

      {/* Shop names and promos drifting across the page */}
      <ShopsMarquee shops={shops} promos={tenantPromos} />

      {/* Sales and promos running now (all of them on /sales) */}
      <SalesAndPromos shops={shops} promos={tenantPromos} />

      {/* Best rated shops (hidden until enough shops have reviews) */}
      <TopRatedShops shops={shops} quotes={topQuotes} />

      {/* About the mall */}
      <AboutMall
        config={config}
        shopCount={shops.length}
        spacesForRent={slots.filter((sl) => sl.status === "AVAILABLE").length}
      />

      {/* Upcoming Events Slider */}
      <UpcomingEventsSlider />

      {/* Featured Products Showcase */}
      {allFeaturedProducts.length > 0 && (
        <section
          id="featured-products"
          className={clsx(
            "screen-section",
            "py-12 sm:py-24 lg:py-32",
            "bg-kumo-base",
            "",
            "border-y",
            "border-kumo-line",
            "",
            "relative",
            "overflow-hidden",
          )}
        >
          <Reveal>

          <div
            className={clsx("max-w-7xl", "mx-auto", "px-4", "relative", "z-10")}
          >
            {/* Section header, left-aligned on mobile, side-by-side on sm+ */}
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 sm:gap-8 mb-10 sm:mb-16 text-left">
              <div className="space-y-3">
                <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold text-kumo-default tracking-tight leading-[1.05]">
                  <SectionTitleLines
                    text={config?.productsTitle || "Featured\nProducts."}
                    accentClass="text-kumo-subtle"
                    breakClassName="hidden sm:block"
                  />
                </h2>
              </div>
              <div className="flex flex-col items-start sm:items-end gap-3">
                <p className="max-w-xs text-sm text-kumo-subtle font-medium leading-relaxed sm:text-right">
                  {config?.productsDescription ||
                    "Items sold by the shops at SR Mall."}
                </p>
                <Link
                  href="/products"
                  onClick={() => sessionStorage.setItem("scroll_to_featured", "true")}
                  className="group inline-flex items-center gap-2 text-sm font-semibold text-primary hover:text-primary-hover"
                >
                  View All Products
                  <ArrowRight
                    size={14}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </Link>
              </div>
            </div>

            <div className="relative group/products">
              <div
                ref={productsCarouselRef}
                onScroll={handleProductsScroll}
                className={clsx(
                  "flex sm:grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-6 overflow-x-auto sm:overflow-x-visible snap-x snap-mandatory no-scrollbar pb-4 pt-4 px-4 sm:px-0",
                  "cursor-grab active:cursor-grabbing",
                )}
              >
                {allFeaturedProducts.map((product, idx) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onClick={setSelectedProduct}
                    className="w-[62%] sm:w-full shrink-0 snap-center"
                  />
                ))}

                <SeeAllCard
                  href="/products"
                  onClick={() => sessionStorage.setItem("scroll_to_featured", "true")}
                  title="View all products"
                  detail="Browse everything the shops sell"
                  className="w-[62%] shrink-0 snap-center sm:w-full"
                />
              </div>
            </div>
          </div>
          </Reveal>
        </section>
      )}

      <section className="screen-section relative overflow-hidden py-14 sm:py-20 lg:py-28 bg-kumo-recessed border-y border-kumo-line">
        <Reveal>

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 items-center gap-10 lg:gap-14">
          {/* Copy */}
          <div className="lg:col-span-5 space-y-6 sm:space-y-7">
            <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold text-kumo-default tracking-tight leading-[1.05]">
              {config?.videoTitle || "See SR Mall."}
            </h2>
            <span aria-hidden className="block w-16 h-1 rounded-full bg-primary" />

            <p className="text-kumo-subtle font-medium text-base sm:text-lg leading-relaxed max-w-xl">
              {config?.videoDescription ||
                "Watch a short video of the shops and dining at SR Mall."}
            </p>

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                suppressHydrationWarning
                onClick={() => setIsVideoModalOpen(true)}
                className="group inline-flex items-center justify-center gap-3 pl-2 pr-6 py-2 rounded-xl bg-primary text-white font-bold text-sm sm:text-base shadow-xl shadow-primary/25 hover:bg-primary/90 active:scale-95 transition-all"
              >
                <span className="w-10 h-10 rounded-lg bg-white/15 flex items-center justify-center group-hover:bg-white/25 transition-colors">
                  <Play size={16} className="fill-current translate-x-px" />
                </span>
                Watch Full Campaign
              </button>
              <a
                href="#directory"
                className="group inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-kumo-line text-kumo-default font-bold text-sm sm:text-base hover:border-primary hover:text-primary transition-colors"
              >
                {config?.videoCtaLabel || "Explore the shops"}
                <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
              </a>
            </div>
          </div>

          {/* Video */}
          <div className="lg:col-span-7">
            {tiktok ? (
              <div className="rounded-2xl border border-kumo-line bg-white/60 p-1.5 shadow-2xl shadow-black/10 sm:p-2 dark:bg-white/4 dark:shadow-black/50">
                {/* TikTok videos are tall, so phones get a taller box. */}
                <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-black sm:aspect-video">
                  {!isVideoModalOpen && <TikTokPlayer id={tiktok} title={config?.videoTitle || "SR Mall video"} />}
                </div>
              </div>
            ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => setIsVideoModalOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setIsVideoModalOpen(true);
                }
              }}
              aria-label="Play the full campaign video"
              className="group relative block w-full text-left cursor-pointer rounded-2xl sm:rounded-2xl p-1.5 sm:p-2 bg-white/60 dark:bg-white/4 border border-kumo-line shadow-2xl shadow-black/10 dark:shadow-black/50 focus:outline-hidden focus-visible:ring-4 focus-visible:ring-primary/30"
            >
              <div className="relative aspect-video overflow-hidden rounded-2xl sm:rounded-2xl bg-black">
                <video
                  ref={campaignVideoRef}
                  src={optimizedVideo(config?.featuredVideoUrl || "/vid/Download.mp4")}
                  // A still of the first frame; without one the box is black until it plays.
                  poster={videoPoster(config?.featuredVideoUrl)}
                  className="w-full h-full object-cover scale-[1.01] group-hover:scale-105 transition-transform duration-1200 ease-out"
                  preload={videoPoster(config?.featuredVideoUrl) ? "none" : "metadata"}
                  loop
                  muted
                  playsInline
                />

                {/* Readability gradient */}
                <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/10 to-black/20" />

                {/* Centre play button */}
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="relative flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/15 backdrop-blur-md border border-white/30 group-hover:scale-110 transition-transform duration-500">
                    <span className="absolute inset-0 rounded-full bg-white/20 animate-ping [animation-duration:2.5s]" />
                    <span className="relative flex items-center justify-center w-11 h-11 sm:w-14 sm:h-14 rounded-full bg-primary text-white shadow-lg">
                      <Play size={20} className="fill-current translate-x-[2px]" />
                    </span>
                  </span>
                </span>

                {/* Caption */}
                <div className="absolute inset-x-0 bottom-0 p-4 sm:p-7 flex items-end justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-base sm:text-xl font-semibold text-white tracking-tight truncate">
                      {config?.featuredVideoTitle || "SR Mall video"}
                    </p>
                  </div>
                  {/* Sound on / off (the centre button plays the full video) */}
                  <button
                    type="button"
                    onClick={toggleCampaignSound}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-pressed={!campaignMuted}
                    aria-label={campaignMuted ? "Turn sound on" : "Turn sound off"}
                    title={campaignMuted ? "Turn sound on" : "Turn sound off"}
                    className="relative z-20 shrink-0 inline-flex items-center gap-1.5 h-9 sm:h-10 pl-2.5 pr-3.5 rounded-full bg-white text-slate-900 hover:bg-primary hover:text-white shadow-lg transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    {campaignMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                    <span className="text-xs font-semibold">
                      {campaignMuted ? "Sound off" : "Sound on"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
            )}
          </div>
        </div>
        </Reveal>
      </section>

      {/* Shop Directory Section */}
      <section
        id="directory"
        className={clsx(
          "screen-section",
          "py-16 sm:py-20 lg:py-24 bg-kumo-recessed",
        )}
      >
        <Reveal>
        <div className={clsx("max-w-7xl mx-auto px-4 sm:px-6 lg:px-8")}>
          {/* Section Header */}
          <div className={clsx("relative", "mb-16", "sm:mb-20")}>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8">
              <div className="max-w-2xl">
                <h2
                  className={clsx(
                    "text-3xl",
                    "sm:text-4xl",
                    "lg:text-5xl",
                    "font-display", "font-semibold", "text-kumo-default", "", "tracking-tight", "leading-[1.05]",
                    "mb-6",
                    "sm:mb-8",
                  )}
                >
                  <SectionTitleLines
                    text={config?.directoryTitle || "Mall\nDirectory."}
                    accentClass="text-kumo-subtle"
                  />
                </h2>
                <p
                  className={clsx(
                    "text-sm",
                    "sm:text-lg",
                    "text-kumo-subtle",
                    "",
                    "font-medium",
                    "leading-relaxed",
                    "max-w-xl",
                  )}
                >
                  {config?.directoryDescription ||
                    "Find the shops and places to eat at SR Mall."}
                </p>
              </div>

              {/* In-Section Search Input */}
              <div className="w-full lg:w-96 flex flex-col items-start lg:items-end gap-4">
                <Link
                  href="/tenant-directory"
                  className="group inline-flex items-center gap-2 text-sm font-semibold text-primary hover:text-primary-hover"
                >
                  View All Tenant Directory
                  <ArrowRight
                    size={14}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </Link>
                <div className="relative group w-full">
                  <Search
                    size={20}
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-kumo-subtle group-focus-within:text-primary transition-colors"
                  />
                  <input suppressHydrationWarning
                    type="text"
                    aria-label="Search stores, brands, or unit IDs"
                    placeholder="Search shops or unit numbers"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-12 w-full rounded-xl border border-kumo-line bg-kumo-base pl-12 pr-4 text-base text-kumo-default placeholder:text-kumo-subtle outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
                  />

                  {/* Predictive Search Panel */}
                  {searchQuery && (
                    <div className="absolute top-full left-0 w-full mt-2 sm:mt-3 bg-kumo-base border border-kumo-line rounded-2xl sm:rounded-2xl shadow-2xl z-100 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-300">
                      <div className="p-3 sm:p-4 border-b border-kumo-line flex justify-between items-center">
                        <span className="text-xs font-semibold text-kumo-subtle">
                          Matching shops
                        </span>
                        <button suppressHydrationWarning onClick={() => setSearchQuery("")} className="text-kumo-subtle hover:text-kumo-default transition-colors">
                          <X size={14} />
                        </button>
                      </div>
                      <div className="max-h-60 sm:max-h-80 overflow-y-auto no-scrollbar">
                        {shops
                          .filter((s) =>
                            s.shop_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            s.unit_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            (s.description || "").toLowerCase().includes(searchQuery.toLowerCase())
                          )
                          .slice(0, 5)
                          .map((s) => (
                            <Link
                              key={s.id}
                              href={`/shop/${s.id}`}
                              className="w-full p-3 sm:p-4 flex items-center gap-3 sm:gap-4 hover:bg-kumo-tint transition-colors border-b border-kumo-line last:border-0 text-left group/item"
                            >
                              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl bg-kumo-recessed overflow-hidden shrink-0 border border-kumo-line">
                                {realPicture(s.logo_url) ? (
                                  <img loading="lazy" decoding="async"
                                    src={optimizedImage(s.logo_url, 160)}
                                    className="w-full h-full object-cover group-hover/item:scale-110 transition-transform"
                                    alt=""
                                  />
                                ) : (
                                  <span aria-hidden className="flex h-full w-full items-center justify-center text-sm font-semibold text-kumo-subtle">
                                    {s.shop_name.trim().charAt(0).toUpperCase() || "?"}
                                  </span>
                                )}
                              </div>
                              <div className="flex-1">
                                <p className="text-xs font-semibold text-kumo-default line-clamp-1">
                                  {s.shop_name}
                                </p>
                                <p className="text-xs font-bold text-kumo-subtle">
                                  {hasAssignedUnit(s.unit_id)
                                    ? [`Unit ${s.unit_id}`, floorLabel((s as any).floor)].filter(Boolean).join(", ")
                                    : "Unit to be assigned"}
                                </p>
                              </div>
                              <Navigation
                                size={12}
                                className="text-kumo-subtle group-hover/item:text-primary transition-colors sm:size-[14px]"
                              />
                            </Link>
                          ))}
                        {shops.filter((s) =>
                          s.shop_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          s.unit_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (s.description || "").toLowerCase().includes(searchQuery.toLowerCase())
                        ).length === 0 && (
                            <div className="p-6 sm:p-8 text-center text-kumo-subtle">
                              <Search size={24} className="mx-auto mb-2 opacity-20" />
                              <p className="text-xs font-bold">
                                No matching shops found
                              </p>
                            </div>
                          )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Category filter */}
          <div className="no-scrollbar relative mb-8 flex touch-pan-x items-center gap-2 overflow-x-auto pb-1 sm:mb-10 sm:flex-wrap">
            {[
              { id: "All Categories", label: "All", icon: <ShoppingBag size={16} /> },
              { id: "food", label: "Food & Drinks", icon: <Coffee size={16} /> },
              { id: "fashion", label: "Fashion", icon: <Shirt size={16} /> },
              { id: "tech", label: "Electronics & Tech", icon: <Zap size={16} /> },
              { id: "beauty", label: "Health & Beauty", icon: <Sparkles size={16} /> },
              { id: "services", label: "Services", icon: <Tag size={16} /> },
              { id: "other", label: "Other", icon: <ShoppingBag size={16} /> },
            ].map((cat) => (
              <button suppressHydrationWarning
                type="button"
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                aria-pressed={selectedCategory === cat.id}
                className={clsx(
                  "flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border px-4 text-sm font-medium transition-colors",
                  selectedCategory === cat.id
                    ? "border-primary bg-primary text-white"
                    : "border-kumo-line bg-kumo-base text-kumo-default hover:border-primary hover:text-primary",
                )}
              >
                {cat.icon}
                {cat.label}
              </button>
            ))}
          </div>

          <div className="relative group/carousel">
            {/* Carousel Container */}
            <div
              id="directory-carousel"
              className="flex gap-4 overflow-x-auto px-1 pb-8 scroll-smooth no-scrollbar snap-x snap-mandatory sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-x-visible sm:px-0 xl:grid-cols-3"
            >
              {loadingShops ? (
                <div
                  className={clsx(
                    "w-full shrink-0",
                    "py-20",
                    "text-center",
                    "space-y-4",
                    "snap-center",
                  )}
                >
                  <Loader2
                    size={40}
                    className={clsx("animate-spin", "text-primary", "mx-auto")}
                  />
                  <p
                    className={clsx(
                      "text-sm",
                      "font-bold",
                      "text-kumo-subtle",


                    )}
                  >
                    Loading shops...
                  </p>
                </div>
              ) : visibleShopsArray.length > 0 ? (
                <>
                  {visibleShopsArray.map((shop, index) => (
                    <div
                      key={shop.id}
                      className="w-[85%] sm:w-full shrink-0 snap-center animate-fade-in-up"
                      style={{ animationDelay: `${index * 50}ms` }}
                    >
                      <ShopCard
                        shop={shop}
                        onMessage={(name) => {
                          setChatInitialShopName(name);
                          setChatRecipient("shop");
                          setIsChatOpen(true);
                        }}
                      />
                    </div>
                  ))}

                  <SeeAllCard
                    href="/tenant-directory"
                    title="View all shops"
                    detail={`${shops.length} ${shops.length === 1 ? "shop" : "shops"} in the directory`}
                    className="w-[85%] shrink-0 snap-center sm:w-full"
                  />
                </>
              ) : (
                <div
                  className={clsx(
                    "w-full shrink-0 snap-center",
                    "py-20",
                    "text-center",
                    "bg-kumo-recessed",
                    "",
                    "rounded-2xl",
                    "border",
                    "border-dashed",
                    "border-kumo-line",
                    "",
                  )}
                >
                  <p
                    className={clsx(
                      "text-kumo-subtle",
                      "font-bold",


                      "text-sm",
                    )}
                  >
                    No shops match your search.
                  </p>
                </div>
              )}
            </div>

            {/* Pagination Dots */}
            {!loadingShops && visibleShopsArray.length > 1 && (
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex sm:hidden gap-3">
                {visibleShopsArray.slice(0, 10).map((_, idx) => (
                  <div
                    key={idx}
                    className="w-2 h-2 rounded-full bg-kumo-line transition-all"
                  ></div>
                ))}
              </div>
            )}
          </div>

          {hasMore && (
            <div className={clsx("mt-12 sm:mt-16 text-center")}>
              <button suppressHydrationWarning
                type="button"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-6 text-sm font-semibold text-kumo-default transition-colors hover:border-primary hover:text-primary disabled:opacity-70"
              >
                {isLoadingMore && <Loader2 size={16} className="animate-spin" />}
                {isLoadingMore ? "Loading..." : "Load More"}
              </button>
            </div>
          )}
        </div>
        </Reveal>
      </section>

      {/* Available Spaces Section */}
      <section
        id="availability"
        className={clsx(
          "screen-section",
          "py-24 sm:py-28",
          "bg-kumo-base",
          "relative",
          "overflow-hidden",
        )}
      >
        <Reveal>

        <div
          className={clsx(
            "max-w-7xl",
            "mx-auto",
            "px-4",
            "sm:px-6",
            "lg:px-8",
            "relative",
            "z-10",
          )}
        >
          {/* Section Header */}
          <div
            className={clsx(
              "flex",
              "flex-col",
              "lg:flex-row",
              "items-start",
              "lg:items-end",
              "justify-between",
              "gap-8",
              "mb-12",
              "sm:mb-20",
            )}
          >
            <div className="max-w-2xl space-y-6">
              <h2
                className={clsx(
                  "text-3xl",
                  "sm:text-4xl",
                  "lg:text-5xl",
                  "font-display", "font-semibold", "text-kumo-default", "", "tracking-tight", "leading-[1.05]",
                )}
              >
                <SectionTitleLines
                  text={config?.spacesTitle || "Available\nSpaces."}
                  accentClass="text-kumo-subtle"
                />
              </h2>
              <p
                className={clsx(
                  "text-sm",
                  "sm:text-lg",
                  "text-kumo-subtle",
                  "",
                  "font-medium",
                  "max-w-xl",
                  "leading-relaxed",
                )}
              >
                {config?.spacesDescription ||
                  "Units you can rent at SR Mall. See the size and monthly rent, then open one to ask about it."}
              </p>
            </div>

            <div className="flex flex-col items-start lg:items-end gap-4 w-full lg:w-auto">
              <Link
                href="/available-spaces"
                className="group inline-flex items-center gap-2 text-sm font-semibold text-primary hover:text-primary-hover"
              >
                View All Spaces
                <ArrowRight
                  size={14}
                  className="group-hover:translate-x-1 transition-transform"
                />
              </Link>
              <button suppressHydrationWarning
                type="button"
                className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-white transition-colors hover:bg-primary-hover sm:w-auto"
                onClick={() => {
                  setChatInitialShopName("Leasing Inquiry");
                  setChatRecipient("admin");
                  setChatInquirySlotId(null);
                  setIsChatOpen(true);
                }}
              >
                <MessageCircle size={18} />
                Talk to Leasing Agent
              </button>
            </div>
          </div>

          <div className="relative group/carousel-spaces">
            {/* Carousel Container */}
            <div
              id="spaces-carousel"
              className="flex gap-4 overflow-x-auto px-1 pb-8 scroll-smooth no-scrollbar snap-x snap-mandatory sm:grid sm:grid-cols-2 sm:gap-6 sm:overflow-x-visible sm:px-0 xl:grid-cols-3"
            >
              {loadingSlots ? (
                <div
                  className={clsx(
                    "w-full shrink-0 snap-center",
                    "py-20",
                    "text-center",
                    "space-y-6",
                  )}
                >
                  <div className="relative w-16 h-16 mx-auto">
                    <div className="absolute inset-0 border-4 border-primary/20 rounded-full"></div>
                    <div className="absolute inset-0 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
                  </div>
                  <p
                    className={clsx(
                      "text-xs",
                      "font-semibold",


                      "text-kumo-subtle",
                    )}
                  >
                    Loading spaces...
                  </p>
                </div>
              ) : visibleSlotsArray.length > 0 ? (
                visibleSlotsArray.map((slot, idx) => (
                  <div
                    key={slot.id}
                    className="w-[85%] shrink-0 snap-center animate-fade-in-up sm:w-full"
                    style={{ animationDelay: `${idx * 50}ms` }}
                  >
                    <SpaceCard
                      slot={slot}
                      viewerId={user?.id}
                      onOpen={() =>
                        slotAccess(slot as any, user?.id).open
                          ? setSelectedSlot(slot)
                          : toast.info(
                            slot.status === "RESERVED"
                              ? `Unit ${slot.unit_id} is pending: another customer reserved it first. It's released automatically if it isn't confirmed within 2 days.`
                              : `Unit ${slot.unit_id} is already occupied.`,
                          )
                      }
                    />
                  </div>
                ))
              ) : (
                <div
                  className={clsx(
                    "w-full shrink-0 snap-center",
                    "py-20",
                    "text-center",
                    "bg-kumo-recessed",
                    "",
                    "border-2",
                    "border-dashed",
                    "border-kumo-line",
                    "",
                    "rounded-2xl",
                  )}
                >
                  <p
                    className={clsx(
                      "text-sm",
                      "font-bold",
                      "text-kumo-subtle",


                    )}
                  >
                    No spaces currently available for lease.
                  </p>
                </div>
              )}

              {!loadingSlots && (
                <SeeAllCard
                  href="/available-spaces"
                  title="View all spaces"
                  detail="See every unit you can rent"
                  className="w-[85%] shrink-0 snap-center sm:w-full"
                />
              )}
            </div>

            {/* Pagination Dots */}
            {!loadingSlots && visibleSlotsArray.length > 1 && (
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex sm:hidden gap-3">
                {visibleSlotsArray.slice(0, 10).map((_, idx) => (
                  <div
                    key={idx}
                    className="w-2 h-2 rounded-full bg-kumo-line transition-all"
                  ></div>
                ))}
              </div>
            )}
          </div>

          {hasMoreSlots && (
            <div className={clsx("mt-10 sm:mt-12 text-center")}>
              <button suppressHydrationWarning
                type="button"
                onClick={handleLoadMoreSlots}
                disabled={isLoadingMoreSlots}
                className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-6 text-sm font-semibold text-kumo-default transition-colors hover:border-primary hover:text-primary disabled:opacity-70"
              >
                {isLoadingMoreSlots && <Loader2 size={16} className="animate-spin" />}
                {isLoadingMoreSlots ? "Loading..." : "Load More Spaces"}
              </button>
            </div>
          )}
        </div>
        </Reveal>
      </section>

      {/* Space Detail Modal */}
      {selectedSlot && (
        <SpaceDetailModal
          slot={(slots.find((s) => s.id === selectedSlot.id) || selectedSlot) as any}
          onClose={() => setSelectedSlot(null)}
          onLoginRequired={() => setIsLoginModalOpen(true)}
          onInquire={(unitId) => {
            setChatInitialShopName(`Leasing Inquiry for Unit ${unitId}`);
            setChatRecipient("admin");
            setChatInquirySlotId(unitId);
            setIsChatOpen(true);
            setSelectedSlot(null);
          }}
        />
      )}

      {isLoginModalOpen && <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />}

      {/* Venue Booking / Event Inquiry Section */}
      <section
        id="event-inquiry"
        className="screen-section relative overflow-hidden bg-kumo-recessed"
      >
        <EventInquiryForm
          isAuthenticated={isAuthenticated}
          user={user}
          eyebrow={config?.venueEyebrow}
          title={config?.venueTitle}
          description={config?.venueDescription}
          imageUrl={config?.venueImageUrl}
          imageAlt={config?.venueImageAlt}
        />
      </section>

      {/* Gated Feedback & Communication */}
      <FeedbackSection
        isAuthenticated={isAuthenticated}
        title={config?.reviewsTitle}
        description={config?.reviewsDescription}
      />

      {/* Location Section */}
      <section
        id="location"
        className={clsx(
          "screen-section",
          "scroll-mt-20",
          "bg-kumo-recessed",
          "",
          "py-16",
          "sm:py-24",
          "lg:py-28",
        )}
      >
        <Reveal>
        <div className={clsx("max-w-7xl", "mx-auto", "px-4", "sm:px-6", "lg:px-10")}>
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-semibold leading-[1.05] tracking-tight text-kumo-default sm:text-4xl lg:text-5xl">
              <span className="whitespace-pre-line">
                {config?.locationTitle || "Find us\nin Jasaan."}
              </span>
            </h2>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-kumo-subtle">
              {config?.contactDescription ||
                "On the national highway in Brgy. Luz Banzon, Jasaan. Easy to reach from Cagayan de Oro and the towns of Misamis Oriental."}
            </p>
          </div>

          <div className="mt-10 grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:gap-5 lg:gap-6">
            {/* SR Mall map: every floor on the satellite view */}
            <div className="flex flex-col gap-4">
              <MallMapGlance className="flex-1" mapClassName="min-h-80 flex-1 sm:min-h-96" />
              <Link
                href="/available-spaces?view=map"
                className="group inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-6 text-sm font-semibold text-kumo-default shadow-xs transition-all hover:border-primary hover:text-primary active:scale-[0.99]"
              >
                <MapIcon size={16} aria-hidden />
                Explore every floor on the full map
                <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" aria-hidden />
              </Link>
            </div>

            {/* Mall photo, contact card and directions */}
            <div className="flex flex-col gap-4">
              <div className="relative aspect-16/10 overflow-hidden rounded-2xl border border-kumo-line shadow-[0_18px_40px_-32px_rgba(33,25,27,0.4)]">
                {/* Existing SR Mall building photo. */}
                <img
                  src="/images/mall/facade.webp"
                  alt="The Sophie Red Mall entrance"
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/30 via-transparent to-transparent" />
              </div>

              <div className="overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-xs">
                <div className="flex items-start gap-3 border-b border-kumo-line p-4">
                  <MapPin
                    size={20}
                    strokeWidth={1.8}
                    className="mt-0.5 shrink-0 text-primary"
                    aria-hidden
                  />
                  <p className="text-sm font-medium leading-relaxed text-kumo-default sm:text-sm">
                    {contactAddress}
                  </p>
                </div>
                {contactEmail && (
                  <div className="flex items-start gap-3 p-4">
                    <Mail
                      size={20}
                      strokeWidth={1.8}
                      className="mt-0.5 shrink-0 text-primary"
                      aria-hidden
                    />
                    <a
                      href={`mailto:${contactEmail}`}
                      className="break-all text-sm font-medium leading-relaxed text-kumo-default transition-colors hover:text-primary sm:text-sm"
                    >
                      {contactEmail}
                    </a>
                  </div>
                )}
              </div>

              <a
                href={directionsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgba(197,29,48,0.7)] transition-all hover:bg-primary-hover hover:shadow-[0_14px_30px_-12px_rgba(197,29,48,0.75)] active:scale-[0.99]"
              >
                <Navigation size={16} aria-hidden />
                Get directions
              </a>
            </div>
          </div>
        </div>
        </Reveal>
      </section>



      {/* Floating Action Button for Chat - Available for all, but gated inside */}
      <button suppressHydrationWarning
        onClick={() => {
          if (isChatOpen) {
            setIsChatOpen(false);
            setChatRecipient(null);
            setChatInitialShopName(null);
          } else {
            setChatRecipient(null);
            setChatInitialShopName(null);
            setIsChatOpen(true);
          }
        }}
        aria-label={isChatOpen ? "Close messages" : unreadMessages > 0 ? `Messages, ${unreadMessages} unread` : "Messages"}
        className={`fixed bottom-4 right-4 sm:bottom-10 sm:right-10 w-14 h-14 sm:w-20 sm:h-20 bg-primary text-white rounded-full flex items-center justify-center shadow-2xl shadow-primary/40 hover:scale-110 active:scale-95 transition-all z-50 group ${isChatOpen ? "rotate-90" : ""}`}
      >
        {isChatOpen ? <X size={32} /> : <MessageCircle size={32} />}
        {!isChatOpen && unreadMessages > 0 && (
          <span
            className={clsx(
              "absolute",
              "-top-2",
              "-right-2",
              "bg-red-500",
              "text-white",
              "text-xs",
              "font-bold",
              unreadMessages > 0 ? "w-6 h-6 flex items-center justify-center text-xs" : "px-2 py-1",
              "rounded-full",
              "border-2",
              "border-white",
              "dark:border-black",
              unreadMessages > 0 && "animate-pulse"
            )}
          >
            {unreadMessages > 9 ? "9+" : unreadMessages}
          </span>
        )}
      </button>

      {isChatOpen && <ChatBox
        isOpen={isChatOpen}
        onClose={() => {
          setIsChatOpen(false);
          setChatRecipient(null);
          setChatInitialShopName(null);
        }}
        isAuthenticated={isAuthenticated}
        initialShopName={chatInitialShopName}
        initialRecipient={chatRecipient}
        inquirySlotId={chatInquirySlotId}
      />}

      {/* Video Modal */}
      {isVideoModalOpen && (
        <div
          className={clsx(
            "fixed",
            "inset-0",
            "z-50",
            "flex",
            "items-center",
            "justify-center",
            "bg-black/95",
            "backdrop-blur-md",
            "p-4",
          )}
        >
          <button suppressHydrationWarning
            onClick={() => setIsVideoModalOpen(false)}
            className={clsx(
              "absolute",
              "top-6",
              "right-6",
              "z-50",
              "p-3",
              "bg-white/10",
              "hover:bg-white/20",
              "text-white",
              "rounded-full",
              "transition-all",
            )}
          >
            <X size={24} />
          </button>
          <div
            className={clsx(
              "w-full",
              tiktok ? "h-[85vh] max-w-md" : "max-w-5xl aspect-video",
              "bg-black",
              "rounded-2xl",
              "overflow-hidden",
              "shadow-2xl",
              "border",
              "border-white/10",
              "relative",
            )}
          >
            {tiktok ? (
              <TikTokPlayer id={tiktok} autoplay title={config?.videoTitle || "SR Mall video"} />
            ) : (
              <video
                src={config?.featuredVideoUrl || "/vid/Download.mp4"}
                className={clsx("w-full", "h-full", "object-contain")}
                controls
                autoPlay
                playsInline
              />
            )}
          </div>
        </div>
      )}



      <Footer config={config} />
    </div>
  );
}
