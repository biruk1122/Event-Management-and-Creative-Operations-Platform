import type { UseQueryResult } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { JitsiSession } from "../api/jitsi-gateway";
import type { Meeting } from "../api/meetings-gateway";
import { MeetingLobby } from "./meeting-lobby";

const meeting = {
  id: "meeting-1",
  workspaceId: null,
  title: "Design sync",
  description: null,
  agenda: null,
  minutes: null,
  type: "ONLINE",
  status: "SCHEDULED",
  organizer: {
    id: "organizer-1",
    email: "organizer@example.com",
    firstName: "Aster",
    lastName: "Bekele",
  },
  startAt: "2026-10-10T09:00:00.000Z",
  endAt: "2026-10-10T10:00:00.000Z",
  location: null,
  reminderAt: null,
  participants: [
    {
      id: "user-1",
      email: "user@example.com",
      firstName: "Biruk",
      lastName: "Fikadu",
      response: "ACCEPTED",
      respondedAt: null,
      invitedAt: "2026-10-01T09:00:00.000Z",
    },
    {
      id: "user-2",
      email: "sara@example.com",
      firstName: "Sara",
      lastName: null,
      response: "PENDING",
      respondedAt: null,
      invitedAt: "2026-10-01T09:00:00.000Z",
    },
  ],
  createdAt: "2026-10-01T09:00:00.000Z",
  updatedAt: "2026-10-01T09:00:00.000Z",
} as unknown as Meeting;

const ready = {
  isPending: false,
  isError: false,
  isSuccess: true,
  error: null,
  data: {
    domain: "meet.example.test",
    roomName: "lela-meeting-1",
    displayName: "Biruk Fikadu",
    moderator: false,
    jwt: null,
  },
} as unknown as UseQueryResult<JitsiSession>;

function renderLobby(
  session: UseQueryResult<JitsiSession> = ready,
  handlers = { onBack: vi.fn(), onJoin: vi.fn() },
) {
  render(
    <MeetingLobby
      meeting={meeting}
      userId="user-1"
      session={session}
      {...handlers}
    />,
  );
  return handlers;
}

describe("MeetingLobby", () => {
  it("shows the meeting, the host, the replies and the room", () => {
    renderLobby();
    expect(
      screen.getByRole("dialog", { name: "Design sync" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hosted by Aster Bekele/)).toBeVisible();
    expect(screen.getByText("1 of 2 accepted")).toBeVisible();
    expect(screen.getByText("lela-meeting-1")).toBeVisible();
    // The signed-in participant's own identity is in the top bar.
    expect(screen.getByText("user@example.com")).toBeVisible();
    // jsdom has no media devices; the preview says so instead of failing.
    expect(
      screen.getByText("This browser can't preview your camera."),
    ).toBeVisible();
  });

  it("joins with the chosen microphone and camera state", async () => {
    const user = userEvent.setup();
    const { onJoin } = renderLobby();
    await user.click(screen.getByRole("button", { name: "Camera" }));
    expect(screen.getByText("Camera off")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Join now" }));
    expect(onJoin).toHaveBeenCalledWith({
      audioMuted: false,
      videoMuted: true,
      present: false,
      devices: {},
    });
  });

  it("asks the room to present when joining to present", async () => {
    const user = userEvent.setup();
    const { onJoin } = renderLobby();
    await user.click(screen.getByRole("button", { name: "Microphone" }));
    expect(screen.getByText("Mic off")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Join and present" }));
    expect(onJoin).toHaveBeenCalledWith(
      expect.objectContaining({ audioMuted: true, present: true }),
    );
  });

  it("goes back with the Back button or Escape", async () => {
    const user = userEvent.setup();
    const { onBack } = renderLobby();
    const back = screen.getByRole("button", { name: "Back to meetings" });
    expect(back).toHaveFocus();
    await user.click(back);
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it("keeps joining disabled while the room is prepared, and explains a failure", () => {
    renderLobby({
      isPending: true,
      isError: false,
      isSuccess: false,
      error: null,
      data: undefined,
    } as unknown as UseQueryResult<JitsiSession>);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Preparing the meeting room…",
    );
    expect(screen.getByRole("button", { name: "Join now" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Join and present" }),
    ).toBeDisabled();
  });

  it("shows why the room cannot be joined", () => {
    renderLobby({
      isPending: false,
      isError: true,
      isSuccess: false,
      error: new Error("Video conferencing is not available for this meeting."),
      data: undefined,
    } as unknown as UseQueryResult<JitsiSession>);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Video conferencing is not available for this meeting.",
    );
    expect(screen.getByRole("button", { name: "Join now" })).toBeDisabled();
  });
});
