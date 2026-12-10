"use client";

import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  EVENT_TYPE_LABELS,
  EVENT_TYPES,
  type AssignableDepartment,
  type EventType,
} from "../lib/events-types";

const NO_DEPARTMENT = "NONE";

/** The event attributes shared by the create and edit forms. */
export interface EventFieldValues {
  name: string;
  eventType: EventType;
  description: string;
  startAt: string;
  endAt: string;
  reminderAt: string;
  location: string;
  organizerName: string;
  departmentId: string | null;
}

interface EventFieldsProps {
  values: EventFieldValues;
  errors: Partial<Record<keyof EventFieldValues, string>>;
  disabled?: boolean;
  /** When given, the department can be changed (organization-wide editors
   * only); otherwise the field is not shown. */
  departments?: readonly AssignableDepartment[] | undefined;
  onChange: <K extends keyof EventFieldValues>(
    key: K,
    value: EventFieldValues[K],
  ) => void;
}

export function EventFields({
  values,
  errors,
  disabled,
  departments,
  onChange,
}: EventFieldsProps) {
  const ids = {
    name: useId(),
    type: useId(),
    description: useId(),
    startAt: useId(),
    endAt: useId(),
    reminderAt: useId(),
    location: useId(),
    organizer: useId(),
    department: useId(),
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={ids.name}>Name</Label>
        <Input
          id={ids.name}
          value={values.name}
          disabled={disabled}
          required
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? `${ids.name}-error` : undefined}
          onChange={(event) => onChange("name", event.target.value)}
        />
        {errors.name ? (
          <p id={`${ids.name}-error`} className="text-destructive text-sm">
            {errors.name}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <Label htmlFor={ids.type}>Type</Label>
        <Select
          value={values.eventType}
          disabled={disabled ?? false}
          onValueChange={(value) => onChange("eventType", value as EventType)}
        >
          <SelectTrigger id={ids.type}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EVENT_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {EVENT_TYPE_LABELS[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor={ids.description}>Description</Label>
        <textarea
          id={ids.description}
          rows={3}
          value={values.description}
          disabled={disabled}
          aria-invalid={errors.description ? true : undefined}
          className="border-input placeholder:text-muted-foreground focus-visible:ring-ring/50 flex w-full rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:ring-3 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          onChange={(event) => onChange("description", event.target.value)}
        />
        {errors.description ? (
          <p className="text-destructive text-sm">{errors.description}</p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={ids.startAt}>Starts (UTC)</Label>
          <Input
            id={ids.startAt}
            type="datetime-local"
            value={values.startAt}
            disabled={disabled}
            onChange={(event) => onChange("startAt", event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.endAt}>Ends (UTC)</Label>
          <Input
            id={ids.endAt}
            type="datetime-local"
            value={values.endAt}
            disabled={disabled}
            aria-invalid={errors.endAt ? true : undefined}
            aria-describedby={errors.endAt ? `${ids.endAt}-error` : undefined}
            onChange={(event) => onChange("endAt", event.target.value)}
          />
          {errors.endAt ? (
            <p id={`${ids.endAt}-error`} className="text-destructive text-sm">
              {errors.endAt}
            </p>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={ids.reminderAt}>Reminder (UTC)</Label>
        <Input
          id={ids.reminderAt}
          type="datetime-local"
          value={values.reminderAt}
          disabled={disabled || values.startAt === ""}
          aria-invalid={errors.reminderAt ? true : undefined}
          aria-describedby={
            errors.reminderAt
              ? `${ids.reminderAt}-error`
              : values.startAt === ""
                ? `${ids.reminderAt}-hint`
                : undefined
          }
          onChange={(event) => onChange("reminderAt", event.target.value)}
        />
        {errors.reminderAt ? (
          <p
            id={`${ids.reminderAt}-error`}
            className="text-destructive text-sm"
          >
            {errors.reminderAt}
          </p>
        ) : values.startAt === "" ? (
          <p
            id={`${ids.reminderAt}-hint`}
            className="text-muted-foreground text-sm"
          >
            Set a start time to enable a reminder.
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={ids.location}>Location</Label>
          <Input
            id={ids.location}
            value={values.location}
            disabled={disabled}
            onChange={(event) => onChange("location", event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.organizer}>Organizer</Label>
          <Input
            id={ids.organizer}
            value={values.organizerName}
            disabled={disabled}
            onChange={(event) => onChange("organizerName", event.target.value)}
          />
        </div>
      </div>

      {departments ? (
        <div className="space-y-2">
          <Label htmlFor={ids.department}>Department</Label>
          <Select
            value={values.departmentId ?? NO_DEPARTMENT}
            disabled={disabled ?? false}
            onValueChange={(value) =>
              onChange("departmentId", value === NO_DEPARTMENT ? null : value)
            }
          >
            <SelectTrigger
              id={ids.department}
              aria-invalid={errors.departmentId ? true : undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_DEPARTMENT}>No department</SelectItem>
              {departments
                // A deactivated department stays listed only while it is
                // the event's current one, so its name still shows.
                .filter(
                  (department) =>
                    department.active || department.id === values.departmentId,
                )
                .map((department) => (
                  <SelectItem key={department.id} value={department.id}>
                    {department.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {errors.departmentId ? (
            <p className="text-destructive text-sm">{errors.departmentId}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
