"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { suggestCreditLink } from "@/lib/crm/attach-credit";
import { COMPANY_ACCOUNT_OPTION } from "@/lib/crm/shared-company-credit";
import { NO_BOOKING_OPTION, creditTargetError } from "@/lib/crm/credit-target";

type BookingRow = {
  id: string;
  reference: string;
  label: string;
  payer_kind?: string | null;
  billing_company_id?: string | null;
  status?: string | null;
};

type CompanyRow = { id: string; company_name: string | null };

export type PaymentTargetValue = {
  bookingId: string;
  payerKind: "company" | "personal" | "";
  companyId: string;
  sharedCompanyId?: string;
};

const EMPTY: PaymentTargetValue = { bookingId: "", payerKind: "", companyId: "", sharedCompanyId: "" };

/** Dossier et payeur d’un crédit. La proposition est préremplie, l’agence valide. */
export function PaymentTargetFields({
  customerId,
  label,
  value,
  onChange,
  disabled = false,
  bookingOptional = false,
  fixedBooking = null,
  sharedCompany = null,
  preferredCompanyId = "",
  companyHint = "",
}: {
  customerId: string;
  label: string;
  value: PaymentTargetValue;
  onChange: (next: PaymentTargetValue) => void;
  disabled?: boolean;
  /** À encaisser : le crédit peut entrer au compte, sans dossier. */
  bookingOptional?: boolean;
  /** Dossier déjà choisi. La saisie ne peut pas en changer. */
  fixedBooking?: { id: string; label: string } | null;
  /** Compte société partagé : le payeur est la société, le dossier est facultatif. */
  sharedCompany?: { id: string; legalName: string } | null;
  /** Société de facturation déjà reconnue (facture ou nom). L’agence confirme. */
  preferredCompanyId?: string | null;
  /** Pourquoi cette société est proposée, par exemple Facture. */
  companyHint?: string | null;
}) {
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [touched, setTouched] = useState(false);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const companyId = sharedCompany?.id || "";
    if (!customerId && !companyId) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setTouched(false);
    }, 0);
    const query = companyId
      ? `company_id=${encodeURIComponent(companyId)}`
      : `customer_id=${encodeURIComponent(customerId)}`;
    fetch(`/api/admin/revolut/bookings?${query}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          bookings?: BookingRow[];
          companies?: CompanyRow[];
        };
        if (!res.ok) throw new Error("load");
        if (cancelled) return;
        setBookings(json.bookings || []);
        setCompanies(json.companies || []);
      })
      .catch(() => {
        if (cancelled) return;
        setBookings([]);
        setCompanies([]);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [customerId, sharedCompany?.id]);

  const suggestion = useMemo(
    () => suggestCreditLink({ label, bookings, companies }),
    [label, bookings, companies]
  );
  const forcedCompanyId =
    preferredCompanyId && companies.some((company) => company.id === preferredCompanyId) ? preferredCompanyId : "";
  const suggestedBooking = fixedBooking
    ? fixedBooking.id
    : !forcedCompanyId || !suggestion.companyId || suggestion.companyId === forcedCompanyId
      ? suggestion.bookingId || ""
      : "";
  const suggestedCompanyId = forcedCompanyId || suggestion.companyId || "";
  const suggestedPayer: PaymentTargetValue["payerKind"] = suggestedCompanyId
    ? "company"
    : suggestion.payerKind || "";

  useEffect(() => {
    if (touched) return;
    if (sharedCompany) {
      const timer = window.setTimeout(() => {
        onChangeRef.current({
          bookingId: fixedBooking?.id || suggestion.bookingId || "",
          payerKind: "company",
          companyId: "",
          sharedCompanyId: sharedCompany.id,
        });
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (!suggestedBooking && !suggestedPayer) return;
    const timer = window.setTimeout(() => {
      onChangeRef.current({
        bookingId: suggestedBooking,
        payerKind: suggestedPayer,
        companyId: suggestedCompanyId,
        sharedCompanyId: "",
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [suggestion, touched, sharedCompany, suggestedBooking, suggestedPayer, suggestedCompanyId, fixedBooking?.id]);

  function edit(next: PaymentTargetValue) {
    setTouched(true);
    onChange(next);
  }

  const shown = sharedCompany
    ? {
        bookingId: fixedBooking?.id || (touched ? value.bookingId : suggestion.bookingId || value.bookingId),
        payerKind: "company" as const,
        companyId: "",
        sharedCompanyId: sharedCompany.id,
      }
      : fixedBooking
        ? { ...value, bookingId: fixedBooking.id, payerKind: value.payerKind || suggestedPayer, companyId: value.companyId || suggestedCompanyId }
      : touched
      ? value
      : {
          bookingId: suggestedBooking || value.bookingId,
          payerKind: suggestedPayer || value.payerKind,
          companyId: suggestedCompanyId || value.companyId,
          sharedCompanyId: "",
        };
  const field = "rounded-xl border border-border bg-white px-3 py-2.5 text-sm";

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
        Dossier
        <select
          aria-label="Dossier du paiement"
          disabled={disabled || Boolean(fixedBooking) || (!customerId && !sharedCompany)}
          value={fixedBooking?.id || shown.bookingId}
          onChange={(event) => {
            if (fixedBooking) return;
            const booking = bookings.find((row) => row.id === event.target.value);
            if (sharedCompany) {
              edit({
                bookingId: event.target.value,
                payerKind: "company",
                companyId: "",
                sharedCompanyId: sharedCompany.id,
              });
              return;
            }
            const payerKind =
              booking?.payer_kind === "company" || booking?.payer_kind === "personal"
                ? booking.payer_kind
                : shown.payerKind;
            edit({
              bookingId: event.target.value,
              payerKind,
              companyId: payerKind === "company" ? booking?.billing_company_id || shown.companyId : "",
              sharedCompanyId: "",
            });
          }}
          className={field}
        >
          <option value="">
            {bookingOptional ? (sharedCompany ? COMPANY_ACCOUNT_OPTION : NO_BOOKING_OPTION) : bookings.length ? "Choisir un dossier…" : "Aucun dossier"}
          </option>
          {fixedBooking && !bookings.some((booking) => booking.id === fixedBooking.id) ? (
            <option value={fixedBooking.id}>{fixedBooking.label}</option>
          ) : null}
          {bookings.map((booking) => (
            <option key={booking.id} value={booking.id}>
              {booking.reference} · {booking.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
        Payeur
        <select
          aria-label="Payeur du paiement"
          disabled={disabled || (!customerId && !sharedCompany) || Boolean(sharedCompany)}
          value={sharedCompany ? `shared:${sharedCompany.id}` : shown.payerKind === "company" ? `company:${shown.companyId}` : shown.payerKind}
          onChange={(event) => {
            const chosen = event.target.value;
            if (chosen === "personal") edit({ ...shown, payerKind: "personal", companyId: "" });
            else if (chosen.startsWith("company:")) {
              edit({ ...shown, payerKind: "company", companyId: chosen.slice("company:".length) });
            } else edit({ ...shown, payerKind: "", companyId: "" });
          }}
          className={field}
        >
          <option value="">Choisir…</option>
          {sharedCompany ? (
            <option value={`shared:${sharedCompany.id}`}>Société · {sharedCompany.legalName}</option>
          ) : (
            <option value="personal">Particulier</option>
          )}
          {sharedCompany
            ? null
            : companies.map((company) => (
                <option key={company.id} value={`company:${company.id}`}>
                  Société · {company.company_name || "Société"}
                </option>
              ))}
        </select>
      </label>
      {!touched && (companyHint || suggestion.reason || forcedCompanyId) ? (
        <p className="text-xs text-[#9e7e51] sm:col-span-2">
          Proposition : {companyHint || suggestion.reason || "Société"}. À confirmer avant d’enregistrer.
        </p>
      ) : null}
    </div>
  );
}

export function emptyPaymentTarget(): PaymentTargetValue {
  return { ...EMPTY };
}

export function paymentTargetError(value: PaymentTargetValue, options?: { bookingOptional?: boolean }) {
  return creditTargetError(value, options);
}

export function paymentTargetReady(value: PaymentTargetValue, options?: { bookingOptional?: boolean }) {
  return paymentTargetError(value, options) === null;
}
