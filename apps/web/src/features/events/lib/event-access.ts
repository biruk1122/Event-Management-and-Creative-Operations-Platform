import type { CurrentAccess } from "@/features/auth/api/access-queries";

/**
 * Event authorization mirrors `EventsService`: every route names the exact
 * `event.*` key, and the backend resolves scope server-side. Every role reads
 * every event (a baseline organization-wide `event.read`); only Super Admin
 * and Admin hold the create and change keys, so everyone else gets a
 * read-only surface. A Department Manager still reads their own department's
 * event budgets at department scope.
 * This check only needs to know the caller holds the key at *some* scope the
 * backend accepts; which events that scope actually returns is resolved by
 * the API, never guessed here.
 */
type Grant = CurrentAccess["grants"][number];

function holdsAny(grants: readonly Grant[], key: string): boolean {
  return grants.some(
    (grant) =>
      grant.permissionKey === key &&
      (grant.scope === "ORGANIZATION" || grant.scope === "DEPARTMENT"),
  );
}

/** Whether the caller may read events at all. */
export function canReadEvents(access: CurrentAccess): boolean {
  return holdsAny(access.grants, "event.read");
}

export interface EventAbilities {
  canCreate: boolean;
  canUpdate: boolean;
  canTransition: boolean;
  canAssignManager: boolean;
  canAssignTeams: boolean;
  canReadBudget: boolean;
  canUpdateBudget: boolean;
  canDelete: boolean;
  /** Choosing an event's department is organization-wide only (Super Admin
   * and Admin), matching `EventsService`. */
  canChooseDepartment: boolean;
  /** EOM-01 cross-department coordination: "you can already read this event"
   * plus "you hold campaign.read/project.read at any scope" - narrower than,
   * and independent from, the Campaigns/Projects pages' own org-only gate. */
  canSeeLinkedCampaigns: boolean;
  canSeeLinkedProductions: boolean;
}

/** The caller's write abilities across the event surface (organization or
 * department scope - see the module doc comment). */
export function eventAbilities(access: CurrentAccess): EventAbilities {
  const can = (key: string) => holdsAny(access.grants, key);
  const holdsAnyScope = (key: string) =>
    access.grants.some((grant) => grant.permissionKey === key);
  return {
    canCreate: can("event.create"),
    canUpdate: can("event.update"),
    canTransition: can("event.transition_status"),
    canAssignManager: can("event.assign_manager"),
    canAssignTeams: can("event.assign_teams"),
    canReadBudget: can("event.budget.read"),
    canUpdateBudget: can("event.budget.update"),
    canDelete: can("event.delete"),
    canChooseDepartment: access.grants.some(
      (grant) =>
        grant.permissionKey === "event.update" &&
        grant.scope === "ORGANIZATION",
    ),
    canSeeLinkedCampaigns: holdsAnyScope("campaign.read"),
    canSeeLinkedProductions: holdsAnyScope("project.read"),
  };
}
