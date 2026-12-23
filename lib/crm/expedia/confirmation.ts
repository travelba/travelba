import type { ExpediaDeskCore, ExpediaMoneyLine } from "./desk";
import { EXPEDIA_HOTEL_COLLECT_FR, EXPEDIA_TAX_LEGAL_FR } from "./legal";
import { expediaOccupancySummary, expediaOccupancyWorthShowing, type ExpediaOccupancyRoom } from "./occupancy";
import { combinePackageTotal } from "./quote";

export type ExpediaConfirmationModel = {
  itineraryId: string;
  hotel: string;
  room: string;
  bed: string | null;
  checkIn: string;
  checkOut: string;
  desk: ExpediaDeskCore;
  transport: ExpediaMoneyLine | null;
  rooms: { chambre: string; hold: string }[];
  occupancy?: ExpediaOccupancyRoom[];
};

function esc(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(value: string | null, currency: string) {
  if (!value) return "";
  return `${esc(value)} ${esc(currency)}`;
}

function line(label: string, value: string) {
  if (!value) return "";
  return `<tr><td style="padding:4px 12px 4px 0;color:#3d4654">${esc(label)}</td><td style="padding:4px 0;font-weight:600;color:#0B192C">${value}</td></tr>`;
}

function stayBlock(desk: ExpediaDeskCore) {
  const rows = [
    ["Arrivée", desk.stay.checkinInstructions],
    ["Consigne", desk.stay.checkinSpecial],
    ["Départ", desk.stay.checkout],
    ["Frais de l’établissement", desk.stay.fees],
    ["Conditions de l’hôtel", desk.stay.policies],
  ].filter((row) => row[1]);
  if (!rows.length) return "<p>Expedia n’a pas renvoyé de consigne d’arrivée.</p>";
  return rows.map((row) => `<p><strong>${esc(row[0])}</strong> — ${esc(row[1])}</p>`).join("");
}

/** Modèle de l’e-mail de confirmation. Les montants sont ceux du tarif, sans conversion. */
export function expediaConfirmationHtml(model: ExpediaConfirmationModel) {
  const desk = model.desk;
  const combined = desk.packageRate ? combinePackageTotal({ value: desk.totalText, currency: desk.currency }, model.transport) : null;
  const occupancy =
    model.occupancy && expediaOccupancyWorthShowing(model.occupancy) ? expediaOccupancySummary(model.occupancy) : "";
  const fees = desk.propertyFees
    .map((fee) => {
      const request = fee.request ? `${fee.request.value} ${fee.request.currency}` : "";
      const local = fee.local ? `${fee.local.value} ${fee.local.currency}` : "";
      const both = [request && `demande ${request}`, local && `hôtel ${local}`].filter(Boolean).join(" · ");
      return `<li>${esc(fee.label)} : ${esc(both)}</li>`;
    })
    .join("");
  const deposits = desk.deposits
    .map((row) => `<li>${esc(row.value)} ${esc(row.currency)}${row.due ? ` — dû le ${esc(row.due)}` : ""}</li>`)
    .join("");
  const rows = [
    line("Chambre", esc(model.room)),
    occupancy ? line("Occupation", esc(occupancy)) : "",
    model.bed ? line("Lit demandé", esc(model.bed)) : "",
    line("Total", money(desk.totalText, desk.currency)),
    line("Chambre", money(desk.roomText, desk.currency)),
    line("Taxes et frais", money(desk.taxesText, desk.currency)),
    desk.salesTax ? line("Taxe de vente", money(desk.salesTax.value, desk.salesTax.currency)) : "",
    line("À payer maintenant", money(desk.payNowText, desk.currency)),
    line("À payer à l’hôtel", money(desk.payLaterText, desk.currency)),
    combined?.transport ? line("Transport", money(combined.transport.value, combined.transport.currency)) : "",
    combined?.total ? line("Total hôtel et transport", money(combined.total.value, combined.total.currency)) : "",
  ].join("");
  return `<div style="font-family:Georgia,serif;color:#0B192C">
    <p style="letter-spacing:.14em;text-transform:uppercase;color:#C5A880;font-size:12px">Travel BA</p>
    <h1 style="font-size:22px;margin:0 0 8px">Confirmation ${esc(model.itineraryId)}</h1>
    <p>${esc(model.hotel)}</p>
    <p>Du ${esc(model.checkIn)} au ${esc(model.checkOut)}.</p>
    <table>${rows}</table>
    ${desk.taxesText ? `<p style="font-size:13px">${esc(EXPEDIA_TAX_LEGAL_FR)}</p>` : ""}
    ${fees ? `<p><strong>Frais à régler à l’hôtel</strong></p><ul>${fees}</ul>` : ""}
    ${desk.depositPolicy ? `<p>${esc(desk.depositPolicy)}</p><ul>${deposits}</ul>` : ""}
    <p><strong>${desk.refundable ? "Annulation" : "Non remboursable"}</strong> — ${esc(desk.cancellation)}</p>
    ${desk.merchant === "property" ? `<p>${esc(EXPEDIA_HOTEL_COLLECT_FR)}</p>` : ""}
    <div>${stayBlock(desk)}</div>
  </div>`;
}

export function expediaConfirmationSubject(hotel: string, itineraryId: string) {
  const name = hotel.replace(/\s+/g, " ").trim().slice(0, 80) || "Séjour";
  return `Confirmation ${itineraryId} — ${name}`;
}
