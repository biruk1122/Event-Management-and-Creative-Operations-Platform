import type { components } from "@event-platform/api-client";

import { formatInZone } from "@/lib/app-timezone";

export type Event = components["schemas"]["EventResponse"];
/** Headline counts for the listing tiles. */
export type EventSummary = components["schemas"]["EventSummaryResponse"];
/** Completed and total linked tasks for one event. */
export type EventProgress = components["schemas"]["EventProgress"];
/** The figures behind the workspace Overview tiles. */
export type EventOverview = components["schemas"]["EventOverviewResponse"];
export type EventMilestone = components["schemas"]["EventMilestoneResponse"];
export type EventMilestoneStatus = EventMilestone["status"];
/** One line of the event's activity feed. */
export type EventActivity = components["schemas"]["EventActivityResponse"];
/** Columns the listing can be sorted by (the API's `sort` values). */
export type EventSortField = "startAt" | "name" | "status" | "createdAt";
export type PaginatedEvents = components["schemas"]["PaginatedEventsResponse"];
export type EventBudget = components["schemas"]["EventBudgetResponse"];
export type EventBudgetSummary =
  components["schemas"]["EventBudgetSummaryResponse"];
export type EventPersonSummary = components["schemas"]["EventPersonSummary"];
export type EventTeamSummary = components["schemas"]["EventTeamSummary"];
/** EOM-01 cross-department coordination: the campaigns/productions linked to
 * an event, shown read-only on its detail dialog. */
export type LinkedCampaign = components["schemas"]["CampaignResponse"];
export type LinkedProduction = components["schemas"]["ProductionResponse"];

/** The classification of an event. Mirrors the API `eventType` enum (SRS 5.5). */
export type EventType = Event["eventType"];

/** The event lifecycle state. Mirrors the API `status` enum (SRS 5.5). */
export type EventStatus = Event["status"];

export const EVENT_TYPES: readonly EventType[] = [
  "FILM_PREMIERE",
  "CONCERT",
  "ALBUM_RELEASE",
  "PRODUCT_LAUNCH",
  "CORPORATE_EVENT",
  "PROMOTIONAL_EVENT",
  "OTHER",
];

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  FILM_PREMIERE: "Film premiere",
  CONCERT: "Concert",
  ALBUM_RELEASE: "Album release",
  PRODUCT_LAUNCH: "Product launch",
  CORPORATE_EVENT: "Corporate event",
  PROMOTIONAL_EVENT: "Promotional event",
  OTHER: "Other event",
};

export const EVENT_STATUSES: readonly EventStatus[] = [
  "PLANNING",
  "READY",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
];

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  PLANNING: "Planning",
  READY: "Ready",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

/**
 * The lifecycle moves the transition control offers from each state. Mirrors
 * the graph `EventsService` enforces (SRS 5.5): `COMPLETED` and `CANCELLED` are
 * terminal. Whether every event must pass through `READY`, and who may make a
 * move, are open in OD-05 and owned by the API.
 */
export const NEXT_STATUSES: Record<EventStatus, readonly EventStatus[]> = {
  PLANNING: ["READY", "IN_PROGRESS", "CANCELLED"],
  READY: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

/**
 * A user the manager control can offer. The events API has no "assignable
 * users" route, so EVT-05 sources this from `GET /users`; the seam returns a
 * small fixture set.
 */
export interface AssignableUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

/**
 * A team the "assign team" control can offer. EVT-05 sources this from
 * `GET /teams`; the seam returns a small fixture set.
 */
export interface AssignableTeam {
  id: string;
  name: string;
}

/** A department name to resolve `Event.departmentId` for display (EOM-01).
 * Sourced from `GET /departments`, which a department-scoped caller sees
 * scoped to their own department - the lookup never shows more than the
 * caller could already read directly. */
export interface AssignableDepartment {
  id: string;
  name: string;
  /** Only an active department can be chosen for an event; a deactivated one
   * still resolves an existing event's department name. */
  active: boolean;
}

/** The person's name, or their email when no name is on file. */
export function personName(
  person: Pick<EventPersonSummary, "firstName" | "lastName" | "email">,
): string {
  const parts = [person.firstName, person.lastName].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(" ") : person.email;
}

/** The human label for an event type. */
export function eventTypeLabel(type: EventType): string {
  return EVENT_TYPE_LABELS[type];
}

/** The human label for an event lifecycle state. */
export function eventStatusLabel(status: EventStatus): string {
  return EVENT_STATUS_LABELS[status];
}

/**
 * A short, human schedule summary for a row. Dates render in the viewer's
 * locale; a one-sided range shows the known end. EVT-05 may refine the
 * timezone presentation (OD-15).
 */
export function scheduleSummary(
  event: Pick<Event, "startAt" | "endAt">,
): string {
  const fmt = (iso: string): string =>
    formatInZone(iso, { year: "numeric", month: "short", day: "numeric" });
  if (event.startAt && event.endAt) {
    return `${fmt(event.startAt)} – ${fmt(event.endAt)}`;
  }
  if (event.startAt) return `From ${fmt(event.startAt)}`;
  if (event.endAt) return `Until ${fmt(event.endAt)}`;
  return "Not scheduled";
}

/** Formats a budget for display, or a dash when none is set. */
export function budgetSummary(budget: EventBudget | null): string {
  if (!budget || budget.amount === null || budget.currency === null) {
    return "—";
  }
  return `${budget.amount} ${budget.currency}`;
}

/** Formats the planned amount of a budget summary, or a dash when unset. */
export function plannedAmountSummary(summary: EventBudgetSummary): string {
  if (summary.plannedAmount === null) return "—";
  return `${summary.plannedAmount} ${summary.currency ?? ""}`.trim();
}
