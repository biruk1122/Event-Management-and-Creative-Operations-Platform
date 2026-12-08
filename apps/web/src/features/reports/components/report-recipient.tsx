"use client";

import { useState } from "react";

import { Label } from "@/components/ui/label";

import type { ReportDetail } from "../lib/report-presentation";

export type ReportRecipientRole =
  "DEPARTMENT_MANAGER" | "ADMIN" | "SUPER_ADMIN";

export interface ReportRecipient {
  id: string;
  name: string;
  role?: ReportRecipientRole;
}

const RECIPIENT_GROUPS: readonly {
  role: ReportRecipientRole;
  label: string;
  single: string;
}[] = [
  {
    role: "DEPARTMENT_MANAGER",
    label: "Department Manager",
    single: "Department Manager",
  },
  { role: "ADMIN", label: "Admin", single: "Admin" },
  { role: "SUPER_ADMIN", label: "Super Admin", single: "Super Admin" },
];

/** Who a report goes to when its author submits it. Shared by the Reports
 * page's detail panel and the draft details page. */
export function useRecipientChoice(
  report: Pick<ReportDetail, "reviews">,
  recipients: readonly ReportRecipient[],
  isSuperAdmin: boolean,
) {
  // null until the author picks; see `returnedBy` for the default.
  const [submitTo, setSubmitTo] = useState<string | null>(null);
  // A returned report goes back to the reviewer who asked for changes,
  // while they can still receive it; the author may pick someone else.
  const returnedBy = report.reviews
    .filter((review) => review.outcome === "CHANGES_REQUESTED")
    .toSorted((a, b) =>
      b.reviewedAt.localeCompare(a.reviewedAt),
    )[0]?.reviewerId;
  const picked =
    submitTo ??
    (returnedBy && recipients.some((person) => person.id === returnedBy)
      ? returnedBy
      : "");
  const chosen =
    // Only a lone Super Admin (an Admin's only possible recipient) is chosen
    // for the author; everyone else must pick explicitly.
    recipients.length === 1 && recipients[0]?.role === "SUPER_ADMIN"
      ? (recipients[0]?.id ?? "")
      : picked;
  const needsRecipient = !isSuperAdmin;
  return {
    picked,
    setPicked: setSubmitTo,
    chosen,
    needsRecipient,
    ready: !needsRecipient || chosen !== "",
  };
}

/** The "Submit to" choice, or why there is none. */
export function ReportRecipientPicker({
  recipients,
  loading,
  value,
  busy,
  onChange,
  textClassName = "text-muted-foreground text-sm",
  selectClassName = "border-input bg-background focus-visible:ring-ring h-9 w-full max-w-sm rounded-md border px-3 text-sm focus-visible:ring-2",
  labelClassName,
}: {
  recipients: readonly ReportRecipient[];
  loading: boolean;
  value: string;
  busy: boolean;
  onChange: (id: string) => void;
  textClassName?: string | undefined;
  selectClassName?: string | undefined;
  labelClassName?: string | undefined;
}) {
  if (loading)
    return <p className={textClassName}>Checking who receives this report…</p>;
  if (recipients.length === 0)
    return (
      <p role="status" className={textClassName}>
        No one is available to receive this report yet. Ask Super Admin to make
        sure an active Admin exists.
      </p>
    );
  if (recipients.length === 1 && recipients[0]?.role === "SUPER_ADMIN")
    return (
      <p className={textClassName}>
        Will be submitted to {recipients[0]?.name}.
      </p>
    );
  return (
    <>
      <Label htmlFor="report-submit-to" className={labelClassName}>
        Submit to
      </Label>
      <select
        id="report-submit-to"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={busy}
        className={selectClassName}
      >
        <option value="">Choose a recipient…</option>
        {RECIPIENT_GROUPS.map((group) => {
          const people = recipients.filter(
            (person) => person.role === group.role,
          );
          return people.length === 0 ? null : (
            <optgroup key={group.role} label={group.label}>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} ({group.single})
                </option>
              ))}
            </optgroup>
          );
        })}
        {recipients
          .filter((person) => !person.role)
          .map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
      </select>
    </>
  );
}
