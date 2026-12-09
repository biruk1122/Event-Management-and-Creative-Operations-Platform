"use client";

import {
  keepPreviousData,
  useIsFetching,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatInZone } from "@/lib/app-timezone";
import {
  fetchDelivery,
  fetchDepartmentNames,
  fetchOverview,
  fetchPeopleNames,
} from "../api/analytics-gateway";
import {
  ANALYTICS_TIME_ZONE,
  currentMonth,
  monthsLabel,
  PRESETS,
  presetRange,
  rangeError,
  rangeLabel,
  readView,
  viewQuery,
  type AnalyticsView,
  type DeliveryView,
  type MonthRange,
} from "../lib/analytics-period";
import type {
  AnalyticsAbilities,
  Overview,
} from "../lib/analytics-presentation";
import { DeliveryTable, type DeliveryRow } from "./analytics-delivery";
import {
  CalendarIcon,
  ExportIcon,
  RefreshIcon,
  ShieldIcon,
} from "./analytics-icons";
import { KpiBento, MonthlyActivity } from "./analytics-overview";
import s from "./analytics-page.module.css";

const KEY = "analytics";

export interface AnalyticsPageProps {
  abilities: AnalyticsAbilities;
  userId: string;
  /** The caller's own department, for the scope notice. */
  department: { id: string; name: string } | null;
  /** Grants that allow name lookups; IDs are shown without them. */
  canReadDepartments: boolean;
  canReadPeople: boolean;
}

/** The Analytics page: KPIs, monthly activity and delivery, each read in the
 * scope the server grants the caller, for whole East Africa Time months. */
export function AnalyticsPage(props: AnalyticsPageProps) {
  const { abilities } = props;
  const router = useRouter();
  const params = useSearchParams();
  const client = useQueryClient();
  const [now] = useState(() => new Date());
  const read = readView(params, abilities.employees, now);
  // Only organization readers may narrow by department; for anyone else a
  // department in the URL is ignored, never requested.
  const view = abilities.organization ? read : { ...read, departmentId: "" };
  const current = currentMonth(now);

  const navigate = (next: Partial<AnalyticsView>) => {
    const merged = { ...view, ...next };
    router.replace(`/analytics${viewQuery(merged)}` as Route, {
      scroll: false,
    });
  };

  const rangeKey = [view.range.from, view.range.to] as const;
  const overview = useQuery({
    queryKey: [KEY, "overview", ...rangeKey, view.departmentId],
    queryFn: ({ signal }) =>
      fetchOverview(view.range, view.departmentId, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const views: DeliveryView[] = [
    ...(abilities.departments ? (["departments"] as const) : []),
    ...(abilities.employees ? (["employees"] as const) : []),
  ];
  const tables = views.length > 0;
  // An organization reader who picked a department in the header sees that
  // department's row unless they typed another ID into the table filter.
  const subjectId =
    view.subjectId ||
    (view.delivery === "departments" ? view.departmentId : "");
  const delivery = useQuery({
    queryKey: [
      KEY,
      "delivery",
      view.delivery,
      ...rangeKey,
      subjectId,
      view.page,
      view.pageSize,
    ],
    queryFn: ({ signal }) =>
      fetchDelivery(
        {
          view: view.delivery,
          range: view.range,
          subjectId,
          page: view.page,
          pageSize: view.pageSize,
        },
        signal,
      ),
    enabled: tables,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const departmentNames = useQuery({
    queryKey: [KEY, "names", "departments"],
    queryFn: ({ signal }) => fetchDepartmentNames(signal),
    enabled: props.canReadDepartments,
    staleTime: 5 * 60_000,
  });
  const peopleNames = useQuery({
    queryKey: [KEY, "names", "people"],
    queryFn: ({ signal }) => fetchPeopleNames(signal),
    enabled: props.canReadPeople && view.delivery === "employees",
    staleTime: 5 * 60_000,
  });
  const names =
    (view.delivery === "departments" ? departmentNames : peopleNames).data ??
    new Map<string, string>();

  const fetching = useIsFetching({ queryKey: [KEY] }) > 0;
  const refreshAll = () => void client.invalidateQueries({ queryKey: [KEY] });
  const refreshOverview = () =>
    void client.invalidateQueries({ queryKey: [KEY, "overview"] });
  const refreshDelivery = () =>
    void client.invalidateQueries({ queryKey: [KEY, "delivery"] });

  const departmentOptions = [...(departmentNames.data ?? new Map())]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const departmentName = (id: string | null) =>
    id
      ? (departmentNames.data?.get(id) ??
        (props.department?.id === id ? props.department.name : null))
      : null;

  const ownRow: DeliveryRow[] | null = overview.data
    ? [{ id: props.userId, ...overview.data.counts }]
    : null;

  return (
    <div className={s.page}>
      <section className={s.header}>
        <div className={s.intro}>
          <span className={s.eyebrow}>INSIGHTS</span>
          <h1 className={s.title}>Management analytics</h1>
          <p className={s.lede}>
            Transparent work counts and delivery rates. No employee ranking or
            inferred ROI.
          </p>
        </div>
        <div className={s.controls}>
          <div className={s.controlRow}>
            <div className={s.segmented} role="group" aria-label="Period">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={s.segment}
                  aria-pressed={view.preset === preset}
                  onClick={() =>
                    navigate({
                      preset,
                      range: presetRange(preset, now),
                      page: 1,
                    })
                  }
                >
                  {preset}
                </button>
              ))}
            </div>
            <RangePicker
              range={view.range}
              custom={view.preset === null}
              onApply={(range) => navigate({ preset: null, range, page: 1 })}
            />
            {abilities.organization && departmentOptions.length > 0 && (
              <label>
                <span className={s.srOnly}>Department</span>
                <select
                  className={s.selectField}
                  value={view.departmentId}
                  onChange={(event) =>
                    navigate({
                      departmentId: event.target.value,
                      subjectId: "",
                      page: 1,
                    })
                  }
                >
                  <option value="">All departments</option>
                  {departmentOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className={s.primaryButton}
              onClick={refreshAll}
              disabled={fetching}
            >
              <RefreshIcon className={fetching ? s.spinning : undefined} />
              Refresh all
            </button>
            <button
              type="button"
              className={s.exportButton}
              disabled
              aria-describedby="analytics-export-note"
            >
              <ExportIcon />
              Export
            </button>
          </div>
          <span id="analytics-export-note" className={s.note}>
            {overview.data
              ? `Refreshed ${formatInZone(
                  overview.data.asOf,
                  { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
                  ANALYTICS_TIME_ZONE,
                )} EAT · `
              : ""}
            live current state · export coming in a later release
          </span>
        </div>
      </section>

      <ScopeNotice
        overview={overview.data}
        departmentName={departmentName(overview.data?.departmentId ?? null)}
      />

      {overview.isError ? (
        <div role="alert" className={s.errorBox}>
          <span>{overview.error.message}</span>
          <button type="button" onClick={refreshOverview}>
            Try again
          </button>
        </div>
      ) : overview.data ? (
        <>
          <KpiBento
            overview={overview.data}
            self={overview.data.scope === "self"}
          />
          <MonthlyActivity
            overview={overview.data}
            monthsLabel={monthsLabel(view.range)}
            current={current}
            refreshing={overview.isFetching}
            onRefresh={refreshOverview}
          />
        </>
      ) : (
        <div role="status" aria-label="Loading analytics">
          <div className={s.bento}>
            <div
              className={s.skeleton}
              style={{ flex: "2 1 420px", height: 232 }}
            />
            <div
              className={s.skeleton}
              style={{ flex: "3 1 520px", height: 232 }}
            />
          </div>
          <div
            className={s.skeleton}
            style={{ height: 420, marginTop: 28, borderRadius: 24 }}
          />
        </div>
      )}

      {tables ? (
        <DeliveryTable
          views={views}
          view={view.delivery}
          onView={(delivery) => navigate({ delivery, subjectId: "", page: 1 })}
          rows={delivery.data?.items ?? null}
          total={delivery.data?.total ?? 0}
          page={view.page}
          pageSize={view.pageSize}
          onPage={(page) => navigate({ page })}
          onPageSize={(pageSize) => navigate({ pageSize, page: 1 })}
          subjectId={view.subjectId}
          onSubject={(id) => navigate({ subjectId: id, page: 1 })}
          filterable
          names={names}
          ownId={props.userId}
          error={delivery.isError ? delivery.error.message : null}
          refreshing={delivery.isFetching}
          onRefresh={refreshDelivery}
        />
      ) : (
        overview.data && (
          <DeliveryTable
            views={["employees"]}
            view="employees"
            onView={() => undefined}
            rows={ownRow}
            total={1}
            page={1}
            pageSize={25}
            onPage={() => undefined}
            onPageSize={() => undefined}
            subjectId=""
            onSubject={() => undefined}
            filterable={false}
            names={names}
            ownId={props.userId}
            error={null}
            refreshing={overview.isFetching}
            onRefresh={refreshOverview}
          />
        )
      )}
    </div>
  );
}

function ScopeNotice({
  overview,
  departmentName,
}: {
  overview: Overview | undefined;
  departmentName: string | null;
}) {
  let scope =
    "Each measure uses its own server-authorized grant. Department grants may limit results to your current department.";
  if (overview?.scope === "organization")
    scope = "Organization-wide: every department's work.";
  else if (overview?.scope === "department")
    scope = `One department only: ${departmentName ?? "your department"}. Projects have no owning department, so they are not counted here.`;
  else if (overview?.scope === "self")
    scope =
      "Your own assigned tasks only. Events, projects, productions and campaigns are counted for managers.";
  return (
    <div className={s.notice}>
      <div className={s.noticeIcon}>
        <ShieldIcon />
      </div>
      <p className={s.noticeText}>
        <strong>Work delivery scope.</strong> {scope} All dates are East Africa
        Time (EAT); end dates are excluded.
      </p>
    </div>
  );
}

function RangePicker({
  range,
  custom,
  onApply,
}: {
  range: MonthRange;
  custom: boolean;
  onApply: (range: MonthRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  const error = rangeError(draft);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(range);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={s.outlineButton}
          aria-pressed={custom}
          aria-label={`Date range: ${rangeLabel(range)}. Choose custom months`}
        >
          <CalendarIcon />
          {rangeLabel(range)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className={s.popover}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (error) return;
            onApply(draft);
            setOpen(false);
          }}
          style={{ display: "contents" }}
        >
          <p className={s.popoverTitle}>Custom months</p>
          <p className={s.popoverHint}>
            Whole East Africa Time months, 1 to 12. The end month is included.
          </p>
          <div className={s.monthFields}>
            <label className={s.fieldLabel}>
              From
              <input
                type="month"
                className={s.monthInput}
                value={draft.from}
                onChange={(event) =>
                  setDraft({ ...draft, from: event.target.value })
                }
              />
            </label>
            <label className={s.fieldLabel}>
              To
              <input
                type="month"
                className={s.monthInput}
                value={draft.to}
                onChange={(event) =>
                  setDraft({ ...draft, to: event.target.value })
                }
              />
            </label>
          </div>
          {error && (
            <p role="alert" className={s.fieldError}>
              {error}
            </p>
          )}
          <div className={s.popoverActions}>
            <button
              type="button"
              className={s.outlineButton}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={s.primaryButton}
              disabled={Boolean(error)}
            >
              Apply
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
