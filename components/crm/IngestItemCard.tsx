"use client";

import type { BookingExtract } from "@/lib/crm/ingest-types";
import { itemRequiresDocumentPrice, readDocumentAmount } from "@/lib/crm/booking-issues";
import {
  BOOKING_ITEM_KINDS,
  BOOKING_ITEM_LABELS,
  visibleServiceCopy,
  isExtraItemKind,
  isLedgerExpenseKind,
} from "@/lib/crm/types";
import { formatMoney, parseMoney } from "@/lib/crm/money";
import { flightAmountIsGroupTotal } from "@/lib/crm/carnet";
import { journeyDurationLine } from "@/lib/crm/journey-duration";
import { parseTicketCountInput, statedTicketCount } from "@/lib/crm/item-match";
import { STAY_CURRENCIES, stayCurrency } from "@/lib/crm/stay-currency";
import { DateFrInput, Field, MoneyInput, fieldControlClass } from "@/components/crm/fields";
import { BrandMark } from "@/components/crm/BrandMark";
import { brandMarkForItem } from "@/lib/crm/brand-marks";
import { applyRoomGuestLabels, guestsLabelFromKeys, type HouseholdMember } from "@/lib/crm/household";
import { stampRailPassengerSeats, ticketPartyKeys } from "@/lib/crm/document-passengers";
import { Trash2 } from "lucide-react";
import { reviewHeadline } from "@/lib/crm/review-doubt";
import { cardPriceError, readCardPriceMode, withCardPriceMode, type CardPriceMode } from "@/lib/crm/card-price";
import { hotelSupplierFieldValue, hotelSupplierToStore } from "@/lib/crm/hotel-card-supplier";
import {
  BREAKFAST_EXCLUDED_LABEL,
  BREAKFAST_INCLUDED_LABEL,
  applyHotelBreakfastChoice,
  resolveHotelBreakfastStatus,
} from "@/lib/crm/hotel-breakfast";
import { FlightBaggageFields } from "@/components/crm/FlightBaggageFields";

type ItemDraft = BookingExtract["items"][number];

function splitStamp(value: string) {
  const date = (value || "").slice(0, 10);
  const time = (value || "").match(/T(\d{2}:\d{2})/)?.[1] || "";
  return { date, time };
}

function joinStamp(date: string, time: string) {
  if (!date) return "";
  return time ? `${date}T${time}:00` : date;
}

function StampField({
  value,
  onChange,
  withTime = true,
}: {
  value: string;
  onChange: (next: string) => void;
  withTime?: boolean;
}) {
  const { date, time } = splitStamp(value);
  if (!withTime) {
    return <DateFrInput value={date} onChange={(next) => onChange(next)} />;
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
      <DateFrInput value={date} onChange={(next) => onChange(joinStamp(next, time))} />
      <input
        type="time"
        lang="fr-FR"
        value={time}
        onChange={(event) => onChange(joinStamp(date, event.target.value))}
        className={`${fieldControlClass} w-full sm:w-[7.5rem]`}
        aria-label="Heure"
      />
    </div>
  );
}

function patchDetails(item: ItemDraft, key: string, value: string): ItemDraft {
  return { ...item, details: { ...item.details, [key]: value } };
}

function Text({
  value,
  onChange,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${fieldControlClass} ${className}`}
    />
  );
}

export function IngestItemCard({
  item,
  onChange,
  onRemove,
  household = [],
  lockStayLedger = false,
  forfait = false,
}: {
  item: ItemDraft;
  onChange: (next: ItemDraft) => void;
  onRemove: () => void;
  household?: HouseholdMember[];
  /** Le client règle le séjour : les cartes du montant ne vont pas au livre. */
  lockStayLedger?: boolean;
  /** Prix forfait du voyage : aucune carte n’a de prix pour le client. */
  forfait?: boolean;
}) {
  const stayLedgerLocked =
    lockStayLedger && !isExtraItemKind(item.kind) && !isLedgerExpenseKind(item.kind);
  const pricedCard = !isExtraItemKind(item.kind) && !isLedgerExpenseKind(item.kind);
  const priceMode = readCardPriceMode(item);
  function choosePrice(mode: CardPriceMode) {
    const amount = mode === "sans" ? item.amount : item.amount;
    onChange({
      ...item,
      amount,
      include_in_ledger: forfait || stayLedgerLocked ? false : mode === "avec",
      details: withCardPriceMode((item.details || {}) as Record<string, unknown>, mode) as ItemDraft["details"],
    });
  }
  const stampHasClock = (value: string) => {
    const match = (value || "").match(/T(\d{2}):(\d{2})/);
    return Boolean(match && !(match[1] === "00" && match[2] === "00"));
  };
  const withTime =
    item.kind === "flight" ||
    item.kind === "rail" ||
    item.kind === "transfer" ||
    item.kind === "car" ||
    item.kind === "cruise" ||
    (item.kind === "activity" &&
      (stampHasClock(item.start_at || "") || stampHasClock(item.end_at || "")));
  const d = item.details || {};
  const durationLine = journeyDurationLine(item);
  const documentAmount = parseMoney(
    typeof d.document_amount === "number" || typeof d.document_amount === "string"
      ? d.document_amount
      : null
  );
  const missingDocumentPrice =
    itemRequiresDocumentPrice(item.kind) && readDocumentAmount(d) == null;
  const sellingPriceLabel =
    item.kind === "flight" && statedTicketCount(item) != null && !flightAmountIsGroupTotal(item.details)
      ? "Prix du billet"
      : "Prix de vente";
  const included = Array.isArray(d.included) ? d.included.join("\n") : String(d.included || "");
  const roomRows = Array.isArray(d.rooms) ? d.rooms : [];
  const kinds = BOOKING_ITEM_KINDS.filter(
    (kind) => kind !== "accueil_vip" && !isLedgerExpenseKind(kind) && (!isExtraItemKind(kind) || item.kind === kind)
  );

  return (
    <div
      className={`space-y-3 rounded-2xl border p-3 ${
        missingDocumentPrice ? "border-accent" : "border-border"
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          {item.kind === "flight" || item.kind === "car" || (item.kind === "rail" && brandMarkForItem(item)) ? (
            <BrandMark item={item} className="h-9 w-9 shrink-0" />
          ) : null}
          <select
            value={item.kind}
            onChange={(e) => onChange({ ...item, kind: e.target.value as typeof item.kind })}
            className={`${fieldControlClass} w-full min-w-0 sm:max-w-[12rem]`}
          >
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {BOOKING_ITEM_LABELS[kind]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          {d.needs_review ? (
            <span className="rounded-full bg-[var(--admin-peach)] px-2 py-0.5 text-[11px] font-semibold text-[var(--admin-navy)]">
              À vérifier
            </span>
          ) : null}
          <button type="button" className="admin-tap inline-flex h-11 w-11 shrink-0 items-center justify-center text-accent" onClick={onRemove} aria-label="Retirer">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {d.source_file_name ? (
        <p className="text-xs text-muted">Fichier : {d.source_file_name}</p>
      ) : null}
      {d.needs_review ? (
        <p className="text-xs font-semibold text-accent">{reviewHeadline(item)}</p>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Libellé">
          <Text
            value={visibleServiceCopy(item.title)}
            onChange={(title) => onChange({ ...item, title: visibleServiceCopy(title) })}
          />
        </Field>
        <Field label={item.kind === "flight" ? "PNR" : "Référence"}>
          <Text
            value={item.confirmation_ref || ""}
            onChange={(confirmation_ref) => onChange({ ...item, confirmation_ref })}
          />
        </Field>
        <Field label="Début">
          <StampField
            value={item.start_at || ""}
            onChange={(start_at) => onChange({ ...item, start_at })}
            withTime={withTime}
          />
        </Field>
        <Field label="Fin">
          <StampField
            value={item.end_at || ""}
            onChange={(end_at) => onChange({ ...item, end_at })}
            withTime={withTime}
          />
        </Field>
        {durationLine ? <p className="text-xs text-muted sm:col-span-2">{durationLine}</p> : null}
        <Field
          label="Prix d’achat"
          error={
            missingDocumentPrice ? "Indiquez le prix d’achat." : null
          }
        >
          <MoneyInput
            value={documentAmount}
            onChange={(amount) =>
              onChange({
                ...item,
                details: {
                  ...item.details,
                  document_amount: amount,
                },
              })
            }
            aria-label="Prix d’achat"
            placeholder="Montant imprimé"
            className={`${fieldControlClass}${missingDocumentPrice ? " border-accent" : ""}`}
          />
        </Field>
        <Field
          label="Devise du document"
          hint="Monnaie imprimée sur le PDF. Elle ne change pas la devise du séjour."
        >
          <select
            value={
              d.document_currency
                ? (STAY_CURRENCIES as readonly string[]).includes(
                    String(d.document_currency).trim().toUpperCase()
                  )
                  ? String(d.document_currency).trim().toUpperCase()
                  : stayCurrency(d.document_currency)
                : ""
            }
            onChange={(event) => onChange(patchDetails(item, "document_currency", event.target.value))}
            aria-label="Devise du document"
            className={`${fieldControlClass} admin-tap bg-white`}
          >
            <option value="">Choisir</option>
            {STAY_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </Field>
        {item.kind === "flight" ? (
          <Field label="Nombre de billets" hint="Facultatif. Vide : le prix est le total du billet.">
            <Text
              value={d.ticket_count == null ? "" : String(d.ticket_count)}
              onChange={(raw) =>
                onChange({
                  ...item,
                  details: {
                    ...item.details,
                    ticket_count: parseTicketCountInput(raw),
                  },
                })
              }
              aria-label="Nombre de billets"
            />
          </Field>
        ) : null}
        {pricedCard ? (
          <div className="space-y-1.5 sm:col-span-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Prix pour le client</p>
            <div role="radiogroup" aria-label="Prix pour le client" className="inline-flex max-w-full gap-1 rounded-2xl bg-white/60 p-1 shadow-[inset_0_0_0_1px_var(--border)]">
              {(["avec", "sans"] as const).map((mode) => {
                const selected = priceMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={forfait}
                    onClick={() => choosePrice(mode)}
                    className={`admin-tap rounded-xl px-3.5 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                      selected ? "bg-[var(--admin-navy)] text-white" : "text-[var(--admin-navy)] hover:bg-white"
                    }`}
                  >
                    {mode === "avec" ? "Avec prix" : "Sans prix"}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted">
              {forfait
                ? "Prix forfait : le client ne voit que le prix du voyage."
                : priceMode === "avec"
                  ? "Le prix de vente est obligatoire. La carte a sa ligne dans les transactions, même masquée."
                  : "Aucun prix n’est affiché au client pour cette carte."}
            </p>
            {priceMode === "avec" && !forfait && cardPriceError("avec", item.amount) ? (
              <p className="text-xs font-semibold text-[var(--admin-red,#9b3a3a)]">Indiquez le prix de vente.</p>
            ) : null}
          </div>
        ) : null}
        {pricedCard && (priceMode === "sans" || forfait) ? null : (
        <>
        <Field
          label={sellingPriceLabel}
          hint={
            item.kind === "flight" && flightAmountIsGroupTotal(item.details)
              ? "Total du groupe, au centime. Le nombre de billets ne le divise pas."
              : item.kind === "flight" && statedTicketCount(item) == null
                ? "Total. Sans nombre de billets, ce montant est enregistré tel quel."
                : undefined
          }
        >
          <MoneyInput
            value={item.amount}
            onChange={(amount) => onChange({ ...item, amount })}
            aria-label={sellingPriceLabel}
          />
        </Field>
        {item.kind === "flight" &&
        !flightAmountIsGroupTotal(item.details) &&
        statedTicketCount(item) != null &&
        statedTicketCount(item)! > 1 &&
        item.amount != null ? (
          <p className="text-xs text-muted sm:col-span-2">
            {statedTicketCount(item)} × {formatMoney(item.amount, "EUR")}
          </p>
        ) : null}
        {item.kind === "flight" && statedTicketCount(item) != null ? (
          <p className="text-xs text-muted sm:col-span-2">
            Aller-retour : ce prix couvre les deux vols, une fois par passager. Aller simple : le prix de ce vol.
          </p>
        ) : null}
        </>
        )}
        {pricedCard ? (
          stayLedgerLocked ? (
            <p className="text-xs text-muted sm:col-span-2">Le client règle ce séjour : cette carte ne va pas aux transactions.</p>
          ) : null
        ) : (
        <label className="flex items-start gap-2 text-sm text-[var(--admin-navy)] sm:col-span-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={stayLedgerLocked ? false : Boolean(item.include_in_ledger)}
            disabled={stayLedgerLocked}
            onChange={(event) => onChange({ ...item, include_in_ledger: event.target.checked })}
          />
          <span>
            <span className="font-medium">Inclure dans les transactions</span>
            <span className="mt-0.5 block text-xs text-muted">
              {stayLedgerLocked
                ? "Le client règle ce séjour : cette carte ne va pas aux transactions."
                : "Cette dépense entre dans l’encours."}
            </span>
          </span>
        </label>
        )}
        <Field label="Fournisseur">
          <Text
            value={hotelSupplierFieldValue(item.kind, item.supplier)}
            onChange={(supplier) => onChange({ ...item, supplier: hotelSupplierToStore(item.kind, supplier) })}
          />
        </Field>
      </div>

      {item.kind === "flight" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="N° de vol">
            <Text value={d.flight_number || ""} onChange={(v) => onChange(patchDetails(item, "flight_number", v))} />
          </Field>
          <Field label="Opérateur">
            <Text value={d.airline || ""} onChange={(v) => onChange(patchDetails(item, "airline", v))} />
          </Field>
          <Field label="IATA départ">
            <Text value={d.from || ""} onChange={(v) => onChange(patchDetails(item, "from", v))} />
          </Field>
          <Field label="IATA arrivée">
            <Text value={d.to || ""} onChange={(v) => onChange(patchDetails(item, "to", v))} />
          </Field>
          <Field label="Ville départ">
            <Text value={d.city_from || ""} onChange={(v) => onChange(patchDetails(item, "city_from", v))} />
          </Field>
          <Field label="Ville arrivée">
            <Text value={d.city_to || ""} onChange={(v) => onChange(patchDetails(item, "city_to", v))} />
          </Field>
          <Field label="Classe">
            <Text value={d.cabin || ""} onChange={(v) => onChange(patchDetails(item, "cabin", v))} />
          </Field>
          <FlightBaggageFields
            details={(item.details || {}) as Record<string, unknown>}
            onChange={(details) => onChange({ ...item, details: details as ItemDraft["details"] })}
          />
        </div>
      ) : null}

      {item.kind === "hotel" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Établissement">
            <Text value={d.hotel_name || ""} onChange={(v) => onChange(patchDetails(item, "hotel_name", v))} />
          </Field>
          <Field label="Ville">
            <Text value={d.city || ""} onChange={(v) => onChange(patchDetails(item, "city", v))} />
          </Field>
          <Field label="Petit déjeuner">
            <select
              className={fieldControlClass}
              value={resolveHotelBreakfastStatus(item).included ? "inclus" : "non_inclus"}
              onChange={(event) =>
                onChange({
                  ...item,
                  details: applyHotelBreakfastChoice(item.details || {}, event.target.value === "inclus"),
                })
              }
            >
              <option value="inclus">{BREAKFAST_INCLUDED_LABEL}</option>
              <option value="non_inclus">{BREAKFAST_EXCLUDED_LABEL}</option>
            </select>
          </Field>
          <Field label="Pension (si écrite)">
            <Text value={d.board || ""} onChange={(v) => onChange(patchDetails(item, "board", v))} />
          </Field>
          <Field label="Occupation">
            <Text value={d.occupancy || ""} onChange={(v) => onChange(patchDetails(item, "occupancy", v))} />
          </Field>
          <div className="space-y-2 sm:col-span-2">
            <p className="text-xs font-semibold text-muted">Chambres et voyageurs du foyer</p>
            {(roomRows.length ? roomRows : [{ room: "", guests: "", confirmation_ref: "", party_keys: [] }]).map(
              (room, index) => {
                const keys = Array.isArray(room.party_keys) ? room.party_keys : [];
                return (
                  <div key={index} className="space-y-2 rounded-xl border border-border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-muted">Chambre {index + 1}</p>
                      {roomRows.length ? (
                        <button
                          type="button"
                          className="admin-tap rounded-full px-3 text-xs font-semibold text-accent"
                          aria-label={`Retirer la chambre ${index + 1}`}
                          onClick={() => {
                            const next = roomRows.filter((_, roomIndex) => roomIndex !== index);
                            onChange({ ...item, details: { ...item.details, rooms: next } });
                          }}
                        >
                          Retirer
                        </button>
                      ) : null}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Text
                        value={room.room || room.type || ""}
                        onChange={(roomName) => {
                          const next = [...(roomRows.length ? roomRows : [{ ...room }])];
                          next[index] = { ...next[index], room: roomName };
                          onChange({ ...item, details: { ...item.details, rooms: next } });
                        }}
                      />
                      <Text
                        value={room.confirmation_ref || ""}
                        onChange={(confirmation_ref) => {
                          const next = [...(roomRows.length ? roomRows : [{ ...room }])];
                          next[index] = { ...next[index], confirmation_ref };
                          onChange({ ...item, details: { ...item.details, rooms: next } });
                        }}
                      />
                    </div>
                    {household.length ? (
                      <div className="flex flex-wrap gap-2">
                        {household.map((person) => {
                          const checked = keys.includes(person.key);
                          return (
                            <label key={person.key} className="flex items-center gap-1 text-xs">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const nextKeys = checked
                                    ? keys.filter((key) => key !== person.key)
                                    : [...keys, person.key];
                                  const next = [...(roomRows.length ? roomRows : [{ ...room }])];
                                  next[index] = {
                                    ...next[index],
                                    party_keys: nextKeys,
                                    guests: guestsLabelFromKeys(nextKeys, household),
                                  };
                                  onChange({
                                    ...item,
                                    details: { ...item.details, rooms: applyRoomGuestLabels(next, household) },
                                  });
                                }}
                              />
                              {person.label}
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        Choisissez un client pour attribuer les voyageurs du foyer.
                      </p>
                    )}
                  </div>
                );
              }
            )}
          </div>
          <Field label="Inclus — uniquement si écrit sur le document" className="sm:col-span-2">
            <textarea
              value={included}
              onChange={(e) =>
                onChange({
                  ...item,
                  details: {
                    ...item.details,
                    included: e.target.value.split("\n").map((p) => p.trim()).filter(Boolean),
                  },
                })
              }
              className={`${fieldControlClass} min-h-[72px]`}
            />
          </Field>
        </div>
      ) : null}

      {item.kind === "transfer" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Prise en charge">
            <Text value={d.pickup || ""} onChange={(v) => onChange(patchDetails(item, "pickup", v))} />
          </Field>
          <Field label="Destination">
            <Text value={d.dropoff || ""} onChange={(v) => onChange(patchDetails(item, "dropoff", v))} />
          </Field>
          <Field label="Note sans heure (ex. 2 h 30 avant le vol)">
            <Text value={d.pickup_note || ""} onChange={(v) => onChange(patchDetails(item, "pickup_note", v))} />
          </Field>
        </div>
      ) : null}

      {item.kind === "rail" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="N° de train">
            <Text value={d.flight_number || ""} onChange={(v) => onChange(patchDetails(item, "flight_number", v))} />
          </Field>
          <Field label="Classe">
            <Text value={d.cabin || ""} onChange={(v) => onChange(patchDetails(item, "cabin", v))} />
          </Field>
          <Field label="Voiture">
            <Text
              value={d.voiture || ""}
              onChange={(v) => {
                const previous = String(d.voiture || "");
                const next = v.trim();
                const rows = Array.isArray(d.passengers) ? d.passengers : [];
                const passengers = rows.map((row) => {
                  const own = String(row.voiture || "");
                  if (own && own !== previous) return row;
                  if (!next) {
                    const rest = { ...row };
                    delete rest.voiture;
                    return rest;
                  }
                  return { ...row, voiture: next };
                });
                onChange({
                  ...item,
                  details: stampRailPassengerSeats({ ...d, voiture: next, passengers }) as ItemDraft["details"],
                });
              }}
            />
          </Field>
          <Field label="Places" className="sm:col-span-2">
            <Text
              value={typeof d.places === "string" ? d.places : ""}
              onChange={(v) => {
                const rows = Array.isArray(d.passengers) ? d.passengers : [];
                const passengers = rows.map((row) => {
                  const rest = { ...row };
                  delete rest.seat;
                  return rest;
                });
                onChange({
                  ...item,
                  details: stampRailPassengerSeats({ ...d, places: v, passengers }) as ItemDraft["details"],
                });
              }}
            />
          </Field>
          <Field label="Gare départ">
            <Text value={d.from || d.city_from || ""} onChange={(v) => onChange(patchDetails(item, "from", v))} />
          </Field>
          <Field label="Gare arrivée">
            <Text value={d.to || d.city_to || ""} onChange={(v) => onChange(patchDetails(item, "to", v))} />
          </Field>
        </div>
      ) : null}

      {item.kind === "flight" || item.kind === "rail" ? (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted">Voyageurs concernés</p>
          {household.length ? (
            <div className="flex flex-wrap gap-2">
              {household.map((person) => {
                const keys = ticketPartyKeys(item.details, household);
                const checked = keys.includes(person.key);
                return (
                  <label key={person.key} className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const nextKeys = checked
                          ? keys.filter((key) => key !== person.key)
                          : [...keys, person.key];
                        const previous = Array.isArray(item.details?.passengers) ? item.details.passengers : [];
                        const passengers = nextKeys
                          .map((key) => household.find((member) => member.key === key))
                          .filter((member): member is HouseholdMember => Boolean(member))
                          .map((member) => {
                            const prior = previous.find(
                              (row) =>
                                String(row.first_name || "") === String(member.first_name || "") &&
                                String(row.last_name || "") === String(member.last_name || "")
                            );
                            return {
                              first_name: member.first_name,
                              last_name: member.last_name,
                              ...(prior?.seat ? { seat: prior.seat } : {}),
                              ...(prior?.voiture ? { voiture: prior.voiture } : {}),
                              ...(prior?.baggage ? { baggage: prior.baggage } : {}),
                            };
                          });
                        const details =
                          item.kind === "rail"
                            ? (stampRailPassengerSeats({
                                ...item.details,
                                party_keys: nextKeys,
                                passengers,
                              }) as ItemDraft["details"])
                            : { ...item.details, party_keys: nextKeys, passengers };
                        onChange({
                          ...item,
                          details,
                        });
                      }}
                    />
                    {person.label}
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted">Choisissez un client pour attribuer les voyageurs du foyer.</p>
          )}
        </div>
      ) : null}

      {item.kind === "car" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Catégorie">
            <Text value={d.vehicle || d.cabin || ""} onChange={(v) => onChange(patchDetails(item, "vehicle", v))} />
          </Field>
          <Field label="Conducteur">
            <Text value={d.driver || d.guests || ""} onChange={(v) => onChange(patchDetails(item, "driver", v))} />
          </Field>
          <Field label="Prise">
            <Text value={d.pickup || ""} onChange={(v) => onChange(patchDetails(item, "pickup", v))} />
          </Field>
          <Field label="Restitution">
            <Text value={d.dropoff || ""} onChange={(v) => onChange(patchDetails(item, "dropoff", v))} />
          </Field>
        </div>
      ) : null}

      {item.kind === "activity" || item.kind === "cruise" || item.kind === "insurance" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {item.kind === "activity" || item.kind === "cruise" ? (
            <>
              <Field label="Lieu">
                <Text
                  value={d.meeting_point || d.city || ""}
                  onChange={(v) => onChange(patchDetails(item, "meeting_point", v))}
                />
              </Field>
              <Field label="Durée">
                <Text value={d.duration || ""} onChange={(v) => onChange(patchDetails(item, "duration", v))} />
              </Field>
            </>
          ) : null}
          <Field label="Détail — uniquement si écrit sur le document" className="sm:col-span-2">
            <textarea
              value={included}
              onChange={(e) =>
                onChange({
                  ...item,
                  details: {
                    ...item.details,
                    included: e.target.value.split("\n").map((p) => p.trim()).filter(Boolean),
                  },
                })
              }
              className={`${fieldControlClass} min-h-[72px]`}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}
