"use client";

import type { Route } from "next";
import Link from "next/link";
import type { components } from "@event-platform/api-client";
import type { DashboardPanel } from "../lib/dashboard-presentation";
import { PanelState, humanize } from "./dashboard-parts";
import styles from "./dashboard-workspace.module.css";

type Schemas = components["schemas"];
type Progress = { total: number; completed: number; percent: number | null };
const SHOWN = 3;

const captions: Record<string, string> = {
  eventProgress: "event-workspace tasks only",
  marketingProgress: "Campaign activities, excluding cancelled",
};

function ProgressBlock({
  progress,
  label,
  id,
  caption,
}: {
  progress: Progress;
  label: string;
  id?: string | undefined;
  caption?: string | undefined;
}) {
  const percent = progress.percent ?? 0;
  return (
    <>
      <div className={styles.measureValue}>
        <span className={`${styles.measureNumber} tabular-nums`}>
          {progress.completed} / {progress.total}
        </span>
        <span className={styles.subtle}>{label}</span>
      </div>
      <div
        role="img"
        aria-label={`${percent}% complete`}
        className={styles.track}
      >
        <div className={styles.bar} style={{ width: `${percent}%` }} />
      </div>
      {id ? <span className={styles.mono}>{id}</span> : null}
      {caption ? (
        <span className={styles.subtle}>
          {progress.total === 0
            ? `No eligible work · ${caption}`
            : `${percent}% complete · ${caption}`}
        </span>
      ) : null}
    </>
  );
}

/** One measure card of the Analytics section, from its real dashboard card. */
export function AnalyticsMeasure({
  cardKey,
  title,
  panel,
  href,
  onChooseCampaign,
  onRetry,
  refreshing,
}: {
  cardKey: string;
  title: string;
  panel: DashboardPanel;
  href?: Route | undefined;
  onChooseCampaign: () => void;
  onRetry?: (() => void) | undefined;
  refreshing?: boolean | undefined;
}) {
  const data = "data" in panel ? panel.data : undefined;
  const items =
    data && "items" in data
      ? (data.items as (Progress & { id?: string; channel?: string })[])
      : null;
  let body;
  if (panel.state === "selectionRequired") {
    body = (
      <>
        <p className={styles.measureText}>
          Choose a promotion campaign in Filters to see results.
        </p>
        <button
          type="button"
          className={`${styles.outlineButton} ${styles.small}`}
          style={{ marginTop: "auto" }}
          onClick={onChooseCampaign}
        >
          Choose campaign
        </button>
      </>
    );
  } else if (
    panel.state === "unavailable" &&
    panel.code === "DASHBOARD_SELECTION_UNAVAILABLE"
  ) {
    body = (
      <p className={styles.measureText}>
        That promotion campaign is not available in your permitted scope. Choose
        another campaign in Filters.
      </p>
    );
  } else if (!items) {
    body = (
      <span className={styles.subtle}>
        <PanelState
          panel={panel}
          title={title}
          onRetry={onRetry}
          refreshing={refreshing}
        />
      </span>
    );
  } else if (items.length === 0) {
    body = (
      <>
        <p className={styles.measureText}>
          No matching data in your permitted scope. Adjust the filters — this is
          not a permission denial.
        </p>
        {captions[cardKey] ? (
          <span className={styles.subtle}>{captions[cardKey]}</span>
        ) : null}
      </>
    );
  } else if (cardKey === "promotionPerformance") {
    const promotion = data as Schemas["PromotionAnalyticsResponse"];
    body = (
      <>
        <span className={styles.mono}>{promotion.campaignId}</span>
        {promotion.items.map((channel) => (
          <div key={channel.channel} className={styles.section}>
            <ProgressBlock
              progress={channel}
              label={`${humanize(channel.channel)} · completed / planned`}
            />
          </div>
        ))}
      </>
    );
  } else {
    const total =
      data && "total" in data && typeof data.total === "number"
        ? data.total
        : items.length;
    body = (
      <>
        {items.slice(0, SHOWN).map((item) => (
          <div key={item.id} className={styles.section} style={{ gap: 10 }}>
            <ProgressBlock
              progress={item}
              label="completed / eligible"
              id={item.id}
              caption={captions[cardKey]}
            />
          </div>
        ))}
        {total > SHOWN ? (
          <span className={styles.subtle}>
            {total - SHOWN} more in Analytics
          </span>
        ) : null}
      </>
    );
  }
  return (
    <div data-slot="card" className={styles.measure}>
      <h3 className={styles.measureTitle}>{title}</h3>
      {body}
      {panel.state === "partial" ? (
        <span className={styles.subtle}>
          <PanelState
            panel={panel}
            title={title}
            onRetry={onRetry}
            refreshing={refreshing}
          />
        </span>
      ) : null}
      {href && items ? (
        <Link href={href} className={styles.measureLink}>
          Open workspace →
        </Link>
      ) : null}
    </div>
  );
}
