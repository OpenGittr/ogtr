// Org-level UTM analysis (phase 5, FEATURES.md §6.3). The API returns one row
// per (utm value, link); this page groups them by value so each dimension
// answers "how many clicks came from X" first, with the per-link split one
// click away.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";

import { ApiError, LIMIT_REACHED, endpoints } from "../lib/api";
import { limitNoticeAction } from "../ext";
import type { UTMAnalysis, UTMCount } from "../lib/types";
import { usePageTitle } from "../lib/usePageTitle";
import {
  EmptyIcon,
  EmptyState,
  ErrorBanner,
  NoticeBanner,
  PageLoader,
  emptyIconPaths,
} from "../components/ui";

type DimensionKey = "source" | "medium" | "campaign";

const DIMENSIONS: {
  key: DimensionKey;
  label: string;
  blurb: string;
  empty: string;
}[] = [
  {
    key: "source",
    label: "Source",
    blurb: "Where clicks come from: the link's utm_source, or the referring site when it has none.",
    empty: "No source data yet.",
  },
  {
    key: "medium",
    label: "Medium",
    blurb: "How clicks arrive: the link's utm_medium, or the visitor's device when it has none.",
    empty: "No medium data yet.",
  },
  {
    key: "campaign",
    label: "Campaign",
    blurb: "Clicks on links tagged with an explicit utm_campaign.",
    empty: "No links carry a utm_campaign yet. Add one when creating a link to compare campaigns here.",
  },
];

/** Rows shown per dimension before "Show all". */
const COLLAPSED_ROWS = 10;

/** Device-derived medium auto-tags are stored as "referrer by <Device>". */
const AUTO_MEDIUM_PREFIX = "referrer by ";

interface LinkClicks {
  linkId: number;
  code: string;
  url: string;
  clicks: number;
}

interface ValueGroup {
  value: string;
  clicks: number;
  links: LinkClicks[];
}

/** Groups (value, link) rows by value, both levels sorted by clicks desc. */
function groupByValue(rows: UTMCount[]): ValueGroup[] {
  const groups = new Map<string, ValueGroup>();

  for (const r of rows) {
    const g = groups.get(r.utm_value) ?? { value: r.utm_value, clicks: 0, links: [] };
    g.clicks += r.clicks;
    g.links.push({ linkId: r.link_id, code: r.code, url: r.url, clicks: r.clicks });
    groups.set(r.utm_value, g);
  }

  const sorted = [...groups.values()].sort((a, b) => b.clicks - a.clicks || a.value.localeCompare(b.value));
  for (const g of sorted) g.links.sort((a, b) => b.clicks - a.clicks);

  return sorted;
}

/** Source the server reports for clicks that arrived with no referrer. */
const DIRECT_SOURCE = "direct";

interface DisplayValue {
  label: string;
  /** Why the value is an auto-tag (badge tooltip); undefined = explicit. */
  autoReason?: string;
}

/** Display form of a value; auto-tags read as plain words with a reason. */
function displayValue(dimension: DimensionKey, value: string): DisplayValue {
  if (dimension === "medium" && value.startsWith(AUTO_MEDIUM_PREFIX)) {
    return { label: value.slice(AUTO_MEDIUM_PREFIX.length), autoReason: "Derived from the visitor's device" };
  }

  if (dimension === "source" && value === DIRECT_SOURCE) {
    return { label: "Direct", autoReason: "Clicks that arrived with no referrer" };
  }

  return { label: value };
}

/** Destination without scheme, "www." or query string — enough to recognise it. */
function shortDestination(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");

    return u.hostname.replace(/^www\./, "") + path;
  } catch {
    return raw;
  }
}

function percent(part: number, total: number): string {
  if (total === 0) return "0%";
  const p = (part / total) * 100;

  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
}

function formatNumber(n: number): string {
  return n.toLocaleString();
}

function StatTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 truncate text-lg font-semibold text-slate-900 dark:text-white" title={value}>
        {value}
      </p>
      {detail && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{detail}</p>}
    </div>
  );
}

function AutoBadge({ reason }: { reason: string }) {
  return (
    <span
      className="ml-2 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400 ring-1 ring-inset ring-slate-200 dark:ring-slate-700"
      title={reason}
    >
      auto
    </span>
  );
}

function ShareBar({ share }: { share: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
      <div
        className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
        style={{ width: `${Math.max(share * 100, 1)}%` }}
      />
    </div>
  );
}

function GroupRow({
  dimension,
  group,
  total,
  expanded,
  onToggle,
}: {
  dimension: DimensionKey;
  group: ValueGroup;
  total: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { label, autoReason } = displayValue(dimension, group.value);
  const linkCount = group.links.length;

  return (
    <li className="border-b border-slate-100 dark:border-slate-800 last:border-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 px-1 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/40 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5rem_4rem] sm:px-2"
        data-testid="utm-group-row"
      >
        <span className="flex min-w-0 items-center">
          <svg
            className={`mr-2 h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? "rotate-90" : ""}`}
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.168 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.5 4.25a.75.75 0 0 1 0 1.08l-4.5 4.25a.75.75 0 0 1-1.06-.02Z"
              clipRule="evenodd"
            />
          </svg>
          <span className="truncate font-medium text-slate-900 dark:text-white" title={group.value}>
            {label}
          </span>
          {autoReason && <AutoBadge reason={autoReason} />}
        </span>

        {/* Share: bar on its own row on mobile, a column from sm up */}
        <span className="col-span-2 flex items-center gap-3 pl-6 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:pl-0">
          <ShareBar share={total === 0 ? 0 : group.clicks / total} />
          <span className="w-9 shrink-0 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {percent(group.clicks, total)}
          </span>
        </span>

        <span className="col-start-2 row-start-1 text-right font-semibold tabular-nums text-slate-900 dark:text-white sm:col-start-3">
          {formatNumber(group.clicks)}
        </span>

        <span className="hidden text-right text-xs tabular-nums text-slate-500 dark:text-slate-400 sm:block">
          {linkCount} {linkCount === 1 ? "link" : "links"}
        </span>
      </button>

      {expanded && (
        <ul
          className="mb-3 ml-7 space-y-px overflow-hidden rounded-lg bg-slate-50 dark:bg-slate-800/40 sm:ml-8"
          data-testid="utm-group-links"
        >
          {group.links.map((l) => (
            <li key={l.linkId} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <RouterLink
                  to={`/links/${l.linkId}`}
                  className="font-mono text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500"
                >
                  /{l.code}
                </RouterLink>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={l.url}>
                  {shortDestination(l.url)}
                </p>
              </div>
              <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {percent(l.clicks, group.clicks)}
              </span>
              <span className="w-12 shrink-0 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                {formatNumber(l.clicks)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function AnalyticsPage() {
  usePageTitle("Analytics");

  const [analysis, setAnalysis] = useState<UTMAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // LIMIT_REACHED (analytics viewing gated by the deployment's policy): the
  // server's message, shown verbatim as a notice in place of the tables.
  const [limitNotice, setLimitNotice] = useState("");

  // The selected dimension lives in the URL (?by=medium) so it survives
  // reloads and can be shared.
  const [params, setParams] = useSearchParams();
  const byParam = params.get("by");
  const dimension: DimensionKey = DIMENSIONS.some((d) => d.key === byParam) ? (byParam as DimensionKey) : "source";

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const selectDimension = (key: DimensionKey) => {
    setParams(key === "source" ? {} : { by: key }, { replace: true });
    setExpanded(new Set());
    setShowAll(false);
  };

  const toggle = (value: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);

      return next;
    });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    setLimitNotice("");

    try {
      setAnalysis(await endpoints.utmAnalysis());
    } catch (err: unknown) {
      setAnalysis(null);

      if (err instanceof ApiError && err.code === LIMIT_REACHED) {
        setLimitNotice(err.message);
      } else {
        setError("Could not load the UTM analysis. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo((): Record<DimensionKey, ValueGroup[]> | null => {
    if (!analysis) return null;

    return {
      source: groupByValue(analysis.source_analysis),
      medium: groupByValue(analysis.medium_analysis),
      campaign: groupByValue(analysis.campaign_analysis),
    };
  }, [analysis]);

  if (loading) return <PageLoader />;

  const allEmpty =
    grouped !== null && grouped.source.length === 0 && grouped.medium.length === 0 && grouped.campaign.length === 0;

  const sum = (gs: ValueGroup[]) => gs.reduce((n, g) => n + g.clicks, 0);

  // Every click gets a source (explicit or auto-tagged), so the source total
  // is the page's click total; campaign covers only explicitly tagged links.
  const totalClicks = grouped ? sum(grouped.source) : 0;

  const topOf = (key: DimensionKey): { value: string; detail?: string } => {
    const gs = grouped?.[key] ?? [];
    const top = gs[0];
    if (!top) return { value: "—" };

    return {
      value: displayValue(key, top.value).label,
      detail: `${formatNumber(top.clicks)} clicks · ${percent(top.clicks, sum(gs))}`,
    };
  };

  const dim = DIMENSIONS.find((d) => d.key === dimension) ?? DIMENSIONS[0];
  const groups = grouped?.[dimension] ?? [];
  const dimTotal = sum(groups);
  const visible = showAll ? groups : groups.slice(0, COLLAPSED_ROWS);

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Clicks across your links, grouped by UTM tag. Per-link click charts live on each link's detail page.
      </p>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {limitNotice && <NoticeBanner message={limitNotice} action={limitNoticeAction} />}

      {allEmpty && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
          <EmptyState
            icon={<EmptyIcon path={emptyIconPaths.chart} />}
            title="No UTM data yet"
            hint="Clicks are tagged automatically as they happen, and links created with explicit UTM parameters report under those. Share a short link to see data here."
            action={
              <RouterLink
                to="/links"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                Go to links
              </RouterLink>
            }
            testid="utm-all-empty"
          />
        </div>
      )}

      {grouped && !allEmpty && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="utm-summary">
            <StatTile label="Clicks" value={formatNumber(totalClicks)} />
            <StatTile label="Top source" {...topOf("source")} />
            <StatTile label="Top medium" {...topOf("medium")} />
            <StatTile label="Top campaign" {...topOf("campaign")} />
          </div>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Group clicks by">
              {DIMENSIONS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  role="tab"
                  aria-selected={dimension === d.key}
                  onClick={() => selectDimension(d.key)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${
                    dimension === d.key
                      ? "bg-indigo-600 text-white ring-indigo-600"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  }`}
                  data-testid={`utm-tab-${d.key}`}
                >
                  {d.label}
                  <span
                    className={`ml-1.5 tabular-nums ${
                      dimension === d.key ? "text-indigo-100" : "text-slate-400 dark:text-slate-500"
                    }`}
                  >
                    {grouped[d.key].length}
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{dim.blurb}</p>

            {groups.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400" data-testid="utm-empty">
                {dim.empty}
              </p>
            ) : (
              <>
                <div
                  className="mt-4 hidden grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5rem_4rem] gap-x-4 border-b border-slate-200 dark:border-slate-800 px-2 pb-2 text-xs font-medium text-slate-500 dark:text-slate-400 sm:grid"
                  aria-hidden="true"
                >
                  <span className="pl-6">{dim.label}</span>
                  <span>Share of clicks</span>
                  <span className="text-right">Clicks</span>
                  <span className="text-right">Links</span>
                </div>
                <ul className="mt-2 sm:mt-0" data-testid={`utm-groups-${dimension}`}>
                  {visible.map((g) => (
                    <GroupRow
                      key={g.value}
                      dimension={dimension}
                      group={g}
                      total={dimTotal}
                      expanded={expanded.has(g.value)}
                      onToggle={() => toggle(g.value)}
                    />
                  ))}
                </ul>

                {groups.length > COLLAPSED_ROWS && (
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    className="mt-3 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500"
                  >
                    {showAll ? "Show top 10" : `Show all ${groups.length}`}
                  </button>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
