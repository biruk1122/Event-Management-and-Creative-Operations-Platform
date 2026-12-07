import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { DocumentRecord } from "../lib/documents-types";
import { CreateDocumentDialog } from "./create-document-dialog";

vi.mock("../api/documents-gateway", () => ({ uploadDocumentFile: vi.fn() }));

const created = {
  id: "doc-1",
  displayName: "Vendor contract",
  fileAvailable: false,
} as unknown as DocumentRecord;

const txt = (name: string) =>
  new File(["content"], name, { type: "text/plain" });

function setup(uploadFile: (id: string, file: File) => Promise<unknown>) {
  const onCreate = vi.fn(async () => ({
    status: "success" as const,
    document: created,
  }));
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CreateDocumentDialog
      open
      onOpenChange={onOpenChange}
      projects={[]}
      onCreate={onCreate}
      onCreated={onCreated}
      uploadFile={uploadFile}
    />,
  );
  return { onCreate, onCreated, onOpenChange };
}

describe("CreateDocumentDialog file", () => {
  it("creates the document, then uploads its single file", async () => {
    const user = userEvent.setup();
    const uploadFile = vi.fn<(id: string, file: File) => Promise<void>>(
      async () => undefined,
    );
    const { onCreate, onCreated, onOpenChange } = setup(uploadFile);
    await user.type(screen.getByLabelText("Name"), "Vendor contract");
    await user.upload(
      screen.getByLabelText("Choose document file"),
      txt("contract.txt"),
    );
    await user.click(screen.getByRole("button", { name: "Create document" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(uploadFile.mock.calls[0]?.[0]).toBe("doc-1");
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ fileAvailable: true }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("holds one file: choosing another replaces the first", async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    const input = screen.getByLabelText("Choose document file");
    await user.upload(input, txt("first.txt"));
    await user.upload(input, txt("second.txt"));
    expect(screen.getByText(/second\.txt/)).toBeVisible();
    expect(screen.queryByText(/first\.txt/)).not.toBeInTheDocument();
  });

  it("keeps the document when the upload fails and retries without creating it again", async () => {
    const user = userEvent.setup();
    let fail = true;
    const uploadFile = vi.fn(async () => {
      if (fail) throw new Error("Storage is unavailable.");
    });
    const { onCreate, onCreated } = setup(uploadFile);
    await user.type(screen.getByLabelText("Name"), "Vendor contract");
    await user.upload(
      screen.getByLabelText("Choose document file"),
      txt("contract.txt"),
    );
    await user.click(screen.getByRole("button", { name: "Create document" }));
    expect(
      await screen.findByText(
        /Document "Vendor contract" was created, but its file could not be uploaded: Storage is unavailable\./,
      ),
    ).toBeVisible();
    expect(onCreated).not.toHaveBeenCalled();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry upload" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(uploadFile).toHaveBeenCalledTimes(2);
  });

  it("creates a document with no file when none is chosen", async () => {
    const user = userEvent.setup();
    const uploadFile = vi.fn();
    const { onCreated } = setup(uploadFile);
    await user.type(screen.getByLabelText("Name"), "Vendor contract");
    await user.click(screen.getByRole("button", { name: "Create document" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(uploadFile).not.toHaveBeenCalled();
  });
});
