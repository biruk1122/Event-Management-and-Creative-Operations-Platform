"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  BellRing,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileText,
  Link2,
  MapPin,
  Plus,
  Video,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  accessKey,
  type CurrentAccess,
} from "@/features/auth/api/access-queries";
import {
  useRealtimeConnection,
  type ConnectRealtime,
} from "@/features/realtime";
import { cn } from "@/lib/utils";

import {
  getMeeting,
  listAssignablePeople,
  MeetingsRequestError,
  type Meeting,
  type UpdateMeetingInput,
} from "../api/meetings-gateway";
import {
  meetingsKeys,
  useMeetingMutations,
  useMeetings,
} from "../api/meetings-queries";
import { getJitsiSession } from "../api/jitsi-gateway";
import styles from "./meetings-presentation.module.css";
import { CreateMeetingDialog } from "./create-meeting-dialog";
import { JitsiMeetingRoom, type JoinOptions } from "./jitsi-meeting-room";
import { MeetingLobby } from "./meeting-lobby";
import { EditMeetingDialog } from "./edit-meeting-dialog";
import { RemoveMeetingDialog } from "./remove-meeting-dialog";
import {
  avatarTone,
  durationLabel,
  formatTime,
  initials,
  personName,
} from "./meetings-format";

const LIVE_EVENT = "notification.invalidated";

const MEETING_TYPE_LABELS: Record<Meeting["type"], string> = {
  PHYSICAL: "In person",
  ONLINE: "Online",
  HYBRID: "Hybrid",
};

const MEETING_FORMAT_HINTS: Record<Meeting["type"], string> = {
  PHYSICAL: "Meet in person",
  ONLINE: "Video conference",
  HYBRID: "In person and video",
};

const MEETING_STATUS_LABELS: Record<Meeting["status"], string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const PARTICIPANT_RESPONSE_LABELS: Record<
  Meeting["participants"][number]["response"],
  string
> = {
  PENDING: "Pending",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
};

function formatWhen(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

type MeetingPeriod = "upcoming" | "past";

function meetingPeriod(meeting: Meeting): MeetingPeriod {
  return meeting.status === "SCHEDULED" &&
    new Date(meeting.endAt).getTime() >= Date.now()
    ? "upcoming"
    : "past";
}

function startOfDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/** Whole calendar days from today to `value` (negative in the past). */
function dayOffset(value: Date, now: Date) {
  return Math.round(
    (startOfDay(value).getTime() - startOfDay(now).getTime()) / 86_400_000,
  );
}

/** Monday of the week that holds `value`. */
function weekStart(value: Date) {
  const day = startOfDay(value);
  const weekday = (day.getDay() + 6) % 7;
  day.setDate(day.getDate() - weekday);
  return day;
}

function dayMonth(value: Date) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(value);
}

/** List headings: days ahead for upcoming meetings, weeks and months behind for past ones. */
function groupLabel(meeting: Meeting, period: MeetingPeriod, now: Date) {
  const start = new Date(meeting.startAt);
  if (period === "upcoming") {
    const offset = dayOffset(start, now);
    if (offset <= 0) return `Today · ${dayMonth(start)}`;
    if (offset === 1) return `Tomorrow · ${dayMonth(start)}`;
    if (offset < 7) {
      const weekday = new Intl.DateTimeFormat(undefined, {
        weekday: "long",
      }).format(start);
      const date = new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
      }).format(start);
      return `${weekday} · ${date}`;
    }
    return dayMonth(start);
  }
  // Cancelled before it was due: not something that happened, so it trails the list.
  if (start.getTime() > now.getTime()) return "Cancelled ahead of time";
  const thisWeek = weekStart(now).getTime();
  const meetingWeek = weekStart(start).getTime();
  if (meetingWeek === thisWeek) return "This week";
  if (meetingWeek === thisWeek - 7 * 86_400_000) return "Last week";
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    ...(start.getFullYear() !== now.getFullYear()
      ? { year: "numeric" as const }
      : {}),
  }).format(start);
}

/** "In 10 min" for a meeting starting within the hour, "Now" while it runs. */
function soonLabel(meeting: Meeting, now: number) {
  const start = new Date(meeting.startAt).getTime();
  const end = new Date(meeting.endAt).getTime();
  if (start <= now && now < end) return "Now";
  const minutes = Math.ceil((start - now) / 60_000);
  return minutes > 0 && minutes <= 60 ? `In ${minutes} min` : null;
}

function countdown(meeting: Meeting, now: number) {
  const start = new Date(meeting.startAt).getTime();
  if (start <= now) return { label: "In progress", value: "Now" };
  const minutes = Math.ceil((start - now) / 60_000);
  if (minutes < 60) return { label: "Starts in", value: `${minutes} min` };
  const days = dayOffset(new Date(start), new Date(now));
  if (days >= 2) return { label: "Starts in", value: `${days} days` };
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return {
    label: "Starts in",
    value: rest ? `${hours} h ${rest} min` : `${hours} h`,
  };
}

function whenLine(meeting: Meeting, now: Date) {
  const start = new Date(meeting.startAt);
  const offset = dayOffset(start, now);
  const day =
    offset === 0
      ? "Today"
      : offset === 1
        ? "Tomorrow"
        : offset === -1
          ? "Yesterday"
          : dayMonth(start);
  return `${day}, ${formatTime(meeting.startAt)} – ${formatTime(meeting.endAt)}`;
}

/** Names for a short sentence: "Sara", "Sara and Yonas", "Sara, Yonas and 2 others". */
function nameList(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** Plain-text notes as list items: one per line, without a typed bullet. */
function noteLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

export interface MeetingsManagerProps {
  access: CurrentAccess;
  connect?: ConnectRealtime;
}

interface CallState {
  meetingId: string;
  stage: "lobby" | "room";
  options?: JoinOptions;
}

/** REST-backed meeting list and participant response surface. */
export function MeetingsManager({ access, connect }: MeetingsManagerProps) {
  const client = useQueryClient();
  const keys = meetingsKeys(access);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [period, setPeriod] = useState<MeetingPeriod | null>(null);
  const [call, setCall] = useState<CallState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // A `MEETING_INVITATION` notification deep-links here with `?meetingId=` -
  // reuse the existing detail fetch-and-merge query so that meeting is
  // selected and visible even when it isn't on the currently loaded page.
  // Adjusted during render (React's documented pattern for state that must
  // follow a changed prop/param) rather than in an effect, to avoid an extra
  // commit with the stale selection.
  const meetingIdParam = useSearchParams().get("meetingId");
  const [appliedMeetingIdParam, setAppliedMeetingIdParam] = useState<
    string | null
  >(null);
  if (meetingIdParam !== appliedMeetingIdParam) {
    setAppliedMeetingIdParam(meetingIdParam);
    if (meetingIdParam) {
      setPeriod(null);
      setCreatedId(meetingIdParam);
      setSelectedId(meetingIdParam);
    }
  }
  const reconcile = useCallback(() => {
    void client.invalidateQueries({ queryKey: keys.all });
  }, [client, keys.all]);

  // Meeting invitations are delivered through the authorized per-user
  // notification invalidation. Its payload is advisory; a frame only causes
  // the REST query to refetch (ADR 0004).
  const connection = useRealtimeConnection(connect, (event) => {
    if (event === LIVE_EVENT) reconcile();
  });
  const everConnected = useRef(false);
  useEffect(() => {
    if (connection.state.status === "connected") {
      if (everConnected.current) reconcile();
      everConnected.current = true;
    }
  }, [connection.state.status, reconcile]);

  const feed = useMeetings(access);
  const mutations = useMeetingMutations(access);
  const createdDetail = useQuery({
    queryKey: [...keys.all, "detail", createdId],
    queryFn: ({ signal }) => getMeeting(createdId!, signal),
    enabled: createdId !== null,
    retry: false,
  });
  useEffect(() => {
    if (
      feed.error instanceof MeetingsRequestError &&
      (feed.error.status === 401 || feed.error.status === 403)
    ) {
      void client.invalidateQueries({ queryKey: accessKey });
    }
  }, [feed.error, client]);

  const meetings = useMemo(() => {
    const items = feed.data?.pages.flatMap((page) => page.items) ?? [];
    // The detail query refreshes after minutes/Google mutations even outside loaded pages.
    const createdMeeting = createdDetail.isError
      ? undefined
      : createdDetail.data;
    return createdMeeting &&
      !items.some((item) => item.id === createdMeeting.id)
      ? [createdMeeting, ...items]
      : items;
  }, [feed.data, createdDetail.data, createdDetail.isError]);
  const requestedMeeting = meetings.find(
    (meeting) => meeting.id === selectedId,
  );
  const activePeriod =
    period ??
    (requestedMeeting
      ? meetingPeriod(requestedMeeting)
      : meetings.some((meeting) => meetingPeriod(meeting) === "upcoming")
        ? "upcoming"
        : "past");
  const upcomingCount = meetings.filter(
    (meeting) => meetingPeriod(meeting) === "upcoming",
  ).length;
  // Soonest first for what's ahead, most recent first for what's behind;
  // meetings cancelled before their date go after everything that happened.
  const visibleMeetings = meetings
    .filter((meeting) => meetingPeriod(meeting) === activePeriod)
    .sort((a, b) => {
      const aStart = new Date(a.startAt).getTime();
      const bStart = new Date(b.startAt).getTime();
      if (activePeriod === "upcoming") return aStart - bStart;
      const aAhead = aStart > now;
      const bAhead = bStart > now;
      if (aAhead !== bAhead) return aAhead ? 1 : -1;
      return aAhead ? aStart - bStart : bStart - aStart;
    });
  const groups = useMemo(() => {
    const result: Array<{ label: string; meetings: Meeting[] }> = [];
    const today = new Date(now);
    for (const meeting of visibleMeetings) {
      const label = groupLabel(meeting, activePeriod, today);
      const last = result.at(-1);
      if (last && last.label === label) last.meetings.push(meeting);
      else result.push({ label, meetings: [meeting] });
    }
    return result;
  }, [visibleMeetings, activePeriod, now]);
  const selected =
    visibleMeetings.find((meeting) => meeting.id === selectedId) ??
    visibleMeetings[0] ??
    null;
  const participant = selected?.participants.find(
    (item) => item.id === access.userId,
  );
  const canRespond =
    participant?.response === "PENDING" &&
    selected?.status === "SCHEDULED" &&
    access.grants.some((grant) => grant.permissionKey === "meeting.respond");
  const isOrganizer = selected?.organizer.id === access.userId;
  // "as its organizer" (EOM-01): the backend enforces this; hiding the
  // controls for anyone else avoids a confusing 403 after a submit.
  // Every user holds `meeting.update` at least at `self`, which reaches the
  // meetings they organize.
  const canManage = Boolean(
    isOrganizer &&
    access.grants.some((grant) => grant.permissionKey === "meeting.update"),
  );
  const canOrganize = canManage && selected?.status !== "CANCELLED";
  // Anyone may organize a meeting (a baseline `self` grant).
  const canCreate = access.grants.some(
    (grant) => grant.permissionKey === "meeting.create",
  );
  // Anyone who can create a meeting can pick participants from every active
  // person (the people endpoint needs no directory grant).
  const people = useQuery({
    queryKey: ["meetings", "assignable-people"],
    queryFn: ({ signal }) => listAssignablePeople(signal),
    enabled: canCreate,
    retry: false,
    staleTime: 60_000,
  });

  // The lobby and the room share one session fetch for the meeting being joined.
  const callMeeting = call
    ? (meetings.find((meeting) => meeting.id === call.meetingId) ?? null)
    : null;
  const session = useQuery({
    queryKey: ["meetings", call?.meetingId, "jitsi-session"],
    queryFn: ({ signal }) => getJitsiSession(call!.meetingId, signal),
    enabled: call !== null,
    retry: false,
  });
  const callIsOrganizer = callMeeting?.organizer.id === access.userId;
  const callCanEnd = Boolean(
    callIsOrganizer &&
    callMeeting?.status === "SCHEDULED" &&
    access.grants.some((grant) => grant.permissionKey === "meeting.update"),
  );

  async function respond(response: "ACCEPTED" | "DECLINED") {
    if (!selected) return;
    setNotice(null);
    try {
      await mutations.respond.mutateAsync({ id: selected.id, response });
      setNotice(`Your response is marked ${response.toLowerCase()}.`);
    } catch (error) {
      setNotice(
        error instanceof MeetingsRequestError
          ? error.message
          : "We could not update your response. Try again.",
      );
    }
  }

  async function saveMinutes(minutes: string) {
    if (!selected) return false;
    setNotice(null);
    try {
      await mutations.setMinutes.mutateAsync({ id: selected.id, minutes });
      setNotice("Meeting notes saved.");
      return true;
    } catch (error) {
      setNotice(
        error instanceof MeetingsRequestError
          ? error.message
          : "We could not save the meeting notes. Try again.",
      );
      return false;
    }
  }

  async function addActionItem(title: string) {
    if (!selected) return false;
    setNotice(null);
    try {
      await mutations.createActionItem.mutateAsync({
        id: selected.id,
        input: { title },
      });
      setNotice("Action item created.");
      return true;
    } catch (error) {
      setNotice(
        error instanceof MeetingsRequestError
          ? error.message
          : "We could not create that action item. Try again.",
      );
      return false;
    }
  }

  async function endMeeting(meetingId: string) {
    setNotice(null);
    try {
      await mutations.transition.mutateAsync({
        id: meetingId,
        status: "COMPLETED",
      });
      setCall(null);
    } catch (error) {
      setNotice(
        error instanceof MeetingsRequestError
          ? error.message
          : "We could not end the meeting. Try again.",
      );
    }
  }

  const header = (
    <header className={styles.pageHeader}>
      <div className="min-w-0">
        <h1 className={styles.pageTitle}>Meetings</h1>
        <p className={styles.pageSubtitle}>
          Your schedule, and the meetings you&apos;ve been invited to.
        </p>
      </div>
      {canCreate && feed.isSuccess ? (
        <Button
          data-meeting-create
          className={styles.createButton}
          onClick={() => setCreating(true)}
        >
          <Plus aria-hidden="true" /> Create meeting
        </Button>
      ) : null}
    </header>
  );

  if (feed.isPending)
    return (
      <div className={styles.page}>
        {header}
        <p role="status">Loading your meetings…</p>
      </div>
    );
  if (feed.isError) {
    return (
      <div className={styles.page}>
        {header}
        <div role="alert" className="space-y-2">
          <p>
            {feed.error instanceof MeetingsRequestError
              ? feed.error.message
              : "We could not load your meetings. Try again."}
          </p>
          <Button variant="outline" onClick={() => void feed.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      <CreateMeetingDialog
        open={canCreate && creating}
        onOpenChange={setCreating}
        people={(people.data ?? []).filter(
          (person) => person.id !== access.userId,
        )}
        peopleUnavailable={people.isError}
        onCreate={mutations.create.mutateAsync}
        onCreated={(meeting) => {
          client.setQueryData([...keys.all, "detail", meeting.id], meeting);
          setCreatedId(meeting.id);
          setSelectedId(meeting.id);
          setPeriod(null);
          setCreating(false);
          setNotice("Meeting created. Open its details below to manage it.");
        }}
      />
      {connection.state.status === "reconnecting" ? (
        <p role="status" className="text-muted-foreground text-sm">
          Reconnecting…
        </p>
      ) : null}
      {connection.state.status === "denied" ? (
        <p role="status" className="text-muted-foreground text-sm">
          Live updates are unavailable. Refresh to see changes made elsewhere.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-muted-foreground text-sm">
          {notice}
        </p>
      ) : null}
      {meetings.length === 0 ? (
        <section
          aria-labelledby="meeting-list-title"
          className={styles.emptyDetail}
        >
          <CalendarDays aria-hidden="true" />
          <h2 id="meeting-list-title" tabIndex={-1}>
            No meetings to show
          </h2>
          <p>
            When you are invited to a meeting, it will appear here and in your
            calendar.
          </p>
        </section>
      ) : (
        <div className={styles.workspace}>
          <section aria-label="Meetings" className={styles.listPanel}>
            <div
              role="group"
              aria-label="Meeting period"
              className={styles.periodTabs}
            >
              {(["upcoming", "past"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={styles.periodTab}
                  aria-pressed={activePeriod === value}
                  onClick={() => setPeriod(value)}
                >
                  {value === "upcoming" ? "Upcoming" : "Past"}
                  {value === "upcoming" && upcomingCount > 0 ? (
                    <span className={styles.periodCount} aria-hidden="true">
                      {upcomingCount}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            {groups.map((group) => (
              <div key={group.label} className={styles.group}>
                <p className={styles.groupLabel}>{group.label}</p>
                <div className={styles.listItems}>
                  {group.meetings.map((meeting) => {
                    const pressed = selected?.id === meeting.id;
                    const soon =
                      activePeriod === "upcoming"
                        ? soonLabel(meeting, now)
                        : null;
                    return (
                      <button
                        key={meeting.id}
                        type="button"
                        data-meeting-item
                        data-period={meetingPeriod(meeting)}
                        className={styles.meetingCard}
                        onClick={() => setSelectedId(meeting.id)}
                        aria-pressed={pressed}
                      >
                        <span className={styles.dateTile} aria-hidden="true">
                          <strong>
                            {new Intl.DateTimeFormat(undefined, {
                              day: "numeric",
                            }).format(new Date(meeting.startAt))}
                          </strong>
                          <span>
                            {new Intl.DateTimeFormat(undefined, {
                              month: "short",
                            }).format(new Date(meeting.startAt))}
                          </span>
                        </span>
                        <span className={styles.cardContent}>
                          <span className={styles.cardTitle}>
                            {meeting.title}
                          </span>
                          <span className={styles.cardTime}>
                            <span className="sr-only">
                              {formatWhen(meeting.startAt)}.{" "}
                            </span>
                            <span aria-hidden="true">
                              {formatTime(meeting.startAt)} –{" "}
                              {formatTime(meeting.endAt)} ·{" "}
                              {meeting.location ||
                                MEETING_TYPE_LABELS[meeting.type]}
                            </span>
                          </span>
                        </span>
                        {activePeriod === "past" ? (
                          <span
                            className={styles.cardPill}
                            data-tone={meeting.status.toLowerCase()}
                          >
                            {MEETING_STATUS_LABELS[meeting.status]}
                          </span>
                        ) : soon ? (
                          <span className={styles.cardPill} data-tone="soon">
                            {soon}
                          </span>
                        ) : (
                          <ChevronRight
                            className={styles.cardChevron}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {visibleMeetings.length === 0 ? (
              <p className={styles.listEmpty}>
                No {activePeriod} meetings in the loaded list.
              </p>
            ) : null}
            {feed.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={feed.isFetchingNextPage}
                onClick={() => void feed.fetchNextPage()}
              >
                {feed.isFetchingNextPage ? "Loading…" : "Load more meetings"}
              </Button>
            ) : null}
          </section>
          {selected ? (
            <div className="min-w-0">
              <MeetingDetail
                key={selected.id}
                meeting={selected}
                now={now}
                participant={participant ?? null}
                canRespond={canRespond}
                submitting={mutations.respond.isPending}
                onRespond={respond}
                isOrganizer={isOrganizer}
                canOrganize={canOrganize}
                canRemove={canManage}
                onRemove={async () => {
                  await mutations.remove.mutateAsync(selected.id);
                  setSelectedId(null);
                  if (createdId === selected.id) setCreatedId(null);
                  setNotice("Meeting removed.");
                }}
                onUpdate={async (input) => {
                  const updated = await mutations.update.mutateAsync({
                    id: selected.id,
                    input,
                  });
                  setNotice("Meeting updated.");
                  setPeriod(null);
                  return updated;
                }}
                savingMinutes={mutations.setMinutes.isPending}
                onSaveMinutes={saveMinutes}
                creatingActionItem={mutations.createActionItem.isPending}
                onAddActionItem={addActionItem}
                onJoin={() =>
                  setCall({ meetingId: selected.id, stage: "lobby" })
                }
              />
            </div>
          ) : (
            <section className={styles.emptyDetail}>
              <CalendarDays aria-hidden="true" />
              <h2>No {activePeriod} meetings to show</h2>
              <p>
                Choose another view
                {feed.hasNextPage ? " or load more meetings" : ""} to explore
                your schedule.
              </p>
            </section>
          )}
        </div>
      )}
      {call && callMeeting && call.stage === "lobby" ? (
        <MeetingLobby
          meeting={callMeeting}
          userId={access.userId}
          session={session}
          onBack={() => setCall(null)}
          onJoin={(options) =>
            setCall({ meetingId: callMeeting.id, stage: "room", options })
          }
        />
      ) : null}
      {call && callMeeting && call.stage === "room" && session.data ? (
        <JitsiMeetingRoom
          session={session.data}
          meetingTitle={callMeeting.title}
          options={call.options}
          onLeave={() => setCall(null)}
          canEndForEveryone={callCanEnd}
          onEndForEveryone={() => void endMeeting(callMeeting.id)}
          endingForEveryone={mutations.transition.isPending}
        />
      ) : null}
    </div>
  );
}

function Avatar({
  person,
  small = false,
}: {
  person: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  };
  small?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(styles.avatar, small && styles.avatarSmall)}
      data-tone={avatarTone(person.id)}
    >
      {initials(person)}
    </span>
  );
}

function MeetingDetail({
  meeting,
  now,
  participant,
  canRespond,
  submitting,
  onRespond,
  isOrganizer,
  canOrganize,
  canRemove,
  onRemove,
  onUpdate,
  savingMinutes,
  onSaveMinutes,
  creatingActionItem,
  onAddActionItem,
  onJoin,
}: {
  meeting: Meeting;
  now: number;
  participant: Meeting["participants"][number] | null;
  canRespond: boolean;
  submitting: boolean;
  onRespond: (response: "ACCEPTED" | "DECLINED") => void;
  isOrganizer: boolean;
  canOrganize: boolean;
  canRemove: boolean;
  onRemove: () => Promise<void>;
  onUpdate: (input: UpdateMeetingInput) => Promise<Meeting>;
  savingMinutes: boolean;
  onSaveMinutes: (minutes: string) => Promise<boolean>;
  creatingActionItem: boolean;
  onAddActionItem: (title: string) => Promise<boolean>;
  onJoin: () => void;
}) {
  const minutesId = useId();
  const actionItemId = useId();
  const participantsId = useId();
  const [minutesDraft, setMinutesDraft] = useState(meeting.minutes ?? "");
  const [editingNotes, setEditingNotes] = useState(false);
  const notesEditorRef = useRef<HTMLTextAreaElement>(null);
  const notesButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditingNotes = useRef(false);
  const [showParticipants, setShowParticipants] = useState(false);
  const [addingActionItem, setAddingActionItem] = useState(false);
  const [actionItemTitle, setActionItemTitle] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  useEffect(() => {
    if (editingNotes) notesEditorRef.current?.focus();
    else if (wasEditingNotes.current) notesButtonRef.current?.focus();
    wasEditingNotes.current = editingNotes;
  }, [editingNotes]);
  // Mirrors the backend's own, deliberately looser gate on
  // `MeetingsService.getJitsiSession`: the organizer always qualifies, even
  // without the `meeting.update` grant `canOrganize` additionally requires.
  const canJoin =
    meeting.type !== "PHYSICAL" &&
    meeting.status === "SCHEDULED" &&
    (isOrganizer || participant !== null);
  const period = meetingPeriod(meeting);
  const accepted = meeting.participants.filter(
    (item) => item.response === "ACCEPTED",
  );
  const agenda = meeting.agenda ? noteLines(meeting.agenda) : [];
  const notes = meeting.minutes ? noteLines(meeting.minutes) : [];
  const reminderMinutes = meeting.reminderAt
    ? Math.round(
        (new Date(meeting.startAt).getTime() -
          new Date(meeting.reminderAt).getTime()) /
          60_000,
      )
    : null;

  // Opens the notes editor with the current notes, from the banner or the card.
  function startNotes() {
    setMinutesDraft(meeting.minutes ?? "");
    setEditingNotes(true);
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/meetings?meetingId=${meeting.id}`,
      );
      setLinkCopied(true);
    } catch {
      setLinkCopied(false);
    }
  }

  async function submitActionItem() {
    const title = actionItemTitle.trim();
    if (!title) return;
    const created = await onAddActionItem(title);
    if (created) {
      setActionItemTitle("");
      setAddingActionItem(false);
    }
  }

  const statusPill = (
    <span
      className={styles.statusPill}
      data-tone={
        period === "upcoming" ? "scheduled" : meeting.status.toLowerCase()
      }
    >
      {meeting.status === "COMPLETED" ? (
        <Check aria-hidden="true" className="size-3.5" />
      ) : null}
      {MEETING_STATUS_LABELS[meeting.status]}
    </span>
  );
  const start = countdown(meeting, now);

  return (
    <section
      data-meeting-detail
      aria-labelledby="meeting-detail-title"
      className={styles.detail}
    >
      <div className={styles.detailHeader}>
        <span
          className={styles.detailDate}
          data-tone={period === "upcoming" ? "dark" : "light"}
          aria-hidden="true"
        >
          <strong>
            {new Intl.DateTimeFormat(undefined, { day: "numeric" }).format(
              new Date(meeting.startAt),
            )}
          </strong>
          <span>
            {new Intl.DateTimeFormat(undefined, { month: "short" }).format(
              new Date(meeting.startAt),
            )}
          </span>
        </span>
        <div className={styles.detailHeading}>
          <div className={styles.titleRow}>
            <h2 id="meeting-detail-title">{meeting.title}</h2>
            {period === "past" ? statusPill : null}
          </div>
          {period === "upcoming" ? (
            <div className={styles.pillRow}>{statusPill}</div>
          ) : null}
          <div className={styles.detailMeta}>
            <span>
              {period === "upcoming" ? (
                <Clock3 aria-hidden="true" />
              ) : (
                <CalendarDays aria-hidden="true" />
              )}
              {whenLine(meeting, new Date(now))}
              {period === "upcoming"
                ? ` · ${durationLabel(meeting.startAt, meeting.endAt)}`
                : ""}
            </span>
            <span>
              {meeting.type === "PHYSICAL" ? (
                <MapPin aria-hidden="true" />
              ) : (
                <Video aria-hidden="true" />
              )}
              {meeting.location
                ? `${MEETING_TYPE_LABELS[meeting.type]} · ${meeting.location}`
                : `${MEETING_TYPE_LABELS[meeting.type]} · ${MEETING_FORMAT_HINTS[meeting.type]}`}
            </span>
          </div>
        </div>
      </div>
      {canOrganize || canRemove ? (
        <div className={styles.detailActions}>
          {canOrganize ? (
            <EditMeetingDialog meeting={meeting} onSave={onUpdate} />
          ) : null}
          {canRemove ? (
            <RemoveMeetingDialog title={meeting.title} onRemove={onRemove} />
          ) : null}
        </div>
      ) : null}

      {period === "upcoming" ? (
        <div className={styles.banner}>
          <div className={styles.bannerTop}>
            <div className={styles.countdown}>
              <span>{start.label}</span>
              <strong>{start.value}</strong>
            </div>
            <div className={styles.bannerPeople}>
              {accepted.length > 0 ? (
                <span className={styles.avatarStack}>
                  {accepted.slice(0, 4).map((person) => (
                    <Avatar key={person.id} person={person} small />
                  ))}
                </span>
              ) : null}
              <span>
                {accepted.length > 0
                  ? `${nameList(accepted.map((person) => person.firstName || personName(person)))} ${accepted.length === 1 ? "has" : "have"} accepted`
                  : meeting.participants.length > 0
                    ? "Waiting for replies from the invitees"
                    : "No one else is invited yet"}
              </span>
            </div>
          </div>
          <div className={styles.bannerActions}>
            {canJoin ? (
              <button
                type="button"
                className={styles.joinButton}
                onClick={onJoin}
              >
                <Video aria-hidden="true" />
                Join meeting
              </button>
            ) : null}
            <button
              type="button"
              className={styles.ghostButton}
              onClick={() => void copyInviteLink()}
            >
              <Link2 aria-hidden="true" />
              {linkCopied ? "Link copied" : "Copy invite link"}
            </button>
          </div>
        </div>
      ) : meeting.status !== "CANCELLED" ? (
        <div className={styles.banner}>
          <div className={styles.recapHead}>
            <div>
              <strong className={styles.recapTitle}>
                This meeting ended at {formatTime(meeting.endAt)}
              </strong>
              <span className={styles.recapText}>
                Capture notes and follow-ups while it is still fresh.
              </span>
            </div>
            <div className={styles.bannerActions}>
              {/* Still scheduled after its end time: nobody completed it yet. */}
              {canJoin ? (
                <button
                  type="button"
                  className={styles.ghostButton}
                  onClick={onJoin}
                >
                  <Video aria-hidden="true" />
                  Join meeting
                </button>
              ) : null}
              {canOrganize ? (
                <button
                  type="button"
                  className={styles.joinButton}
                  onClick={startNotes}
                  disabled={editingNotes}
                >
                  <FileText aria-hidden="true" />
                  {meeting.minutes ? "Edit recap" : "Write recap"}
                </button>
              ) : null}
            </div>
          </div>
          <dl className={styles.recapStats}>
            <div>
              <dt>Duration</dt>
              <dd>{durationLabel(meeting.startAt, meeting.endAt)}</dd>
            </div>
            <div>
              <dt>Accepted</dt>
              <dd>
                {accepted.length} of {meeting.participants.length}
              </dd>
            </div>
            <div>
              <dt>Notes</dt>
              <dd>{meeting.minutes ? "Saved" : "None yet"}</dd>
            </div>
          </dl>
        </div>
      ) : null}

      {participant ? (
        <div className={styles.respondCard}>
          <p>
            Your response:{" "}
            <strong>{PARTICIPANT_RESPONSE_LABELS[participant.response]}</strong>
          </p>
          {canRespond ? (
            <div
              className="flex gap-2"
              role="group"
              aria-label="Respond to meeting invitation"
            >
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => void onRespond("ACCEPTED")}
              >
                Accept
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => void onRespond("DECLINED")}
              >
                Decline
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <dl className={styles.overview}>
        <div className={styles.overviewCard}>
          <dt>Organizer</dt>
          <dd className={styles.personRow}>
            <Avatar person={meeting.organizer} />
            <span className="min-w-0">
              <strong>{personName(meeting.organizer)}</strong>
              <span className={styles.metaHint}>{meeting.organizer.email}</span>
            </span>
          </dd>
        </div>
        <div className={styles.overviewCard}>
          <dt>Format</dt>
          <dd className={styles.personRow}>
            <span className={styles.formatTile} aria-hidden="true">
              {meeting.type === "PHYSICAL" ? <MapPin /> : <Video />}
            </span>
            <span className="min-w-0">
              <strong>{MEETING_TYPE_LABELS[meeting.type]}</strong>
              <span className={styles.metaHint}>
                {meeting.type === "PHYSICAL"
                  ? meeting.location || MEETING_FORMAT_HINTS.PHYSICAL
                  : MEETING_FORMAT_HINTS[meeting.type]}
              </span>
            </span>
          </dd>
        </div>
        <div className={styles.overviewCard}>
          <dt>Participants</dt>
          <dd>
            {meeting.participants.length === 0 ? (
              <span className={styles.metaHint}>No one invited yet</span>
            ) : (
              <span className={styles.avatarStack}>
                {meeting.participants.slice(0, 4).map((person) => (
                  <Avatar key={person.id} person={person} small />
                ))}
                {meeting.participants.length > 4 ? (
                  <span className={styles.moreAvatar} aria-hidden="true">
                    +{meeting.participants.length - 4}
                  </span>
                ) : null}
              </span>
            )}
          </dd>
          <dd>
            <button
              type="button"
              className={styles.linkButton}
              aria-expanded={showParticipants}
              aria-controls={participantsId}
              onClick={() => setShowParticipants((value) => !value)}
            >
              {showParticipants
                ? "Hide participants"
                : `View all ${meeting.participants.length}`}
              <ArrowRight aria-hidden="true" />
            </button>
          </dd>
        </div>
      </dl>
      <div
        id={participantsId}
        hidden={!showParticipants}
        className={styles.participants}
      >
        <h3>Participants</h3>
        {meeting.participants.length === 0 ? (
          <p className={styles.metaHint}>No participants invited yet.</p>
        ) : null}
        <ul>
          {meeting.participants.map((item) => (
            <li key={item.id}>
              <span className={styles.personRow}>
                <Avatar person={item} small />
                {personName(item)}
              </span>
              <span
                data-participant-response={item.response}
                className={styles.metaHint}
              >
                {PARTICIPANT_RESPONSE_LABELS[item.response]}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {agenda.length > 0 || meeting.description ? (
        <div className={styles.twoCards}>
          {agenda.length > 0 ? (
            <section className={styles.infoCard}>
              <h3>Agenda</h3>
              <ol className={styles.agendaList}>
                {agenda.map((item, index) => (
                  <li key={`${index}-${item}`}>
                    <span className={styles.agendaIndex} aria-hidden="true">
                      {index + 1}
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {meeting.description ? (
            <section className={styles.infoCard}>
              <h3>About this meeting</h3>
              <p className={styles.aboutText}>{meeting.description}</p>
              {reminderMinutes !== null && reminderMinutes > 0 ? (
                <p className={styles.reminder}>
                  <BellRing aria-hidden="true" />
                  Reminder{" "}
                  {meeting.reminderAt &&
                  new Date(meeting.reminderAt).getTime() <= now
                    ? "sent"
                    : "goes"}{" "}
                  to all participants{" "}
                  {reminderMinutes >= 60 && reminderMinutes % 60 === 0
                    ? `${reminderMinutes / 60} hour${reminderMinutes === 60 ? "" : "s"}`
                    : `${reminderMinutes} min`}{" "}
                  before
                </p>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      <section
        className={styles.sectionCard}
        data-empty={meeting.minutes || editingNotes ? "false" : "true"}
        aria-labelledby={`${minutesId}-title`}
      >
        <div className={styles.sectionHead}>
          <span className={styles.sectionIcon} aria-hidden="true">
            <FileText />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id={`${minutesId}-title`}>Meeting notes</h3>
            <p className={styles.sectionSub}>
              {meeting.minutes
                ? `Last updated ${formatWhen(meeting.updatedAt)}`
                : period === "upcoming"
                  ? "No notes yet. Prepare talking points before you join."
                  : "No notes yet."}
            </p>
          </div>
          {canOrganize && meeting.minutes && !editingNotes ? (
            <Button
              ref={notesButtonRef}
              variant="outline"
              size="sm"
              onClick={startNotes}
            >
              <FileText aria-hidden="true" />
              Edit meeting notes
            </Button>
          ) : null}
        </div>
        {editingNotes && canOrganize ? (
          <div className="space-y-3">
            <Label htmlFor={minutesId} className="sr-only">
              Meeting notes
            </Label>
            <textarea
              ref={notesEditorRef}
              id={minutesId}
              rows={5}
              value={minutesDraft}
              placeholder="Write what was discussed, decisions made, and next steps. One point per line."
              disabled={savingMinutes}
              className="border-input placeholder:text-muted-foreground focus-visible:ring-ring/50 flex w-full rounded-xl border bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:ring-3 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              onChange={(event) => setMinutesDraft(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={savingMinutes || minutesDraft.trim() === ""}
                aria-busy={savingMinutes}
                onClick={async () => {
                  if (await onSaveMinutes(minutesDraft)) setEditingNotes(false);
                }}
              >
                {savingMinutes ? "Saving…" : "Save meeting notes"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={savingMinutes}
                onClick={() => setEditingNotes(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : notes.length > 0 ? (
          <ul className={styles.notesBox}>
            {notes.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        ) : canOrganize ? (
          <div>
            <Button ref={notesButtonRef} size="sm" onClick={startNotes}>
              <Plus aria-hidden="true" />
              Add meeting notes
            </Button>
          </div>
        ) : null}
      </section>

      {canOrganize ? (
        <section
          className={styles.sectionCard}
          aria-labelledby={`${actionItemId}-title`}
        >
          <div className={styles.sectionHead}>
            <span
              className={styles.sectionIcon}
              data-tone="green"
              aria-hidden="true"
            >
              <CheckCircle2 />
            </span>
            <div className="min-w-0 flex-1">
              <h3 id={`${actionItemId}-title`}>Action items</h3>
              <p className={styles.sectionSub}>
                Turn meeting decisions into follow-up tasks.
              </p>
            </div>
            {!addingActionItem ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAddingActionItem(true)}
              >
                <Plus aria-hidden="true" />
                Add action item
              </Button>
            ) : null}
          </div>
          {addingActionItem ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1">
                <Label htmlFor={actionItemId}>Title</Label>
                <Input
                  id={actionItemId}
                  value={actionItemTitle}
                  disabled={creatingActionItem}
                  onChange={(event) => setActionItemTitle(event.target.value)}
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={creatingActionItem || actionItemTitle.trim() === ""}
                  aria-busy={creatingActionItem}
                  onClick={() => void submitActionItem()}
                >
                  {creatingActionItem ? "Adding…" : "Add"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={creatingActionItem}
                  onClick={() => {
                    setAddingActionItem(false);
                    setActionItemTitle("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
