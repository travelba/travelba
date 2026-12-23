import { ADMIN_PAGE_SIZE, pageCount, pageRange, parsePage, type SearchParamValue } from "@/lib/crm/admin-list";
import { gpsCityKey, gpsSameCity } from "./gps-match";

export const REVIEW_PAGE_SIZE = ADMIN_PAGE_SIZE;

export type ProposedReviewQuery = {
  page: number;
  limit: number;
  offset: number;
  city: string;
  minConfidence: number | null;
};

export type ProposedReviewList = {
  rows: unknown[];
  total: number;
  remaining: number;
  page: number;
  pageSize: number;
  pages: number;
};

function first(value: SearchParamValue) {
  return Array.isArray(value) ? value[0] : value;
}

function parseConfidence(value: SearchParamValue) {
  const raw = (first(value) || "").trim().replace(",", ".");
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  const unit = parsed > 1 ? parsed / 100 : parsed;
  if (unit < 0 || unit > 1) return null;
  return Math.round(unit * 1000) / 1000;
}

/** Lit `page`, `ville` et `confiance` de l’écran de revue. */
export function parseProposedReviewQuery(input: {
  page?: SearchParamValue;
  ville?: SearchParamValue;
  city?: SearchParamValue;
  confiance?: SearchParamValue;
  limit?: SearchParamValue;
  offset?: SearchParamValue;
}): ProposedReviewQuery {
  const page = parsePage(input.page);
  const limitRaw = Number.parseInt(first(input.limit) || "", 10);
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(limitRaw, 100) : REVIEW_PAGE_SIZE;
  const offsetRaw = Number.parseInt(first(input.offset) || "", 10);
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : pageRange(page, limit).from;
  const city = (first(input.ville) || first(input.city) || "").trim();
  return {
    page: Math.floor(offset / limit) + 1,
    limit,
    offset,
    city,
    minConfidence: parseConfidence(input.confiance),
  };
}

export function reviewCityMatches(filter: string, cities: Array<string | null | undefined>) {
  const needle = filter.trim();
  if (!needle) return true;
  return cities.some((city) => {
    const value = (city || "").trim();
    if (!value) return false;
    if (gpsSameCity(needle, value)) return true;
    return gpsCityKey(value).includes(gpsCityKey(needle)) || value.toLowerCase().includes(needle.toLowerCase());
  });
}

export function paginateProposedReviews<T>(rows: T[], query: ProposedReviewQuery) {
  const total = rows.length;
  const pages = pageCount(total, query.limit);
  const page = Math.min(Math.max(1, query.page), pages);
  const offset = (page - 1) * query.limit;
  const slice = rows.slice(offset, offset + query.limit);
  return {
    rows: slice,
    total,
    remaining: Math.max(0, total - offset - slice.length),
    page,
    pageSize: query.limit,
    pages,
    offset,
  };
}
