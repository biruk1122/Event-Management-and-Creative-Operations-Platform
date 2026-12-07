import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Letter } from "../lib/letters-types";
import { CreateLetterDialog } from "./create-letter-dialog";

vi.mock("../api/letters-gateway", () => ({
  getReferencePreview: vi.fn(async () => "LCM-OTH-2026-001"),
  uploadLetterFile: vi.fn(),
}));

const letter = {
  id: "letter-1",
  referenceNumber: "LCM-OTH-2026-001",
  attachmentCount: 0,
} as unknown as Letter;

const txt = (name: string) =>
  new File(["content"], name, { type: "text/plain" });

function setup(uploadFile: (id: string, file: File) => Promise<unknown>) {
  const onCreate = vi.fn(async () => ({ status: "success" as const, letter }));
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CreateLetterDialog
      open
      onOpenChange={onOpenChange}
      projects={[]}
      defaultDirection="INCOMING"
      onCreate={onCreate}
      onCreated={onCreated}
      uploadFile={uploadFile}
    />,
  );
  return { onCreate, onCreated, onOpenChange };
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Subject"), "Venue agreement");
  await user.type(screen.getByLabelText("From"), "City Hall");
}

describe("CreateLetterDialog attachments", () => {
  it("registers the letter, uploads several files to it, and reports the count", async () => {
    const user = userEvent.setup();
    const uploadFile = vi.fn<(id: string, file: File) => Promise<void>>(
      async () => undefined,
    );
    const { onCreate, onCreated, onOpenChange } = setup(uploadFile);
    await fillRequired(user);
    await user.upload(screen.getByLabelText("Choose letter attachments"), [
      txt("one.txt"),
      txt("two.txt"),
    ]);
    expect(screen.getByText(/one\.txt/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Register letter" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(uploadFile.mock.calls.map(([id, f]) => [id, f.name])).toEqual([
      ["letter-1", "one.txt"],
      ["letter-1", "two.txt"],
    ]);
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentCount: 2 }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("registers without uploading when no file is chosen", async () => {
    const user = userEvent.setup();
    const uploadFile = vi.fn<(id: string, file: File) => Promise<void>>(
      async () => undefined,
    );
    const { onCreated } = setup(uploadFile);
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Register letter" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it("keeps the letter when an upload fails and retries only the rest, never registering it twice", async () => {
    const user = userEvent.setup();
    let failTwo = true;
    const uploadFile = vi.fn(async (_id: string, file: File) => {
      if (file.name === "two.txt" && failTwo)
        throw new Error("Storage is unavailable.");
    });
    const { onCreate, onCreated, onOpenChange } = setup(uploadFile);
    await fillRequired(user);
    await user.upload(screen.getByLabelText("Choose letter attachments"), [
      txt("one.txt"),
      txt("two.txt"),
      txt("three.txt"),
    ]);
    await user.click(screen.getByRole("button", { name: "Register letter" }));

    const alert = await screen.findByText(
      /Letter LCM-OTH-2026-001 was registered, but 2 files could not be uploaded: Storage is unavailable\./,
    );
    expect(alert).toBeVisible();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText(/two\.txt/)).toBeVisible();
    expect(screen.queryByText(/one\.txt/)).not.toBeInTheDocument();
    // The details are locked once the letter exists.
    expect(screen.getByLabelText("Subject")).toBeDisabled();

    failTwo = false;
    await user.click(screen.getByRole("button", { name: "Retry upload" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(uploadFile.mock.calls.map(([, f]) => f.name)).toEqual([
      "one.txt",
      "two.txt",
      "two.txt",
      "three.txt",
    ]);
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentCount: 3 }),
    );
  });

  it("still refreshes the list when closed after a failed upload", async () => {
    const user = userEvent.setup();
    const uploadFile = vi.fn(async () => {
      throw new Error("Storage is unavailable.");
    });
    const { onCreated } = setup(uploadFile);
    await fillRequired(user);
    await user.upload(
      screen.getByLabelText("Choose letter attachments"),
      txt("one.txt"),
    );
    await user.click(screen.getByRole("button", { name: "Register letter" }));
    await screen.findByText(/was registered, but 1 file could not/);
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: "letter-1", attachmentCount: 0 }),
    );
  });

  it("rejects an unsupported file before anything is created", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const uploadFile = vi.fn();
    const { onCreate } = setup(uploadFile);
    await user.upload(
      screen.getByLabelText("Choose letter attachments"),
      new File(["x"], "setup.exe", { type: "application/x-msdownload" }),
    );
    expect(await screen.findByText(/setup\.exe: Choose a PDF/)).toBeVisible();
    expect(screen.queryByLabelText("Selected files")).not.toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
