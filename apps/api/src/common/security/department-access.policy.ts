import type { PermissionScope } from "../../generated/prisma/client.js";

export const PLATFORM_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "DEPARTMENT_MANAGER",
  "DEPARTMENT_MEMBER",
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_DEPARTMENTS = [
  "Production",
  "Marketing",
  "Promotion",
  "Manager / Event & Office Manager",
  "HR & Executive Officer",
] as const;

/** Legacy row names remain readable during the staged, non-destructive migration. */
export function platformRole(name: string): PlatformRole | null {
  switch (name) {
    case "Super Admin":
    case "SUPER_ADMIN":
      return "SUPER_ADMIN";
    case "Admin":
    case "ADMIN":
      return "ADMIN";
    case "Department Manager":
    case "DEPARTMENT_MANAGER":
      return "DEPARTMENT_MANAGER";
    case "Team Member":
    case "Department Member":
    case "DEPARTMENT_MEMBER":
      return "DEPARTMENT_MEMBER";
    default:
      return null;
  }
}

export function supportedDepartment(name: string): boolean {
  return PLATFORM_DEPARTMENTS.some((department) => department === name);
}

export interface DepartmentAccessContext {
  role: PlatformRole | null;
  department: { id: string; name: string; active: boolean } | null;
}

/** The one department name this helper (and every HR-only feature) checks against. */
export const HR_EXECUTIVE_OFFICER_DEPARTMENT = "HR & Executive Officer";

/**
 * Whether the caller is specifically the manager of the HR & Executive
 * Officer department - the shared, service-layer-only boundary Employee
 * Management and Letters/Documents both enforce. The RBAC catalog has no
 * per-department branching, so `letter.*`/`document.*`/`employee.*` keys are
 * granted generically to every Department Manager; this check is what makes
 * that grant resolve to real access for exactly one department and stay
 * inert for every other one. It does not include Super Admin - callers
 * combine it with their own organization-scope grant check for that case.
 */
export function isHrExecutiveOfficerManager(
  context: DepartmentAccessContext,
): boolean {
  return (
    context.role === "DEPARTMENT_MANAGER" &&
    context.department?.active === true &&
    context.department.name === HR_EXECUTIVE_OFFICER_DEPARTMENT
  );
}

/** The department whose manager is the "Production Manager" for talent assignment. */
export const PRODUCTION_DEPARTMENT = "Production";

/** The department that sends creative requests to Production (EVE-232). */
export const PROMOTION_DEPARTMENT = "Promotion";

/**
 * Whether the caller is the manager of the Production department. There is no
 * separate Production Manager role: this is an existing Department Manager
 * whose department is Production. It grants nothing by itself. Talent access
 * combines it with the department of the work item and that work's existing
 * grant (`project.assign` for productions, `event.update` for events), so it
 * never widens access beyond the manager's own department.
 */
export function isProductionManager(context: DepartmentAccessContext): boolean {
  return (
    context.role === "DEPARTMENT_MANAGER" &&
    context.department?.active === true &&
    context.department.name === PRODUCTION_DEPARTMENT
  );
}

/**
 * The only keys department oversight (EVE-229, ADR 0008) ever widens. Every
 * one is a read, plus `report.review`, which only lets the overseeing manager
 * load a report: `canReviewReport` still limits the decision to the report's
 * recipient. A key outside this list never reaches an overseen department, so
 * oversight can never create, change, assign, transition or delete anything.
 */
export const OVERSIGHT_READ_PERMISSION_KEYS = [
  "campaign.read",
  "campaign.budget.read",
  "task.read",
  "partner.read",
  "expense.read",
  "report.read",
  "report.review",
  "creative_request.read",
] as const;

const OVERSIGHT_READ_KEY_SET: ReadonlySet<string> = new Set(
  OVERSIGHT_READ_PERMISSION_KEYS,
);

export function isOversightReadKey(permissionKey: string): boolean {
  return OVERSIGHT_READ_KEY_SET.has(permissionKey);
}

/**
 * Whether the caller is in a position to oversee other departments: an active
 * Department Manager who is the recorded manager of their own active
 * department. Team members, Admins and Super Admin never use oversight (Super
 * Admin and Admin already read through their organization grants).
 */
export function canOverseeDepartments(
  context: DepartmentAccessContext,
  managedDepartmentIds: readonly string[],
): boolean {
  return (
    context.role === "DEPARTMENT_MANAGER" &&
    context.department?.active === true &&
    managedDepartmentIds.includes(context.department.id)
  );
}

interface Grant {
  permissionKey: string;
  scope: PermissionScope;
}

/**
 * The only keys an Admin may hold at organization scope. Admin is a
 * department employee whose coordination reach is explicit rather than
 * inherited from Super Admin, so this allow-list - not the role row - is the
 * real ceiling: `constrainDepartmentGrants` drops every other organization or
 * management grant even if the role is edited through role administration.
 * Nothing here touches users, roles, settings, audit, HR-only features,
 * expense approval, or task, meeting or document deletion. Event management is
 * organization-wide for Admin, which includes deleting events and managing
 * event budgets (event.budget.*, sensitive per PC-04).
 */
export const ADMIN_ORGANIZATION_PERMISSION_KEYS = [
  "task.create",
  "task.read",
  "task.assign",
  "task.update",
  "task.review",
  "task.comment.create",
  "task.attachment.create",
  "report.create",
  "report.submit",
  "report.read",
  "report.review",
  "report.attachment.create",
  "analytics.management.read",
  "analytics.department_performance.read",
  "dashboard.management.read",
  "department.read",
  "team.read",
  // Talent Management: Admin is organization-wide for talent (TAL-PERM). These
  // are the only talent keys an Admin holds, and they reach only talent records
  // and talent-side assignment tools.
  "talent.create",
  "talent.read",
  "talent.update",
  "talent.transition_status",
  "talent.assign",
  "talent.manage_activities",
  // Event Management: Admin manages every event across all departments,
  // including budgets. Budget keys are sensitive (PC-04); they are granted only
  // to Super Admin and Admin, never to other roles.
  "event.create",
  "event.read",
  "event.update",
  "event.delete",
  "event.assign_manager",
  "event.assign_teams",
  "event.transition_status",
  "event.budget.read",
  "event.budget.update",
  // Promotion campaign approval (EVE-229): Admin reads campaigns to approve
  // them, and `CampaignsService.transition` lets an Admin make only the
  // PLANNED -> APPROVED promotion move. Admin cannot create, edit, assign,
  // budget, activate, pause, complete, cancel or delete a campaign.
  "campaign.read",
  "campaign.transition_status",
] as const;

const ADMIN_ORGANIZATION_KEY_SET: ReadonlySet<string> = new Set(
  ADMIN_ORGANIZATION_PERMISSION_KEYS,
);

/**
 * Organization-wide reads every role holds: anyone in an active supported
 * department views every event and every talent profile. Granted through
 * `BASELINE_GRANTS`; this list is what lets a Department Manager or Member
 * keep them at ORGANIZATION scope.
 */
export const ORGANIZATION_READ_FOR_EVERYONE_KEYS = [
  "event.read",
  "talent.read",
] as const;

const ORGANIZATION_READ_FOR_EVERYONE_SET: ReadonlySet<string> = new Set(
  ORGANIZATION_READ_FOR_EVERYONE_KEYS,
);

/**
 * Creating and changing events and talent belongs to Super Admin and Admin
 * only. A Department Manager or Member never holds these at any scope, even
 * when a role row (an older seed, or an edit through role administration)
 * still grants one - this list, not the role row, is the ceiling.
 */
export const EVENT_TALENT_MANAGEMENT_KEYS = [
  "event.create",
  "event.update",
  "event.delete",
  "event.assign_manager",
  "event.assign_teams",
  "event.transition_status",
  "event.budget.update",
  "talent.create",
  "talent.update",
  "talent.transition_status",
  "talent.assign",
  "talent.manage_activities",
] as const;

const EVENT_TALENT_MANAGEMENT_SET: ReadonlySet<string> = new Set(
  EVENT_TALENT_MANAGEMENT_KEYS,
);

/** A permission row cannot turn a department account into an organization administrator. */
export function constrainDepartmentGrants(
  context: DepartmentAccessContext,
  grants: readonly Grant[],
): Grant[] {
  if (context.role === "SUPER_ADMIN") return [...grants];
  // Admin is organization-wide and exempt from the department requirement, so
  // an Admin with no department, or an unsupported one, keeps its allow-listed
  // organization grants. Other roles still need an active supported department.
  const departmentOk =
    !!context.department?.active &&
    supportedDepartment(context.department.name);
  if (!context.role || (context.role !== "ADMIN" && !departmentOk)) {
    return grants.filter(
      (grant) =>
        grant.scope === "SELF" &&
        ["profile.read", "profile.update"].includes(grant.permissionKey),
    );
  }
  return grants.filter((grant) => {
    if (
      context.role !== "ADMIN" &&
      EVENT_TALENT_MANAGEMENT_SET.has(grant.permissionKey)
    )
      return false;
    if (grant.scope === "ORGANIZATION" || grant.scope === "MANAGEMENT") {
      if (
        grant.scope === "ORGANIZATION" &&
        departmentOk &&
        ORGANIZATION_READ_FOR_EVERYONE_SET.has(grant.permissionKey)
      )
        return true;
      return (
        context.role === "ADMIN" &&
        grant.scope === "ORGANIZATION" &&
        ADMIN_ORGANIZATION_KEY_SET.has(grant.permissionKey)
      );
    }
    // A department-scoped grant needs a department to scope to.
    if (grant.scope === "DEPARTMENT" && !departmentOk) return false;
    if (context.role === "DEPARTMENT_MEMBER") return grant.scope === "SELF";
    return true;
  });
}
