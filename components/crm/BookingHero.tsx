"use client";

import { ViewTransition, useEffect, useState, type ReactNode } from "react";
import { coverQuery } from "@/lib/crm/carnet";
import {
  bookingCoverPlan,
  catalogCoverUrl,
  coverGeocodeQuery,
  type CoverBooking,
  type CoverPlaceItem,
} from "@/lib/crm/covers";
import { CoverPhoto } from "@/components/crm/CoverPhoto";

function PlaceName({
  label,
  plain,
  side = "full",
}: {
  label: string;
  plain: boolean;
  side?: "left" | "right" | "full";
}) {
  const anchor =
    side === "left"
      ? plain
        ? "items-start justify-start pl-[8%] pt-[14%] text-left"
        : "items-start justify-start pl-[14%] pt-[18%] text-left"
      : side === "right"
        ? plain
          ? "items-end justify-end pr-[8%] pb-[12%] text-right"
          : "items-end justify-end pr-[14%] pb-[22%] text-right"
        : "items-center justify-center text-center";
  const line = side === "right" ? "self-end" : side === "full" ? "self-center" : "";
  return (
    <div className={`absolute inset-0 flex bg-[var(--admin-navy)] ${anchor}`}>
      <div className={`flex flex-col gap-1 ${plain ? "max-w-[62%]" : "max-w-[42%]"}`}>
        <span className={`h-px w-6 bg-[var(--admin-gold)] ${line}`} aria-hidden />
        <p
          className={`line-clamp-3 font-display font-semibold leading-tight text-[#F6F1E7] ${
            plain ? "text-[10px]" : "text-sm sm:text-base"
          }`}
        >
          {label}
        </p>
        <span className={`h-px w-6 bg-[var(--admin-gold)]/80 ${line}`} aria-hidden />
      </div>
    </div>
  );
}

function CoverHalf({
  src,
  fallback,
  label,
  side,
  plain,
  priority,
  width,
  sizes,
}: {
  src: string;
  fallback: string | null;
  label: string;
  side: "left" | "right" | "full";
  plain: boolean;
  priority: boolean;
  width: number;
  sizes: string;
}) {
  const clip =
    side === "left"
      ? "[clip-path:polygon(0_0,100%_0,0_100%)]"
      : side === "right"
        ? "[clip-path:polygon(100%_0,100%_100%,0_100%)]"
        : "";
  return (
    <div className={`absolute inset-0 ${clip}`}>
      <PlaceName label={label} plain={plain} side={side} />
      <CoverPhoto
        src={src}
        fallbackSrc={fallback}
        alt={label}
        className="absolute inset-0 h-full w-full origin-center scale-110 object-cover object-center"
        priority={priority}
        width={width}
        sizes={sizes}
      />
    </div>
  );
}

export function BookingHero({
  booking,
  priority = false,
  list = false,
  resolvedSrc = null,
  width = 960,
  plain = false,
  className = "",
  frameClassName = "relative h-60 w-full sm:h-72",
  partage = null,
  items,
  places,
  countries,
  transitionName,
  children,
}: {
  booking: CoverBooking;
  width?: number;
  priority?: boolean;
  /** Liste : la page a déjà résolu la photo. Pas d’appel `/api/covers/match`. */
  list?: boolean;
  /** Photo catalogue quand le plan local est vide. `null` : rien à montrer. */
  resolvedSrc?: string | null;
  /** Vignette : photo seule, sans dégradé. */
  plain?: boolean;
  className?: string;
  frameClassName?: string;
  /** Lien public : la couverture importée passe par /api/files. */
  partage?: string | null;
  /** Cartes du séjour : deux villes → diagonale de leurs images. */
  items?: CoverPlaceItem[];
  places?: string[];
  /** Pays lus sur les cartes, quand la liste ne passe pas les cartes : repli d’une ville sans image. */
  countries?: string[];
  transitionName?: string;
  children?: ReactNode;
}) {
  const plan = bookingCoverPlan(booking, {
    items,
    places,
    countries,
    partage: partage || undefined,
  });
  const query = plan.mode === "none" ? coverGeocodeQuery(booking, { items, places }) : "";
  const [matched, setMatched] = useState<{ query: string; src: string | null } | null>(null);

  useEffect(() => {
    if (list || query.length < 2) return;
    const ctrl = new AbortController();
    let cancelled = false;
    fetch(`/api/covers/match?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { photo?: unknown } | null) => {
        if (cancelled) return;
        const photo = typeof data?.photo === "string" ? data.photo : "";
        setMatched({ query, src: photo ? catalogCoverUrl(photo) : null });
      })
      .catch(() => {
        if (!cancelled) setMatched({ query, src: null });
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [list, query]);

  const src =
    plan.mode === "none" ? (list ? resolvedSrc : matched?.query === query ? matched.src : null) : plan.src;
  const photoWidth = plain ? 96 : width;
  const photoSizes = plain ? "112px" : "(max-width: 768px) 100vw, 960px";
  const srcB = plan.mode === "split" ? plan.srcB : null;
  const fallback = plan.mode === "split" ? plan.fallback : plan.mode === "single" ? plan.fallback : null;
  const fallbackB = plan.mode === "split" ? plan.fallbackB : null;
  const place = coverQuery(booking.destination, booking.title);
  const label = place && place !== "voyage" ? place : booking.title || "Séjour";
  const labelB = plan.mode === "split" && plan.labelB ? plan.labelB : label;
  const labelA = plan.mode === "split" && plan.label ? plan.label : label;

  const frame = (
    <div className={`relative overflow-hidden bg-[var(--admin-navy)] text-white ${className}`}>
      <div className={plain ? "relative h-full w-full" : frameClassName}>
        {src ? (
          <CoverHalf
            src={src}
            fallback={fallback}
            label={labelA}
            side={srcB ? "left" : "full"}
            plain={plain}
            priority={priority}
            width={photoWidth}
            sizes={photoSizes}
          />
        ) : (
          <PlaceName label={label} plain={plain} />
        )}
        {srcB ? (
          <CoverHalf
            src={srcB}
            fallback={fallbackB}
            label={labelB}
            side="right"
            plain={plain}
            priority={priority}
            width={photoWidth}
            sizes={photoSizes}
          />
        ) : null}
        {plain ? null : (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[var(--admin-navy)] via-[var(--admin-navy)]/35 to-transparent" />
        )}
        {children ? <div className="absolute inset-0">{children}</div> : null}
      </div>
    </div>
  );

  if (!transitionName) return frame;

  return (
    <ViewTransition name={transitionName} share="account-morph" default="none">
      {frame}
    </ViewTransition>
  );
}
