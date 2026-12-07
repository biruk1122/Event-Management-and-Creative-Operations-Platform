"use client";

import { useState } from "react";
import { X } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { AttachmentDropzone } from "@/components/ui/attachment-dropzone";
import { Button } from "@/components/ui/button";

import {
  ACCEPTED_FILE_TYPES,
  fileSelectionError,
  formatFileSize,
} from "../lib/file-types";

const FILE_HINT = "PDF, images, text, CSV, or Office documents up to 100 MB.";

/**
 * Picks files and keeps them staged (validated, listed, removable) until the
 * caller uploads them. Used where files are chosen before a record exists.
 */
export function StagedFilesField({
  inputLabel,
  files,
  onChange,
  disabled = false,
  multiple = true,
}: {
  inputLabel: string;
  files: readonly File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  multiple?: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);

  function pick(picked: File[]) {
    const accepted: File[] = [];
    let firstProblem: string | null = null;
    for (const file of picked) {
      const error = fileSelectionError(file);
      if (error) firstProblem ??= `${file.name}: ${error}`;
      else accepted.push(file);
    }
    setProblem(firstProblem);
    if (accepted.length === 0) return;
    if (!multiple) {
      onChange([accepted[0]!]);
      return;
    }
    const next = [...files];
    for (const file of accepted) {
      const duplicate = next.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.lastModified === file.lastModified,
      );
      if (!duplicate) next.push(file);
    }
    onChange(next);
  }

  return (
    <div className="space-y-3">
      {problem ? (
        <Alert variant="destructive">
          <AlertTitle>{problem}</AlertTitle>
        </Alert>
      ) : null}
      <AttachmentDropzone
        inputLabel={inputLabel}
        disabled={disabled}
        accept={ACCEPTED_FILE_TYPES.join(",")}
        multiple={multiple}
        hint={FILE_HINT}
        onFiles={pick}
      />
      {files.length > 0 ? (
        <ul aria-label="Selected files" className="space-y-1.5">
          {files.map((file) => (
            <li
              key={`${file.name}-${file.size}-${file.lastModified}`}
              className="border-border flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {file.name}{" "}
                <span className="text-muted-foreground">
                  ({formatFileSize(file.size)})
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                aria-label={`Remove ${file.name}`}
                onClick={() => onChange(files.filter((f) => f !== file))}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
