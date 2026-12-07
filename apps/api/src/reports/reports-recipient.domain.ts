import type { PlatformRole } from "../common/security/department-access.policy.js";

/**
 * Pure rules for who a report is submitted to. Reports follow the reporting
 * chain Member -> Department Manager or Admin, Department Manager -> Admin,
 * Admin -> Super Admin. The recipient is always an explicit, validated
 * person - never inferred from a department and never "every Admin".
 *
 * - Department Member: their department's active manager, or any active
 *   Admin in the organization.
 * - Department Manager: any active Admin, or (EVE-229, ADR 0008; e.g.
 *   Promotion -> the Marketing Manager) the active manager of the department
 *   that oversees theirs.
 * - Admin: a Super Admin. Auto-selected only when exactly one active Super
 *   Admin exists; with several, the author must choose explicitly.
 * - Super Admin (and accounts without a platform role) have nobody above
 *   them; their reports carry no recipient.
 *
 * A Member or Manager must always choose. Nothing is auto-selected for them,
 * even when only one person is eligible, so a report never reaches an Admin
 * the author did not pick.
 */
export interface ReportRecipientContext {
  authorRole: PlatformRole | null;
  /** Active manager of the report's department, if any. */
  departmentManagerId: string | null;
  /** Active manager of the department overseeing the report's department. */
  overseeingManagerId: string | null;
  /** Every active Admin (organization-wide, whatever their department). */
  activeAdminIds: readonly string[];
  activeSuperAdminIds: readonly string[];
}

export type ReportRecipientResolution =
  | { ok: true; reportToId: string | null }
  | {
      ok: false;
      reason: "not_designated" | "selection_required" | "ineligible";
    };

function unique(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

export function eligibleReportRecipients(
  context: ReportRecipientContext,
): string[] {
  switch (context.authorRole) {
    case "DEPARTMENT_MEMBER":
      return unique([context.departmentManagerId, ...context.activeAdminIds]);
    case "DEPARTMENT_MANAGER":
      return unique([context.overseeingManagerId, ...context.activeAdminIds]);
    case "ADMIN":
      return [...context.activeSuperAdminIds];
    default:
      return [];
  }
}

export function resolveReportRecipient(
  context: ReportRecipientContext,
  explicitReportToId?: string | null,
): ReportRecipientResolution {
  if (context.authorRole === "SUPER_ADMIN" || context.authorRole === null) {
    return { ok: true, reportToId: null };
  }
  const eligible = eligibleReportRecipients(context);
  if (explicitReportToId) {
    return eligible.includes(explicitReportToId)
      ? { ok: true, reportToId: explicitReportToId }
      : { ok: false, reason: "ineligible" };
  }
  if (eligible.length === 0) return { ok: false, reason: "not_designated" };
  // Only an Admin's report to a single Super Admin is selected for them.
  const [only] = eligible;
  if (context.authorRole === "ADMIN" && eligible.length === 1 && only)
    return { ok: true, reportToId: only };
  return { ok: false, reason: "selection_required" };
}

/**
 * Review authority for a report. A report with a recipient is reviewed by that
 * recipient, or by Super Admin as final authority. A report without one
 * (created before per-report recipients) keeps the earlier Super-Admin-only
 * behavior, so Admin and Department Manager gain nothing over existing
 * records. The author-cannot-review rule is checked separately by the caller.
 */
export function canReviewReport(input: {
  actorId: string;
  actorRole: PlatformRole | null;
  reportToId: string | null;
}): boolean {
  if (input.actorRole === "SUPER_ADMIN") return true;
  return input.reportToId !== null && input.reportToId === input.actorId;
}
