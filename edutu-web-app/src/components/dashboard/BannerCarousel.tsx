import { useTranslation } from "react-i18next";
import React, { useEffect, useState } from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

export type BannerAd = {
  image: string;
  url: string;
  alt: string;
  eyebrow?: string;
  title: string;
  subtitle: string;
  cta?: string;
  store?: "android" | "ios";
};

export const DEFAULT_BANNERS: BannerAd[] = [
  {
    store: "android",
    image: "/edutu-logo-mark-small.webp",
    alt: "",
    title: "Edutu is now on Google Play",
    subtitle: "Get the Android app",
    url: "https://play.google.com/store/apps/details?id=com.edutu.com",
  },
  {
    store: "ios",
    image: "/edutu-logo-mark-small.webp",
    alt: "",
    title: "Coming soon to the App Store",
    subtitle: "Edutu for iPhone.",
    url: "",
  },
];

export const BannerCarousel = React.memo(function BannerCarousel({
  banners,
  mobileHeight,
  fillDesktopHeight = false,
}: {
  banners: BannerAd[];
  mobileHeight?: string;
  /** Stretch the dashboard promo to the paired priority card's row height. */
  fillDesktopHeight?: boolean;
}) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    setCurrent((previous) => (previous < banners.length ? previous : 0));
  }, [banners.length]);

  useEffect(() => {
    if (banners.length <= 1 || isPaused || reduceMotion) return;
    const timer = setInterval(() => {
      setCurrent((previous) => (previous + 1) % banners.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [banners.length, isPaused, reduceMotion]);

  useEffect(() => {
    // Fetch the upcoming slide ahead of the rotation so it never flashes in.
    if (banners.length <= 1) return;
    const next = new Image();
    next.src = banners[(current + 1) % banners.length].image;
  }, [banners, current]);

  if (banners.length === 0) return null;

  const activeBanner = banners[current] ?? banners[0];
  const title = activeBanner.store
    ? t("dashboard.promo." + activeBanner.store, { defaultValue: activeBanner.title }) : activeBanner.title;
  const detail = activeBanner.store
    ? t("dashboard.promo." + activeBanner.store + "Detail", { defaultValue: activeBanner.subtitle }) : activeBanner.subtitle;
  const safeUrl = (() => {
    const value = activeBanner.url?.trim();
    if (!value || value.startsWith("//") || value.includes("\\")) return "";
    if (value.startsWith("/") && !value.startsWith("/\\")) return value;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password
        ? value
        : "";
    } catch {
      return "";
    }
  })();
  const isExternal = safeUrl.startsWith("https://");
  const Slide = safeUrl ? motion.a : motion.div;

  return (
    <div
      className={`dashboard-banner group relative w-full overflow-hidden rounded-[18px] bg-surface ${fillDesktopHeight ? "h-full" : ""}`}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocus={() => setIsPaused(true)}
      onBlur={() => setIsPaused(false)}
      style={
        mobileHeight
          ? { height: mobileHeight, maxWidth: "800px", margin: "0 auto" }
          : {}
      }
    >
      <AnimatePresence initial={false} mode="wait">
        <Slide
          key={`${activeBanner.image}-${current}`}
          href={safeUrl || undefined}
          target={isExternal ? "_blank" : undefined}
          rel={isExternal ? "noopener noreferrer" : undefined}
          aria-label={safeUrl ? title : undefined}
          className={`dashboard-banner-slide relative block w-full overflow-hidden ${
            activeBanner.store ? `store-promotion store-promotion--${activeBanner.store}` : ""
          }`}
          style={
            mobileHeight
              ? { height: mobileHeight }
              : fillDesktopHeight
                ? { height: "100%" }
                : undefined
          }
          initial={reduceMotion ? false : { opacity: 0, scale: 1.015 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0, scale: 0.99 }}
          transition={{
            duration: reduceMotion ? 0 : 0.18,
            ease: [0.16, 1, 0.3, 1],
          }}
        >
          {activeBanner.store ? (
            <>
              <div className="store-promotion-copy">
                <span className="store-promotion-title">{title}</span>
                <span className="store-promotion-detail">
                  {detail}
                  {isExternal && <ArrowUpRight size={16} aria-hidden="true" />}
                </span>
              </div>
              <div className="store-promotion-phone" aria-hidden="true">
                <img src={activeBanner.image} alt="" width="72" height="72" />
              </div>
            </>
          ) : (
            <>
              <img
                src={activeBanner.image}
                alt={activeBanner.alt}
                className="absolute inset-0 h-full w-full object-cover"
                loading={current === 0 ? "eager" : "lazy"}
                decoding="async"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#06152f]/95 via-[#06152f]/65 to-[#06152f]/5" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-black/10" />
              <div className="dashboard-banner-content absolute inset-0 flex items-center px-5 py-4">
                <div className="dashboard-banner-copy text-left">
                  {activeBanner.eyebrow ? (
                    <span className="dashboard-banner-eyebrow text-[0.6rem] font-bold uppercase tracking-[0.2em] text-[#ffd166]">
                      {activeBanner.eyebrow}
                    </span>
                  ) : null}
                  <span className="dashboard-banner-title mt-1 block text-base font-bold leading-tight tracking-tight text-white drop-shadow-sm">
                    {title}
                  </span>
                  <span className="dashboard-banner-subtitle mt-1 block max-w-[32rem] text-[0.68rem] font-medium leading-relaxed text-white/80 drop-shadow-sm">
                    {detail}
                  </span>
                </div>
              </div>
            </>
          )}
        </Slide>
      </AnimatePresence>

      {banners.length > 1 ? (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setCurrent((index) => (index + 1) % banners.length);
            setIsPaused(false);
          }}
          className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-[#06152f]/65 text-white backdrop-blur-md transition hover:translate-x-0.5 hover:bg-[#06152f]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 sm:right-4 sm:h-11 sm:w-11"
          data-store={activeBanner.store}
          aria-label={t("dashboard.promo.next", { defaultValue: "Next promotion" })}
        >
          <ChevronRight size={20} strokeWidth={2.25} aria-hidden="true" />
        </button>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {t("dashboard.promo.position", { index: current + 1, total: banners.length, title })}
      </span>
    </div>
  );
});

export default BannerCarousel;
