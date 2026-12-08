"use client";

import type { ReactNode } from "react";

import type { ReportDetail } from "../lib/report-presentation";
import type { SectionKey } from "./report-draft-form";
import draftStyles from "./report-draft-form.module.css";
import styles from "./report-draft-details.module.css";

/** Pieces shared by a report's own pages: the draft details page and the
 * reviewer's page. */

export const SECTION_TONES: Record<string, string | undefined> = {
  iconAmber: styles.toneAmber,
  iconBlue: styles.toneBlue,
  iconGreen: styles.toneGreen,
  iconPlum: styles.tonePlum,
};

export function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

export function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The report request failed. Try again.";
}

export function date(ymd: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${ymd}T00:00:00.000Z`).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}

export function days(start: string, end: string): number {
  return (
    Math.round(
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}

/** "Thursday, December 3, 2026", or "Dec 1 – Dec 7, 2026" for a span. */
export function periodText(
  start: string,
  end: string,
  month: "long" | "short",
  weekday: "long" | "short" = "long",
) {
  if (start === end)
    return date(start, {
      weekday,
      month,
      day: "numeric",
      year: "numeric",
    });
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${date(start, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  })} – ${date(end, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** A narrative section's text, trimmed; empty when not written. */
export function sectionText(report: ReportDetail, key: SectionKey): string {
  const value = report[key];
  return typeof value === "string" ? value.trim() : "";
}

/** "Dec 3, 2026 · 10:42 AM EAT" */
export function submittedText(iso: string): string {
  const at = new Date(iso);
  const day = at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Africa/Addis_Ababa",
  });
  const time = at.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Addis_Ababa",
  });
  return `${day} · ${time} EAT`;
}

export function dayText(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Africa/Addis_Ababa",
  });
}

export function lower(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export function Frame({
  children,
  className,
}: {
  children: ReactNode;
  className?: string | undefined;
}) {
  return (
    <div className={cx(draftStyles.root, styles.page, className)}>
      <div className={styles.inner}>{children}</div>
    </div>
  );
}

export function State({
  title,
  alert = false,
  children,
}: {
  title: string;
  alert?: boolean;
  children?: ReactNode;
}) {
  return (
    <section role={alert ? "alert" : undefined} className={styles.state}>
      <h1 className={styles.stateTitle}>{title}</h1>
      {children}
    </section>
  );
}
