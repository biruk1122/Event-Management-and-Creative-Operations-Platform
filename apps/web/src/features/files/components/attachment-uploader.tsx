"use client";

import { useState } from "react";
import { Paperclip } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { uploadBatch } from "../lib/upload-batch";
import { StagedFilesField } from "./staged-files-field";

/**
 * Attach files to a record that already exists: choose, then attach, with
 * progress and a retry that continues from the file that failed. Callers show
 * it only to people who may attach; it adds no permission check of its own.
 */
export function AttachmentUploader({
  inputLabel,
  upload,
  onUploaded,
  multiple = true,
}: {
  inputLabel: string;
  upload: (file: File) => Promise<unknown>;
  /** Called after each run with how many files were attached. */
  onUploaded: (count: number) => void;
  multiple?: boolean;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string | null>(null);

  async function attach() {
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    const result = await uploadBatch(files, upload, (done, total) =>
      setProgress({ done, total }),
    );
    setBusy(false);
    setProgress(undefined);
    if (result.uploaded > 0) onUploaded(result.uploaded);
    setFiles(result.remaining);
    if (result.error)
      setError(
        `${result.error} ${result.remaining.length} file${result.remaining.length === 1 ? "" : "s"} still to upload. Try again.`,
      );
  }

  return (
    <div className="space-y-3">
      {error ? (
        <Alert variant="destructive" aria-live="assertive">
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      ) : null}
      <StagedFilesField
        inputLabel={inputLabel}
        files={files}
        onChange={setFiles}
        disabled={busy}
        multiple={multiple}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={files.length === 0 || busy}
          aria-busy={busy}
          onClick={() => void attach()}
        >
          <Paperclip aria-hidden="true" data-icon="inline-start" />
          {busy ? "Attaching…" : error ? "Retry attach" : "Attach file"}
        </Button>
        {progress ? (
          <p role="status" className="text-muted-foreground text-sm">
            Uploading {Math.min(progress.done + 1, progress.total)} of{" "}
            {progress.total}…
          </p>
        ) : null}
      </div>
    </div>
  );
}
