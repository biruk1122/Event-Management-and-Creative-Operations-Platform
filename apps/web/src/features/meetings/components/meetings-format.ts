/** Display helpers shared by the meetings list, detail, lobby and call views. */

export interface MeetingPersonLike {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
}

export function personName(person: Omit<MeetingPersonLike, "id">) {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  return name || person.email;
}

export function initials(person: Omit<MeetingPersonLike, "id">) {
  const letters = [person.firstName, person.lastName]
    .filter(Boolean)
    .map((part) => part!.charAt(0))
    .join("");
  return (letters || person.email.charAt(0)).toUpperCase();
}

/** A stable tone (0–3) for a person, so their avatar keeps its colour. */
export function avatarTone(personId: string) {
  let hash = 0;
  for (const character of personId)
    hash = (hash + character.charCodeAt(0)) % 997;
  return String(hash % 4);
}

export function formatTime(value: string | number | Date) {
  return new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(
    new Date(value),
  );
}

/** "30 min", "1 h", "1 h 30 min". */
export function durationLabel(startAt: string, endAt: string) {
  const minutes = Math.max(
    0,
    Math.round(
      (new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000,
    ),
  );
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
