import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { AssignableMeetingPerson } from "../api/meetings-gateway";

import { CreateMeetingDialog } from "./create-meeting-dialog";

const PEOPLE: AssignableMeetingPerson[] = [
  {
    id: "person-1",
    email: "pat@example.test",
    firstName: "Pat",
    lastName: "One",
  },
  {
    id: "person-2",
    email: "robin@example.test",
    firstName: "Robin",
    lastName: "Two",
  },
];

function setup(
  options: {
    people?: AssignableMeetingPerson[];
    peopleUnavailable?: boolean;
  } = {},
) {
  const onCreate = vi.fn();
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CreateMeetingDialog
      open
      onOpenChange={onOpenChange}
      onCreate={onCreate}
      onCreated={onCreated}
      people={options.people ?? PEOPLE}
      peopleUnavailable={options.peopleUnavailable ?? false}
    />,
  );
  return { onCreate, onCreated, onOpenChange };
}

/** Fills the fields a valid meeting needs. */
function fillValid() {
  fireEvent.change(screen.getByLabelText("Meeting title"), {
    target: { value: "Weekly planning" },
  });
  fireEvent.change(screen.getByLabelText("Date"), {
    target: { value: "2026-10-20" },
  });
  fireEvent.change(screen.getByLabelText("Starts"), {
    target: { value: "09:00" },
  });
  fireEvent.change(screen.getByLabelText("Location"), {
    target: { value: "Studio A" },
  });
}

/** The dialog overlay, which sits outside the card. */
function overlay() {
  const element = document.querySelector<HTMLElement>(
    '[data-slot="dialog-overlay"]',
  );
  if (!element) throw new Error("dialog overlay not rendered");
  return element;
}

function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "Create meeting" }));
}

describe("CreateMeetingDialog", () => {
  it("has no Agenda field and keeps Description", () => {
    setup();
    expect(screen.getByLabelText("Description (optional)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Agenda/)).not.toBeInTheDocument();
  });

  it("computes the end time from the chosen duration", () => {
    setup();
    fillValid();
    expect(screen.getByText("9:30 AM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "1h" }));
    expect(screen.getByText("10:00 AM")).toBeInTheDocument();
  });

  it("creates an online meeting with no location and the computed times", async () => {
    const user = userEvent.setup();
    const { onCreate, onCreated } = setup();
    onCreate.mockResolvedValue({ id: "new-meeting" });
    fillValid();
    await user.click(screen.getByRole("radio", { name: "Online" }));
    expect(
      screen.getByText(/self-hosted Jitsi video room/),
    ).toBeInTheDocument();
    submit();
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith({ id: "new-meeting" }),
    );
    const input = onCreate.mock.calls[0]![0];
    expect(input).toEqual(
      expect.objectContaining({
        title: "Weekly planning",
        type: "ONLINE",
        participantIds: [],
      }),
    );
    expect(input).not.toHaveProperty("location");
    expect(input).not.toHaveProperty("agenda");
    const start = new Date(input.startAt).getTime();
    expect(new Date(input.endAt).getTime() - start).toBe(30 * 60_000);
  });

  it("rejects a missing date and whitespace-only titles", () => {
    const { onCreate } = setup();
    fillValid();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "" } });
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("title and a date");
    fireEvent.change(screen.getByLabelText("Date"), {
      target: { value: "2026-10-20" },
    });
    fireEvent.change(screen.getByLabelText("Meeting title"), {
      target: { value: "   " },
    });
    submit();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("requires a location for physical and hybrid meetings", () => {
    const { onCreate } = setup();
    fillValid();
    fireEvent.change(screen.getByLabelText("Location"), {
      target: { value: "" },
    });
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("location");
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("preserves fields and allows retry after an API rejection", async () => {
    const user = userEvent.setup();
    const { onCreate } = setup();
    onCreate.mockRejectedValue(
      new Error("You do not have permission to create meetings."),
    );
    fillValid();
    await user.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("permission");
    expect(screen.getByLabelText("Meeting title")).toHaveValue(
      "Weekly planning",
    );
    expect(
      screen.getByRole("button", { name: "Create meeting" }),
    ).toBeEnabled();
  });

  it("blocks duplicate submissions while saving", async () => {
    const user = userEvent.setup();
    const { onCreate } = setup();
    onCreate.mockReturnValue(new Promise(() => {}));
    fillValid();
    await user.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("cancels without creating a meeting", async () => {
    const user = userEvent.setup();
    const { onCreate, onOpenChange } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("closes from the header when nothing has been changed", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = setup();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("refuses to close with unsaved changes and shakes the form", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = setup();
    fillValid();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "You have unsaved changes. Create the meeting, or cancel to discard them.",
      ),
    ).toHaveAttribute("role", "status");
    expect(screen.getByRole("form", { name: "Create meeting" })).toBeVisible();
  });

  it("refuses an outside click while the form is dirty and shakes the card", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { onOpenChange } = setup();
    fillValid();
    await user.click(overlay());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("form", { name: "Create meeting" }).className,
      ).toMatch(/shake/),
    );
  });

  it("closes on an outside click when nothing has been changed", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { onOpenChange } = setup();
    await user.click(overlay());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("refuses an Escape press while the form is dirty", () => {
    const { onOpenChange } = setup();
    fillValid();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("searches, adds, and removes participants", async () => {
    const user = userEvent.setup();
    const { onCreate } = setup();
    onCreate.mockResolvedValue({ id: "new-meeting" });
    fillValid();
    const search = screen.getByLabelText("Participants (optional)");
    await user.type(search, "pat");
    expect(screen.queryByRole("button", { name: "Robin Two" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pat One" }));
    expect(search).toHaveValue("");
    expect(screen.getByText("Pat One")).toBeInTheDocument();
    // An added person leaves the suggestions.
    expect(
      screen.queryByRole("button", { name: "Pat One" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove Pat One" }));
    // Removed people return to the suggestions, so only the chip is gone.
    expect(
      screen.queryByRole("button", { name: "Remove Pat One" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Robin Two" }));
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ participantIds: ["person-2"] }),
    );
  });

  it("creates with no participants when none are selected", async () => {
    const { onCreate } = setup();
    onCreate.mockResolvedValue({ id: "new-meeting" });
    fillValid();
    submit();
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ participantIds: [] }),
    );
  });

  it("explains when participants cannot be loaded instead of showing an empty picker", () => {
    setup({ people: [], peopleUnavailable: true });
    expect(
      screen.getByText("Participants could not be loaded. Try again later."),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Participants (optional)"),
    ).not.toBeInTheDocument();
  });
});
