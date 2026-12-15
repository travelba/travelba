"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hotelContact, withoutHotelRoster } from "@/lib/crm/hotel-contact";
import { hotelPopupMedia } from "@/lib/crm/hotel-popup";
import type { CrmBookingItem } from "@/lib/crm/types";
import { Icon } from "@/components/crm/icons";
import { appleMapsHref } from "@/lib/crm/native-portal";
import { useIosNativeApp } from "@/lib/native/use-ios-app";

function personLabel(person: { type: string; first_name: string; last_name: string }) {
  const name = [person.first_name, person.last_name].filter(Boolean).join(" ");
  return [person.type, name].filter(Boolean).join(" · ");
}

export function HotelContactButton({
  item,
  roster = true,
  trailingArrow = false,
}: {
  item: CrmBookingItem;
  /** Faux sur l’interface client : pas de liste, pas de compteur, pas d’e-mail de contact. */
  roster?: boolean;
  /** Carte compacte : le lien se termine par une flèche, sans icône d’hôtel. */
  trailingArrow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const sheet = roster ? item : withoutHotelRoster(item);
  const contact = hotelContact(sheet);
  const people = roster ? contact.people : [];
  const label = people.length
    ? `Voir l’hôtel · ${people.length} contact${people.length > 1 ? "s" : ""}`
    : "Voir l’hôtel";
  return (
    <>
      <button
        type="button"
        data-card-control=""
        className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#9e7e51]"
        aria-label={`Voir l’hôtel ${contact.name}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {trailingArrow ? null : <Icon name="hotel" className="h-3.5 w-3.5" />}
        {label}
        {trailingArrow ? <Icon name="arrow_forward" className="h-3.5 w-3.5" /> : null}
      </button>
      {people.length ? (
        <ul className="mt-2 space-y-1">
          {people.map((person, index) => (
            <li key={`${person.type}-${person.email}-${index}`} className="text-xs leading-snug text-[#0B192C]">
              <span className="font-semibold">{personLabel(person) || "Contact"}</span>
              {person.email ? (
                <>
                  {" · "}
                  <a href={`mailto:${person.email}`} className="font-semibold text-[#0B192C]">
                    {person.email}
                  </a>
                </>
              ) : null}
              {person.phone ? ` · ${person.phone}` : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? <HotelContactDialog item={sheet} roster={roster} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function HotelPlace({ item, name }: { item: CrmBookingItem; name: string }) {
  const [photoBroken, setPhotoBroken] = useState(false);
  const media = hotelPopupMedia(item, { photoBroken });
  if (!media) return null;
  if (media.kind === "photo") {
    return (
      <div className="overflow-hidden rounded-2xl border border-[#e5e3dc] bg-[#f7f4ee]">
        {/* eslint-disable-next-line @next/next/no-img-element -- photo déjà sur la carte, hors optimiseur */}
        <img
          src={media.url}
          alt={media.alt || name}
          className="h-64 w-full object-cover sm:h-80"
          referrerPolicy="no-referrer"
          onError={() => setPhotoBroken(true)}
        />
      </div>
    );
  }
  return (
    <iframe
      title={`Carte de ${name}`}
      src={media.src}
      loading="lazy"
      referrerPolicy="no-referrer-when-downgrade"
      className="h-64 w-full rounded-2xl border border-[#e5e3dc] bg-[#f7f4ee] sm:h-80"
    />
  );
}

function Row({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">{label}</p>
      <p className="text-sm text-[#0B192C]">{children}</p>
    </div>
  );
}

export function HotelContactDialog({
  item,
  roster = true,
  onClose,
}: {
  item: CrmBookingItem;
  roster?: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const contact = hotelContact(roster ? item : withoutHotelRoster(item));
  const people = roster ? contact.people : [];
  const nativeApp = useIosNativeApp();
  const mapsHref = nativeApp
    ? appleMapsHref({
        name: contact.name,
        address: [contact.address, contact.city, contact.country].filter(Boolean).join(", "),
      })
    : null;
  const hasDetails = Boolean(
    contact.address ||
      contact.city ||
      contact.country ||
      contact.phone ||
      contact.email ||
      contact.website ||
      people.length
  );

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0B192C]/55 p-3 sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#e5e3dc] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Hôtel</p>
            <h2 id={titleId} className="font-display text-lg font-bold leading-snug text-[#0B192C]">
              {contact.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-[#0B192C]"
            aria-label="Fermer"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-3 overflow-auto px-4 py-4">
          <HotelPlace item={roster ? item : withoutHotelRoster(item)} name={contact.name} />
          {contact.city ? <Row label="Ville">{contact.city}</Row> : null}
          {contact.country ? <Row label="Pays">{contact.country}</Row> : null}
          {contact.address ? <Row label="Adresse">{contact.address}</Row> : null}
          {mapsHref && (contact.address || contact.city) ? (
            <a
              href={mapsHref}
              className="inline-flex items-center gap-2 rounded-full bg-[#0B192C] px-4 py-2 text-sm font-semibold text-[#FAF9F6]"
            >
              Itinéraire dans Plans
            </a>
          ) : null}
          {people.length ? (
            <div className="space-y-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Contacts</p>
              {people.map((person, index) => (
                <div
                  key={`${person.type}-${person.email}-${person.last_name}-${index}`}
                  className="space-y-1 rounded-2xl border border-[#e5e3dc] px-3 py-2"
                >
                  {person.type ? <Row label="Type">{person.type}</Row> : null}
                  {person.last_name ? <Row label="Nom">{person.last_name}</Row> : null}
                  {person.first_name ? <Row label="Prénom">{person.first_name}</Row> : null}
                  {person.email ? (
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">E-mail</p>
                      <a href={`mailto:${person.email}`} className="text-sm font-semibold text-[#0B192C]">
                        {person.email}
                      </a>
                    </div>
                  ) : null}
                  {person.phone ? (
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Téléphone</p>
                      <a href={`tel:${person.phone.replace(/\s/g, "")}`} className="text-sm font-semibold text-[#0B192C]">
                        {person.phone}
                      </a>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {contact.phone && !people.some((person) => person.phone === contact.phone) ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Téléphone</p>
              <a href={`tel:${contact.phone.replace(/\s/g, "")}`} className="text-sm font-semibold text-[#0B192C]">
                {contact.phone}
              </a>
            </div>
          ) : null}
          {contact.email && !people.some((person) => person.email === contact.email) ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">E-mail</p>
              <a href={`mailto:${contact.email}`} className="text-sm font-semibold text-[#0B192C]">
                {contact.email}
              </a>
            </div>
          ) : null}
          {contact.website ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C5A880]">Site internet</p>
              <a
                href={contact.website}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-sm font-semibold text-[#0B192C] underline decoration-[#C5A880] underline-offset-4"
              >
                {contact.website}
              </a>
            </div>
          ) : null}
          {!hasDetails ? (
            <p className="text-sm text-[#0B192C]">
              L’agence n’a pas d’autres coordonnées sur cette confirmation.
            </p>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
