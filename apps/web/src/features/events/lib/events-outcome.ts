import type {
  Event,
  EventBudget,
  EventStatus,
  EventType,
} from "./events-types";

/** The fields the create form collects. Optional text fields are empty strings.
 * `startAt` / `endAt` / `reminderAt` are `YYYY-MM-DDTHH:mm` strings, combined
 * from the date and time inputs by the form. */
export interface CreateEventValues {
  name: string;
  eventType: EventType;
  description: string;
  startAt: string;
  endAt: string;
  reminderAt: string;
  location: string;
  organizerName: string;
  managerId: string | null;
  status: CreatableEventStatus;
  teamIds: string[];
  /** The planned budget as typed; blank means no budget. */
  budgetAmount: string;
  /** The event's department; only an organization-wide creator may choose
   * one. Omitted or null leaves it unset. */
  departmentId?: string | null;
}

/** A new event starts in planning or ready; later states use the transition route. */
export type CreatableEventStatus = "PLANNING" | "READY";

/** The fields the edit-details form collects. */
export interface EditEventValues {
  name: string;
  eventType: EventType;
  description: string;
  startAt: string;
  endAt: string;
  reminderAt: string;
  location: string;
  organizerName: string;
  /** Sent only when the editor may change the department; `null` clears it
   * and `undefined` leaves it untouched. */
  departmentId?: string | null;
}

type FieldErrors<K extends string> = Partial<Record<K, string>>;

/**
 * Result of a create attempt, in UI terms. EVT-05 maps the real
 * `POST /events` Problem Details codes onto these cases; the form only needs to
 * know which state to present.
 */
export type SaveEventOutcome =
  | { status: "success"; event: Event }
  | { status: "manager_not_found" }
  | { status: "team_not_found" }
  | { status: "department_not_found" }
  | { status: "schedule_invalid" }
  | { status: "reminder_invalid" }
  | {
      status: "field_errors";
      fieldErrors: FieldErrors<keyof CreateEventValues>;
    }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type CreateEvent = (
  values: CreateEventValues,
) => Promise<SaveEventOutcome>;

/** Result of `PATCH /events/:id`. */
export type UpdateEventOutcome =
  | { status: "success"; event: Event }
  | { status: "department_not_found" }
  | { status: "schedule_invalid" }
  | { status: "reminder_invalid" }
  | { status: "field_errors"; fieldErrors: FieldErrors<keyof EditEventValues> }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type UpdateEvent = (
  id: string,
  values: EditEventValues,
) => Promise<UpdateEventOutcome>;

/** Result of `POST /events/:id/transition`. */
export type TransitionEventOutcome =
  | { status: "success"; event: Event }
  | { status: "invalid_transition" }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type TransitionEvent = (
  id: string,
  status: EventStatus,
) => Promise<TransitionEventOutcome>;

/** Result of `PUT /events/:id/manager`. */
export type AssignEventManagerOutcome =
  | { status: "success"; event: Event }
  | { status: "manager_not_found" }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type AssignEventManager = (
  id: string,
  managerId: string | null,
) => Promise<AssignEventManagerOutcome>;

/** Result of `PUT` / `DELETE /events/:id/teams/:teamId`. */
export type EventTeamOutcome =
  | { status: "success"; event: Event }
  | { status: "team_not_found" }
  | { status: "not_assigned" }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type AssignEventTeam = (
  id: string,
  teamId: string,
) => Promise<EventTeamOutcome>;

export type RemoveEventTeam = (
  id: string,
  teamId: string,
) => Promise<EventTeamOutcome>;

/** Result of `PUT /events/:id/budget`. `denied` covers a missing budget key. */
export type SetEventBudgetOutcome =
  | { status: "success"; budget: EventBudget }
  | { status: "budget_incomplete" }
  | {
      status: "field_errors";
      fieldErrors: { amount?: string; currency?: string };
    }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type SetEventBudget = (
  id: string,
  amount: number | null,
  currency: string | null,
) => Promise<SetEventBudgetOutcome>;

/** Result of `DELETE /events/:id`. */
export type DeleteEventOutcome =
  | { status: "success" }
  | { status: "not_found" }
  | { status: "permission_denied" }
  | { status: "unexpected" };

export type DeleteEvent = (id: string) => Promise<DeleteEventOutcome>;

/** Loads one event for the detail dialog; resolves `null` when it cannot. */
export type GetEvent = (id: string) => Promise<Event | null>;

/**
 * Loads the budget for one event. Resolves `null` when the caller may not read
 * it (EVT-05 maps a 403 here) so the section can render a "restricted" state.
 */
export type GetEventBudget = (id: string) => Promise<EventBudget | null>;
