import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ReportDraftForm,
  type ReportDraftFormHandle,
} from "./report-draft-form";
import type { ReportDetail } from "../lib/report-presentation";

const campaigns = vi.hoisted(() => ({ listCampaigns: vi.fn() }));
vi.mock("@/features/campaigns/api/campaigns-gateway", () => ({
  listCampaigns: campaigns.listCampaigns,
}));

describe("Report draft interactions", () => {
  it("preserves narrative values across period switches, but saves only current sections", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ReportDraftForm today="2024-02-01" onCancel={vi.fn()} onSave={save} />,
    );
    await user.type(screen.getByLabelText("Title"), "Daily progress");
    await user.type(screen.getByLabelText("Description"), "Studio day");
    await user.type(
      screen.getByLabelText("Problems encountered"),
      "Keep this blocker",
    );
    await user.type(screen.getByLabelText("Next day's plan"), "Next steps");
    expect(screen.getByText("2 of 2 filled")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: /^Monthly/ }));
    await user.type(
      screen.getByLabelText("Employee performance"),
      "Monthly notes",
    );
    await user.click(screen.getByRole("radio", { name: /^Daily/ }));
    expect(screen.getByLabelText("Problems encountered")).toHaveValue(
      "Keep this blocker",
    );
    fireEvent.change(screen.getByLabelText("Period start (EAT)"), {
      target: { value: "2024-02-01" },
    });
    // A daily report's end follows its start.
    expect(
      screen.getByRole("status", { name: "Period end (EAT)" }),
    ).toHaveTextContent("Thu, Feb 1, 2024");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledWith(
      {
        title: "Daily progress",
        type: "DAILY",
        description: "Studio day",
        periodStart: "2024-02-01",
        periodEnd: "2024-02-01",
        workspaceIds: [],
        problemsEncountered: "Keep this blocker",
        nextDayPlan: "Next steps",
      },
      [],
    );
  });

  it("keeps the initiating save focused and blocks repeat submit while busy", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const props = { onCancel: vi.fn(), onSave: save };
    const { rerender } = render(<ReportDraftForm {...props} />);
    const button = screen.getByRole("button", { name: "Save draft" });
    button.focus();
    rerender(<ReportDraftForm {...props} busy />);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByLabelText("Title")).toHaveAttribute("readonly");
    await user.click(button);
    fireEvent.submit(screen.getByRole("form", { name: "Report draft" }));
    expect(save).not.toHaveBeenCalled();
    rerender(<ReportDraftForm {...props} />);
    expect(button).toHaveFocus();
  });

  it("saves the required description", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ReportDraftForm today="2024-02-01" onCancel={vi.fn()} onSave={save} />,
    );
    await user.type(screen.getByLabelText("Title"), "Daily progress");
    await user.type(
      screen.getByLabelText("Description"),
      "A quick summary of today.",
    );
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "A quick summary of today.",
      }),
      [],
    );
  });

  it("does not show the attachments field unless canAttach is set", () => {
    render(<ReportDraftForm onCancel={vi.fn()} onSave={vi.fn()} />);
    expect(
      screen.queryByRole("heading", { name: "Attachments" }),
    ).not.toBeInTheDocument();
  });

  it("collects selected files locally and passes them to onSave, with a remove option", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<ReportDraftForm canAttach onCancel={vi.fn()} onSave={save} />);
    await user.type(screen.getByLabelText("Title"), "Daily progress");
    await user.type(screen.getByLabelText("Description"), "Notes attached");

    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    const input = screen.getByLabelText<HTMLInputElement>("Add attachments");
    await user.upload(input, file);
    expect(await screen.findByText("notes.txt")).toBeVisible();
    expect(screen.getByText("5 B · Ready to upload")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    expect(screen.queryByText("notes.txt")).not.toBeInTheDocument();

    await user.upload(input, file);
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledWith(expect.anything(), [file]);
  });

  it("offers only Daily, Weekly and Monthly for a new report", () => {
    render(<ReportDraftForm onCancel={vi.fn()} onSave={vi.fn()} />);
    const group = screen.getByRole("group", { name: "Report type" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => (radio as HTMLInputElement).value),
    ).toEqual(["DAILY", "WEEKLY", "MONTHLY"]);
    expect(within(group).getByRole("radio", { name: /^Daily/ })).toBeChecked();
  });

  it("keeps an existing completion draft's type, campaign and dates when edited (EVE-234)", async () => {
    campaigns.listCampaigns.mockResolvedValue({
      items: [
        { id: "c1", workspaceId: "ws-c1", name: "Launch push" },
        { id: "c2", workspaceId: "ws-c2", name: "Album tour" },
      ],
      page: 1,
      pageSize: 100,
      total: 2,
    });
    const user = userEvent.setup();
    const save = vi.fn();
    const initial = {
      id: "r1",
      title: "Launch push results",
      type: "CAMPAIGN_COMPLETION",
      description: "Campaign wrap-up",
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      workspaceIds: ["ws-c1"],
      sources: [],
      majorAchievements: "Sold out",
    } as unknown as ReportDetail;
    render(
      <ReportDraftForm initial={initial} onCancel={vi.fn()} onSave={save} />,
    );
    const group = screen.getByRole("group", { name: "Report type" });
    expect(
      within(group).getByRole("radio", { name: /^Campaign completion/ }),
    ).toBeChecked();
    await screen.findByRole("option", { name: "Album tour" });
    await user.selectOptions(
      screen.getByLabelText("Campaign", { exact: true }),
      "ws-c2",
    );
    // A completion period ends on or after it starts.
    fireEvent.change(screen.getByLabelText("Period end (EAT)"), {
      target: { value: "2026-09-20" },
    });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText("Period end (EAT)"),
    ).toHaveAccessibleDescription("The period can't end before it starts.");
    fireEvent.change(screen.getByLabelText("Period end (EAT)"), {
      target: { value: "2026-10-31" },
    });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledWith(
      {
        title: "Launch push results",
        type: "CAMPAIGN_COMPLETION",
        description: "Campaign wrap-up",
        periodStart: "2026-10-01",
        periodEnd: "2026-10-31",
        workspaceIds: ["ws-c2"],
        majorAchievements: "Sold out",
      },
      [],
    );
  });

  it("derives weekly and monthly periods the API accepts", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ReportDraftForm today="2024-02-26" onCancel={vi.fn()} onSave={save} />,
    );
    await user.type(screen.getByLabelText("Title"), "Week");
    await user.type(screen.getByLabelText("Description"), "Weekly summary");
    await user.click(screen.getByRole("radio", { name: /^Weekly/ }));
    expect(screen.getByText("Feb 26 – Mar 3, 2024")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "WEEKLY",
        periodStart: "2024-02-26",
        periodEnd: "2024-03-03",
      }),
      [],
    );

    await user.click(screen.getByRole("radio", { name: /^Monthly/ }));
    expect(screen.getByLabelText("Month (EAT)")).toHaveValue("2024-02");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "MONTHLY",
        periodStart: "2024-02-01",
        periodEnd: "2024-02-29",
      }),
      [],
    );
  });

  it("explains what is missing instead of saving, and focuses it", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ReportDraftForm today="2024-02-01" onCancel={vi.fn()} onSave={save} />,
    );
    fireEvent.change(screen.getByLabelText("Period start (EAT)"), {
      target: { value: "" },
    });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).not.toHaveBeenCalled();
    const title = screen.getByLabelText("Title");
    expect(title).toHaveFocus();
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(title).toHaveAccessibleDescription("Give the report a title.");
    expect(screen.getByLabelText("Description")).toHaveAccessibleDescription(
      "Add a short description of this report.",
    );
    expect(
      screen.getByLabelText("Period start (EAT)"),
    ).toHaveAccessibleDescription("Choose when this report starts.");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Check the highlighted fields.",
    );
    // Fixing a field clears its message.
    await user.type(title, "Launch night");
    expect(title).not.toHaveAttribute("aria-invalid");
  });

  it("shows a save failure inside the form", () => {
    render(
      <ReportDraftForm
        error="A report for this period already exists."
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The draft was not saved. A report for this period already exists.",
    );
  });

  it("closes at once when untouched; with unsaved work it stays open and shakes", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const ref = createRef<ReportDraftFormHandle>();
    render(<ReportDraftForm ref={ref} onCancel={cancel} onSave={vi.fn()} />);
    act(() => ref.current?.requestClose());
    expect(cancel).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText("Title"), "Half written");
    act(() => ref.current?.requestClose());
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        "You have unsaved changes. Save the draft, or cancel to discard them.",
      ),
    ).toHaveAttribute("role", "status");
    const form = screen.getByRole("form", { name: "Report draft" });
    await waitFor(() => expect(form.className).toMatch(/shake/));
    expect(screen.getByLabelText("Title")).toHaveValue("Half written");
  });

  it("lets Cancel and Close discard unsaved work explicitly", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    render(<ReportDraftForm onCancel={cancel} onSave={vi.fn()} />);
    await user.type(screen.getByLabelText("Title"), "Throw away");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("treats a picked attachment as unsaved work", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const ref = createRef<ReportDraftFormHandle>();
    render(
      <ReportDraftForm
        ref={ref}
        canAttach
        onCancel={cancel}
        onSave={vi.fn()}
      />,
    );
    await user.upload(
      screen.getByLabelText("Add attachments"),
      new File(["x"], "notes.pdf", { type: "application/pdf" }),
    );
    act(() => ref.current?.requestClose());
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByText(/You have unsaved changes/)).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("tracks readiness for submission in the sidebar", async () => {
    const user = userEvent.setup();
    render(
      <ReportDraftForm
        today="2024-02-01"
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const progress = screen.getByRole("complementary", {
      name: "Draft progress",
    });
    expect(progress).toHaveTextContent("4 steps left before you can submit.");
    expect(screen.getByRole("img", { name: "20 percent ready" })).toBeVisible();
    await user.type(screen.getByLabelText("Title"), "Daily");
    await user.type(screen.getByLabelText("Description"), "Summary");
    await user.type(screen.getByLabelText("Problems encountered"), "None");
    await user.type(screen.getByLabelText("Next day's plan"), "Edit");
    expect(progress).toHaveTextContent("Ready to submit");
    expect(progress).toHaveTextContent("Everything reviewers need is here.");
    expect(
      screen.getByRole("img", { name: "100 percent ready" }),
    ).toBeVisible();
  });
});

describe("Report draft scope", () => {
  it("has no workspace links, and an edited draft keeps the ones it has", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(
      <ReportDraftForm
        initial={
          {
            id: "r2",
            title: "Linked daily",
            type: "DAILY",
            description: "Kept links",
            periodStart: "2024-02-01",
            periodEnd: "2024-02-01",
            workspaceIds: ["ws-1"],
            sources: [],
          } as unknown as ReportDetail
        }
        onCancel={vi.fn()}
        onSave={save}
      />,
    );
    expect(
      screen.queryByRole("heading", { name: "Related workspaces" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceIds: ["ws-1"] }),
      [],
    );
  });
});
