"use client";

import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronRight,
  Clock3,
  Globe,
  MapPin,
  Monitor,
  Plus,
  Search,
  UserPlus,
  Users,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import type {
  AssignableMeetingPerson,
  CreateMeetingInput,
  Meeting,
} from "../api/meetings-gateway";

import styles from "./create-meeting-dialog.module.css";

type MeetingType = CreateMeetingInput["type"];

const DURATION_OPTIONS = [15, 30, 45, 60, 90] as const;
const DURATION_CHIP_LABELS: Record<number, string> = {
  15: "15m",
  30: "30m",
  45: "45m",
  60: "1h",
  90: "1h 30m",
};

const TYPE_OPTIONS: ReadonlyArray<{
  value: MeetingType;
  label: string;
  icon: LucideIcon;
}> = [
  { value: "PHYSICAL", label: "In person", icon: Users },
  { value: "ONLINE", label: "Online", icon: Monitor },
  { value: "HYBRID", label: "Hybrid", icon: UsersRound },
];

/** Unsaved changes are any edit away from the empty form. */
interface MeetingDraft {
  title: string;
  description: string;
  date: string;
  startTime: string;
  duration: number;
  type: MeetingType;
  location: string;
  participantIds: string[];
}

const EMPTY_DRAFT: MeetingDraft = {
  title: "",
  description: "",
  date: "",
  startTime: "10:00",
  duration: 30,
  type: "PHYSICAL",
  location: "",
  participantIds: [],
};

function isDirty(draft: MeetingDraft) {
  return (
    draft.title !== EMPTY_DRAFT.title ||
    draft.description !== EMPTY_DRAFT.description ||
    draft.date !== EMPTY_DRAFT.date ||
    draft.startTime !== EMPTY_DRAFT.startTime ||
    draft.duration !== EMPTY_DRAFT.duration ||
    draft.type !== EMPTY_DRAFT.type ||
    draft.location !== EMPTY_DRAFT.location ||
    draft.participantIds.length > 0
  );
}

/** The start in the browser's local time zone, or null until a date and time are set. */
function startOf(draft: MeetingDraft): Date | null {
  if (!draft.date || !draft.startTime) return null;
  const value = new Date(`${draft.date}T${draft.startTime}`);
  return Number.isFinite(value.getTime()) ? value : null;
}

/** The start time alone, on an arbitrary day, for the preview before a date is picked. */
function timeOnly(startTime: string): Date | null {
  if (!startTime) return null;
  const value = new Date(`2000-01-01T${startTime}`);
  return Number.isFinite(value.getTime()) ? value : null;
}

function clock(value: Date) {
  return new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(
    value,
  );
}

function dayLabel(value: Date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(value);
}

function durationText(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function personName(person: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}) {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  return name || person.email;
}

function initials(person: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}) {
  const letters = [person.firstName, person.lastName]
    .filter(Boolean)
    .map((part) => part!.charAt(0))
    .join("");
  return (letters || person.email.charAt(0)).toUpperCase();
}

const AVATAR_TONES = [styles.tone0, styles.tone1, styles.tone2, styles.tone3];

/** A stable pastel for a person, so their avatar keeps its colour. */
function avatarTone(personId: string) {
  let hash = 0;
  for (const character of personId)
    hash = (hash + character.charCodeAt(0)) % 997;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export interface CreateMeetingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: CreateMeetingInput) => Promise<Meeting>;
  onCreated: (meeting: Meeting) => void;
  /** Candidates for the participant picker (the current user already excluded). */
  people: AssignableMeetingPerson[];
  /** True when the organizer's role cannot browse the user directory at all. */
  peopleUnavailable?: boolean;
}

/**
 * The Create meeting modal, built like the Create Task dialog. Unsaved changes
 * keep it open and shake the whole card: an outside click, Escape or the close
 * button is refused while the form is dirty or saving. Cancel discards the draft.
 */
export function CreateMeetingDialog({
  open,
  onOpenChange,
  onCreate,
  onCreated,
  people,
  peopleUnavailable = false,
}: CreateMeetingDialogProps) {
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);

  /** Unsaved changes keep the dialog open: shake it and say why. */
  function refuseToClose() {
    setCloseBlocked(true);
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
  }

  function requestClose() {
    if (pending) return;
    if (dirty) {
      refuseToClose();
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else requestClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          styles.root,
          "flex max-h-none w-[calc(100%-1.5rem)] max-w-296 flex-col gap-0 overflow-visible rounded-none border-0 bg-transparent p-0 shadow-none outline-none sm:max-w-296",
        )}
        onPointerDownOutside={(event) => {
          if (pending || dirty) {
            event.preventDefault();
            if (dirty) refuseToClose();
          }
        }}
        onFocusOutside={(event) => {
          if (pending || dirty) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (pending || dirty) {
            event.preventDefault();
            if (dirty) refuseToClose();
          }
        }}
      >
        <MeetingDraftForm
          onCreate={onCreate}
          onCreated={onCreated}
          onCancel={() => onOpenChange(false)}
          onClose={requestClose}
          people={people}
          peopleUnavailable={peopleUnavailable}
          onDirtyChange={setDirty}
          onPendingChange={setPending}
          shaking={shaking}
          onShakeEnd={() => setShaking(false)}
          closeBlocked={closeBlocked}
        />
      </DialogContent>
    </Dialog>
  );
}

function MeetingDraftForm({
  onCreate,
  onCreated,
  onCancel,
  onClose,
  people,
  peopleUnavailable,
  onDirtyChange,
  onPendingChange,
  shaking,
  onShakeEnd,
  closeBlocked,
}: {
  onCreate: (input: CreateMeetingInput) => Promise<Meeting>;
  onCreated: (meeting: Meeting) => void;
  onCancel: () => void;
  onClose: () => void;
  people: AssignableMeetingPerson[];
  peopleUnavailable: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onPendingChange: (pending: boolean) => void;
  shaking: boolean;
  onShakeEnd: () => void;
  closeBlocked: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<MeetingDraft>(EMPTY_DRAFT);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const needsLocation = draft.type !== "ONLINE";
  const dirty = isDirty(draft);

  // Report unsaved changes and saving upwards; a closed form reports neither.
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onPendingChange(pending);
  }, [pending, onPendingChange]);
  useEffect(
    () => () => {
      onDirtyChange(false);
      onPendingChange(false);
    },
    [onDirtyChange, onPendingChange],
  );

  function update(patch: Partial<MeetingDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  const start = startOf(draft);
  const end = start
    ? new Date(start.getTime() + draft.duration * 60_000)
    : null;
  // The time row shows even before a date is picked, like the design.
  const startClock = start ?? timeOnly(draft.startTime);
  const endClock = startClock
    ? new Date(startClock.getTime() + draft.duration * 60_000)
    : null;
  const ready = draft.title.trim() !== "" && start !== null;

  const selectedPeople = useMemo(
    () => people.filter((person) => draft.participantIds.includes(person.id)),
    [people, draft.participantIds],
  );
  const suggestions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const candidates = people.filter(
      (person) => !draft.participantIds.includes(person.id),
    );
    if (!needle) return candidates.slice(0, 3);
    return candidates.filter(
      (person) =>
        personName(person).toLowerCase().includes(needle) ||
        person.email.toLowerCase().includes(needle),
    );
  }, [people, draft.participantIds, query]);

  function addParticipant(personId: string) {
    update({ participantIds: [...draft.participantIds, personId] });
    setQuery("");
  }

  function removeParticipant(personId: string) {
    update({
      participantIds: draft.participantIds.filter((item) => item !== personId),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const title = draft.title.trim();
    const description = draft.description.trim();
    const location = draft.location.trim();
    setError(null);
    if (!title || !start || !end) {
      setError("Enter a title and a date for the meeting.");
      return;
    }
    if (needsLocation && !location) {
      setError("Enter the meeting location.");
      return;
    }
    setPending(true);
    try {
      const meeting = await onCreate({
        title,
        type: draft.type,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        ...(description ? { description } : {}),
        ...(needsLocation ? { location } : {}),
        participantIds: draft.participantIds,
      });
      onCreated(meeting);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not create the meeting. Try again.",
      );
    } finally {
      setPending(false);
    }
  }

  const checklist = [
    { label: "Add a title", done: draft.title.trim() !== "" },
    { label: "Pick a date and time", done: start !== null },
    {
      label: "Add a location",
      done: !needsLocation || draft.location.trim() !== "",
    },
  ];
  const typeLabel = TYPE_OPTIONS.find(
    (option) => option.value === draft.type,
  )?.label;

  return (
    <form
      aria-label="Create meeting"
      noValidate
      onSubmit={(event) => void submit(event)}
      className={cn(styles.card, shaking && styles.shake)}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onShakeEnd();
      }}
    >
      <header className={styles.bar}>
        <nav aria-label="Breadcrumb" className={styles.crumbs}>
          <span className={cn(styles.wordmark, styles.serif)}>Lela</span>
          <span className={styles.crumbMuted}>Meetings</span>
          <ChevronRight
            aria-hidden="true"
            className={cn(styles.crumbMuted, "size-4")}
          />
          <span className={styles.crumbCurrent}>New meeting</span>
        </nav>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close"
          disabled={pending}
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </header>

      <div className={styles.scroll}>
        <div className={styles.intro}>
          <div className="min-w-0">
            <DialogTitle className={cn(styles.title, styles.serif)}>
              Schedule a meeting
            </DialogTitle>
            <DialogDescription className={styles.subtitle}>
              You&apos;ll be the organizer. Times use your browser&apos;s local
              time zone.
            </DialogDescription>
          </div>
          <span className={styles.pill}>
            <Globe aria-hidden="true" className="size-4" />
            Local time zone
          </span>
        </div>

        <div className={styles.columns}>
          <fieldset disabled={pending} className={styles.formCard}>
            {error ? (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            ) : null}

            <div className={styles.section}>
              <div className={styles.field}>
                <label htmlFor={`${id}-title`} className={styles.label}>
                  Meeting title
                </label>
                <input
                  id={`${id}-title`}
                  className={cn(styles.input, styles.titleInput)}
                  value={draft.title}
                  maxLength={200}
                  placeholder="e.g. Spring campaign kickoff"
                  onChange={(event) => update({ title: event.target.value })}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={`${id}-description`} className={styles.label}>
                  Description{" "}
                  <span className={styles.optional}>(optional)</span>
                </label>
                <textarea
                  id={`${id}-description`}
                  className={styles.textarea}
                  rows={3}
                  maxLength={4000}
                  placeholder="Agenda, goals or anything people should prepare"
                  value={draft.description}
                  onChange={(event) =>
                    update({ description: event.target.value })
                  }
                />
              </div>
            </div>

            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>
                <span className={styles.tile} aria-hidden="true">
                  <CalendarDays />
                </span>
                When
              </h3>
              <div className={styles.whenGrid}>
                <div className={styles.field}>
                  <label htmlFor={`${id}-date`} className={styles.label}>
                    Date
                  </label>
                  <input
                    id={`${id}-date`}
                    type="date"
                    className={styles.input}
                    value={draft.date}
                    onChange={(event) => update({ date: event.target.value })}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`${id}-start`} className={styles.label}>
                    Starts
                  </label>
                  <input
                    id={`${id}-start`}
                    type="time"
                    className={styles.input}
                    value={draft.startTime}
                    onChange={(event) =>
                      update({ startTime: event.target.value })
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`${id}-end`} className={styles.label}>
                    Ends
                  </label>
                  <output id={`${id}-end`} className={styles.ends}>
                    <Clock3 aria-hidden="true" />
                    {endClock ? clock(endClock) : "—"}
                  </output>
                </div>
              </div>
              <div
                role="radiogroup"
                aria-label="Duration"
                className={styles.durations}
              >
                <span className={styles.durationLabel} aria-hidden="true">
                  Duration
                </span>
                {DURATION_OPTIONS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    role="radio"
                    aria-checked={draft.duration === minutes}
                    className={styles.chip}
                    onClick={() => update({ duration: minutes })}
                  >
                    {DURATION_CHIP_LABELS[minutes]}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>
                <span className={styles.tile} aria-hidden="true">
                  <MapPin />
                </span>
                Meeting type
              </h3>
              <div
                role="radiogroup"
                aria-label="Meeting type"
                className={styles.segment}
              >
                {TYPE_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={draft.type === option.value}
                      className={styles.segmentButton}
                      onClick={() => update({ type: option.value })}
                    >
                      <Icon aria-hidden="true" />
                      {option.label}
                    </button>
                  );
                })}
              </div>
              {needsLocation ? (
                <div className={styles.field}>
                  <label htmlFor={`${id}-location`} className={styles.label}>
                    Location
                  </label>
                  <div className={styles.withIcon}>
                    <MapPin aria-hidden="true" />
                    <input
                      id={`${id}-location`}
                      className={styles.input}
                      maxLength={500}
                      placeholder="Studio, office, venue or address"
                      value={draft.location}
                      onChange={(event) =>
                        update({ location: event.target.value })
                      }
                    />
                  </div>
                </div>
              ) : (
                <p className={styles.hint}>
                  Lela creates a self-hosted Jitsi video room for this meeting
                  automatically - no separate link to generate or paste.
                </p>
              )}
            </div>

            <div className={styles.section}>
              <h3 className={styles.sectionTitle}>
                <span className={styles.tile} aria-hidden="true">
                  <UserPlus />
                </span>
                Who <span className={styles.optional}>(optional)</span>
              </h3>
              {peopleUnavailable ? (
                <p className={styles.hint}>
                  Participants could not be loaded. Try again later.
                </p>
              ) : (
                <>
                  <div className={styles.peopleField}>
                    <Search aria-hidden="true" />
                    {selectedPeople.map((person) => (
                      <span key={person.id} className={styles.personChip}>
                        <span
                          aria-hidden="true"
                          className={cn(
                            styles.avatar,
                            styles.avatarSmall,
                            avatarTone(person.id),
                          )}
                        >
                          {initials(person)}
                        </span>
                        {personName(person)}
                        <button
                          type="button"
                          aria-label={`Remove ${personName(person)}`}
                          onClick={() => removeParticipant(person.id)}
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </button>
                      </span>
                    ))}
                    <input
                      aria-label="Participants (optional)"
                      type="text"
                      autoComplete="off"
                      className={styles.peopleInput}
                      placeholder="Search people by name or email…"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </div>
                  <p className={styles.suggestedLabel}>
                    {query.trim() ? "Matches" : "Suggested"}
                  </p>
                  {suggestions.length > 0 ? (
                    <ul className={styles.suggestions}>
                      {suggestions.map((person) => (
                        <li key={person.id}>
                          <button
                            type="button"
                            aria-label={personName(person)}
                            className={styles.suggestion}
                            onClick={() => addParticipant(person.id)}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                styles.avatar,
                                avatarTone(person.id),
                              )}
                            >
                              {initials(person)}
                            </span>
                            <span className={styles.suggestionText}>
                              <span className={styles.suggestionName}>
                                {personName(person)}
                              </span>
                              <span className={styles.suggestionEmail}>
                                {person.email}
                              </span>
                            </span>
                            <span className={styles.add}>
                              <Plus aria-hidden="true" />
                              Add
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={styles.hint}>
                      {people.length === 0
                        ? "No people available."
                        : "No matches."}
                    </p>
                  )}
                </>
              )}
            </div>

            <div className={styles.footer}>
              <p
                role="status"
                className={styles.status}
                data-blocked={closeBlocked && dirty}
              >
                {closeBlocked && dirty
                  ? "You have unsaved changes. Create the meeting, or cancel to discard them."
                  : ready
                    ? "Ready to create."
                    : "Title and date are required."}
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={onCancel}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={styles.primaryButton}
                  data-ready={ready}
                  aria-busy={pending}
                >
                  <CalendarPlus aria-hidden="true" />
                  {pending ? "Creating…" : "Create meeting"}
                </button>
              </div>
            </div>
          </fieldset>

          <aside className={styles.aside}>
            <section className={styles.preview} aria-label="Preview">
              <div className={styles.previewHead}>
                <span className={styles.previewLabel}>Preview</span>
                <span className={styles.previewBadge}>{typeLabel}</span>
              </div>
              <p className={cn(styles.previewTitle, styles.serif)}>
                {draft.title.trim() || "Untitled meeting"}
              </p>
              <dl className={styles.previewRows}>
                <div className={styles.previewRow}>
                  <CalendarDays aria-hidden="true" />
                  <div>
                    <dt className="sr-only">When</dt>
                    <dd className={styles.previewStrong}>
                      {start ? dayLabel(start) : "Date not set"}
                    </dd>
                    <dd>
                      {startClock && endClock
                        ? `${clock(startClock)} – ${clock(endClock)} · ${durationText(draft.duration)}`
                        : durationText(draft.duration)}
                    </dd>
                  </div>
                </div>
                <div className={styles.previewRow}>
                  <MapPin aria-hidden="true" />
                  <div>
                    <dt className="sr-only">Where</dt>
                    <dd className={styles.previewStrong}>
                      {needsLocation
                        ? draft.location.trim() || "Location not set"
                        : "Online video room"}
                    </dd>
                  </div>
                </div>
              </dl>
              <div className={styles.previewPeople}>
                <div className={styles.previewAvatars} aria-hidden="true">
                  <span className={styles.previewAvatar}>You</span>
                  {selectedPeople.slice(0, 3).map((person) => (
                    <span key={person.id} className={styles.previewAvatar}>
                      {initials(person)}
                    </span>
                  ))}
                </div>
                <span>
                  {selectedPeople.length + 1}{" "}
                  {selectedPeople.length === 0 ? "person" : "people"}
                </span>
              </div>
            </section>

            <section className={styles.checklist} aria-label="Checklist">
              <h3 className={styles.checklistTitle}>Checklist</h3>
              <ul className={styles.checklistItems}>
                {checklist.map((item) => (
                  <li
                    key={item.label}
                    className={styles.checklistItem}
                    data-done={item.done}
                  >
                    <span className={styles.dot} aria-hidden="true">
                      {item.done ? <Check /> : null}
                    </span>
                    {item.label}
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        </div>
      </div>
    </form>
  );
}
