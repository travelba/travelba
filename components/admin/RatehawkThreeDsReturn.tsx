"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BusyBar } from "@/components/crm/BusyBar";
import { RH_3DS_STORAGE, type ThreeDsChallenge } from "@/lib/crm/ratehawk/three-ds";

type StatusPayload = {
  error?: string;
  status?: string;
  reason?: string | null;
  partner_order_id?: string;
  bookingId?: string;
  booking_id?: string;
  three_ds?: ThreeDsChallenge | null;
};

const REASON: Record<string, string> = {
  booking_cutoff: "Le délai de confirmation est dépassé.",
  "3ds": "La confirmation bancaire a échoué.",
  soldout: "Ce tarif n’est plus disponible.",
  charge: "Le paiement a été refusé.",
  block: "Le paiement a été refusé.",
};

function reasonText(reason: string | null | undefined) {
  if (!reason) return "Le paiement n’a pas abouti.";
  return REASON[reason] || "Le paiement n’a pas abouti.";
}

export function RatehawkThreeDsReturn() {
  const [note, setNote] = useState("Vérification de la réservation.");
  const [busy, setBusy] = useState(true);
  const [bookingId, setBookingId] = useState("");
  const [order, setOrder] = useState("");
  const [threeDs, setThreeDs] = useState<ThreeDsChallenge | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!threeDs || !formRef.current) return;
    if (!threeDs.action_url.startsWith("https://")) return;
    formRef.current.submit();
  }, [threeDs]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let stopped = false;
    const commande = window.sessionStorage.getItem(RH_3DS_STORAGE) || "";

    async function once() {
      const response = await fetch("/api/admin/hotels/recherche/finaliser", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(commande ? { commande } : {}),
      });
      return (await response.json().catch(() => null)) as StatusPayload | null;
    }

    async function run() {
      try {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const json = await once();
          if (stopped) return;
          if (json?.partner_order_id) setOrder(json.partner_order_id);
          const id = json?.bookingId || json?.booking_id || "";
          if (id) setBookingId(id);
          if (json?.status === "3ds" && json.three_ds?.action_url) {
            setNote("La banque demande encore une confirmation.");
            setThreeDs(json.three_ds);
            setBusy(false);
            return;
          }
          if (json?.status === "success") {
            window.sessionStorage.removeItem(RH_3DS_STORAGE);
            setNote("Réservation confirmée. Le prix de vente reste à saisir dans le dossier.");
            setBusy(false);
            return;
          }
          if (json?.status === "failed" || json?.error) {
            window.sessionStorage.removeItem(RH_3DS_STORAGE);
            setNote(json?.error && json.status !== "failed" ? "Le paiement n’a pas abouti." : reasonText(json?.reason));
            setBusy(false);
            return;
          }
          if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 5_000));
        }
        if (!stopped) {
          setNote("La réservation est encore en cours.");
          setBusy(false);
        }
      } catch {
        if (!stopped) {
          setNote("La vérification a échoué.");
          setBusy(false);
        }
      }
    }

    void run();
    return () => {
      stopped = true;
    };
  }, []);

  return (
    <div className="max-w-xl space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-4">
      <p className="text-sm text-[var(--admin-navy)]" role="status">
        {note}
      </p>
      {order ? <p className="text-sm text-muted">Commande {order}</p> : null}
      {bookingId ? (
        <Link href={`/admin/reservations/${bookingId}`} className="inline-flex font-semibold underline underline-offset-2">
          Ouvrir le dossier →
        </Link>
      ) : null}
      {busy ? <BusyBar active label="Vérification…" /> : null}
      {threeDs ? (
        <form ref={formRef} action={threeDs.action_url} method={threeDs.method}>
          {Object.entries(threeDs.data).map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
        </form>
      ) : null}
    </div>
  );
}
