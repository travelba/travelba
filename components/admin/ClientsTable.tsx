import Link from "next/link";
import { ClientsFilters } from "@/components/admin/ClientsFilters";
import { Pagination } from "@/components/admin/Pagination";
import type { CrmBalance } from "@/lib/crm/types";
import { customerFullName } from "@/lib/crm/types";
import { customerDirectoryName, type CustomerListRow } from "@/lib/crm/customer-search";
import { clientLedgerAdminHref } from "@/lib/crm/client-ledger";
import { formatCreditDisponible, formatDateFr, formatMoney } from "@/lib/crm/money";
import { formatPhoneDisplay } from "@/lib/crm/phone";
import { ADMIN_PAGE_SIZE, clientSortParam, DEFAULT_CLIENT_SORT, listHref, type ClientFilter, type ClientSort } from "@/lib/crm/admin-list";
import { passportReminderLinks, type PassportReminder } from "@/lib/crm/passport-reminder";

function clientSearchText(c: CustomerListRow) {
  const phone = c.phone || "";
  const digits = phone.replace(/\D/g, "");
  const national = digits.startsWith("33") && digits.length > 2 ? `0${digits.slice(2)}` : "";
  return [customerFullName(c), c.first_name, c.usage_name, c.company_name, c.email, phone, digits, national]
    .filter(Boolean)
    .join(" ");
}

function initials(c: CustomerListRow) {
  return [c.last_name?.[0], c.first_name?.[0]].filter(Boolean).join("").toUpperCase() || "?";
}

/** Liste paginée côté serveur : la recherche met l’URL à jour pendant la saisie. */
export function ClientsTable({
  customers,
  balances,
  query = "",
  filter = null,
  sort = DEFAULT_CLIENT_SORT,
  page = 1,
  pageSize = ADMIN_PAGE_SIZE,
  total = customers.length,
  reminders = null,
}: {
  customers: CustomerListRow[];
  balances: CrmBalance[];
  query?: string;
  filter?: ClientFilter | null;
  sort?: ClientSort;
  page?: number;
  pageSize?: number;
  total?: number;
  /** Pièces à échéance : une ligne par livret, avec relance WhatsApp ou e-mail. */
  reminders?: PassportReminder[] | null;
}) {
  const bal = new Map<string, CrmBalance[]>();
  for (const row of balances) {
    const list = bal.get(row.customer_id) || [];
    list.push(row);
    bal.set(row.customer_id, list);
  }
  const filtered = customers;
  const urlFilters = { q: query, filtre: filter, tri: clientSortParam(sort) };
  const hrefFor = (next: number) => listHref("/admin/clients", urlFilters, next);

  if (reminders) {
    const expired = reminders.filter((row) => row.expired);
    const upcoming = reminders.filter((row) => !row.expired);
    return (
      <div className="mt-6 space-y-3">
        <ClientsFilters q={query} filtre={filter} tri={sort} revision="echeance" />
        <PassportDeadlineList title="Déjà expirées" rows={expired} empty="Aucune pièce déjà expirée." />
        <PassportDeadlineList title="Dans les 90 jours" rows={upcoming} empty="Aucune pièce dans les 90 jours." />
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-3">
      <ClientsFilters q={query} filtre={filter} tri={sort} revision={customers.map((c) => c.id).join(",")} />
      <Pagination page={page} pageSize={pageSize} total={total} label={total > 1 ? "clients" : "client"} hrefFor={hrefFor} />
      <div id="clients-liste" className="admin-af-card max-w-full overflow-hidden rounded-2xl">
        <ul className="divide-y divide-border lg:hidden">
          {filtered.map((c) => {
            const rows = bal.get(c.id) || [];
            const amount = rows[0];
            const value = amount ? Number(amount.balance) : 0;
            return (
              <li
                key={c.id}
                data-search={clientSearchText(c)}
                style={{ contentVisibility: "auto", containIntrinsicSize: "auto 72px" }}
                className="space-y-2 px-4 py-4"
              >
                <Link href={`/admin/clients/${c.id}`} prefetch={false} className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--admin-navy)] text-[11px] font-bold text-[#f8f6f0]">
                    {initials(c)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-[var(--admin-navy)]">{customerDirectoryName(c)}</span>
                    {c.on_hold ? (
                      <span className="mt-0.5 inline-flex rounded-full bg-[var(--admin-peach)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--admin-navy)]">
                        En veille
                      </span>
                    ) : null}
                  </span>
                </Link>
                <p className="break-all text-sm text-muted">{c.email}</p>
                <p className="text-sm text-muted">{c.phone ? formatPhoneDisplay(c.phone) : "—"}</p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Encours</span>
                  {rows.length ? (
                    <Link
                      href={clientLedgerAdminHref(c.id)}
                      className={`text-sm font-semibold underline-offset-2 hover:underline ${
                        value < 0 ? "text-[var(--admin-red)]" : "text-[var(--admin-navy)]"
                      }`}
                    >
                      {value > 0
                        ? rows.map((b) => formatCreditDisponible(Number(b.balance), b.currency)).join(" · ")
                        : rows.map((b) => formatMoney(Number(b.balance), b.currency)).join(" · ")}
                    </Link>
                  ) : (
                    <span className="text-sm text-muted">—</span>
                  )}
                </div>
              </li>
            );
          })}
          <li data-search-empty hidden className="px-4 py-8 text-center text-sm text-muted">
            Aucun client trouvé.
          </li>
          {!filtered.length ? (
            <li className="px-4 py-8 text-center text-sm text-muted">
              {total === 0 && !query && !filter
                ? "Aucun client. Créez une fiche titulaire puis invitez — pas de client fictif."
                : "Aucun client trouvé."}
            </li>
          ) : null}
        </ul>
        <div className="hidden overflow-x-auto lg:block">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-[var(--admin-sky)]/70 font-label text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
              <tr>
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">E-mail</th>
                <th className="px-5 py-3">Téléphone</th>
                <th className="px-5 py-3 text-right">
                  Encours
                  <span className="mt-1 block font-sans text-[10px] font-medium normal-case tracking-normal text-muted">
                    positif : avoir · négatif : reste à payer
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((c) => {
                const rows = bal.get(c.id) || [];
                const amount = rows[0];
                const value = amount ? Number(amount.balance) : 0;
                return (
                  <tr
                    key={c.id}
                    data-search={clientSearchText(c)}
                    style={{ contentVisibility: "auto", containIntrinsicSize: "auto 56px" }}
                    className="transition hover:bg-[var(--admin-sky)]/40"
                  >
                    <td className="px-5 py-3">
                      <Link href={`/admin/clients/${c.id}`} prefetch={false} className="flex items-center gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--admin-navy)] text-[11px] font-bold text-[#f8f6f0]">
                          {initials(c)}
                        </span>
                        <span className="flex flex-col">
                          <span className="font-semibold text-[var(--admin-navy)]">{customerDirectoryName(c)}</span>
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {c.on_hold ? (
                              <span className="rounded-full bg-[var(--admin-peach)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--admin-navy)]">
                                En veille
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="px-5 py-3 text-muted">{c.email}</td>
                    <td className="px-5 py-3 text-muted">{c.phone ? formatPhoneDisplay(c.phone) : "—"}</td>
                    <td
                      className={`px-5 py-3 text-right font-semibold ${
                        value < 0 ? "text-[var(--admin-red)]" : "text-[var(--admin-navy)]"
                      }`}
                    >
                      {rows.length ? (
                        <Link
                          href={clientLedgerAdminHref(c.id)}
                          className="inline-flex flex-col items-end gap-0.5 underline-offset-2 hover:underline"
                        >
                          <span>
                            {value > 0
                              ? rows
                                  .map((b) =>
                                    formatCreditDisponible(Number(b.balance), b.currency)
                                  )
                                  .join(" · ")
                              : rows
                                  .map((b) => formatMoney(Number(b.balance), b.currency))
                                  .join(" · ")}
                          </span>
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr data-search-empty hidden>
                <td colSpan={4} className="px-5 py-8 text-center text-muted">
                  Aucun client trouvé.
                </td>
              </tr>
              {!filtered.length ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-muted">
                    {total === 0 && !query && !filter
                      ? "Aucun client. Créez une fiche titulaire puis invitez — pas de client fictif."
                      : "Aucun client trouvé."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
      {total > pageSize ? (
        <Pagination page={page} pageSize={pageSize} total={total} label={total > 1 ? "clients" : "client"} hrefFor={hrefFor} />
      ) : null}
    </div>
  );
}

function PassportDeadlineList({ title, rows, empty }: { title: string; rows: PassportReminder[]; empty: string }) {
  return (
    <section className="admin-af-card overflow-hidden rounded-2xl">
      <h2 className="bg-[var(--admin-sky)]/50 px-5 py-2 font-label text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
        {title}
      </h2>
      <ul className="divide-y divide-border text-sm">
        {rows.map((row) => {
          const links = passportReminderLinks(row);
          return (
            <li key={row.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <Link href={`/admin/clients/${row.customerId}`} prefetch={false} className="font-semibold text-[var(--admin-navy)]">
                {row.piece} · {row.holder}
              </Link>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--admin-red)]">{formatDateFr(row.expiresOn)}</span>
                {links.whatsapp ? (
                  <a
                    href={links.whatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="admin-tap inline-flex min-h-9 items-center rounded-full border border-[var(--border)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
                  >
                    WhatsApp
                  </a>
                ) : null}
                {links.email ? (
                  <a
                    href={links.email}
                    className="admin-tap inline-flex min-h-9 items-center rounded-full border border-[var(--border)] px-3 text-xs font-semibold text-[var(--admin-navy)]"
                  >
                    E-mail
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
        {!rows.length ? <li className="px-5 py-4 text-muted">{empty}</li> : null}
      </ul>
    </section>
  );
}
