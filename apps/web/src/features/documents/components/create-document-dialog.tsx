"use client";

import { useId, useState, type FormEvent } from "react";
import { FileText, MessageSquare, Paperclip } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AdministrationDialogContent as DialogContent } from "@/components/ui/administration-dialog-content";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { StagedFilesField } from "@/features/files/components/staged-files-field";
import { uploadBatch } from "@/features/files/lib/upload-batch";

import { uploadDocumentFile } from "../api/documents-gateway";
import type {
  CreateDocument,
  CreateDocumentValues,
} from "../lib/documents-outcome";
import {
  DOCUMENT_TYPE_LABELS,
  type DocumentRecord,
  type DocumentType,
} from "../lib/documents-types";

const NONE = "NONE";

const FORM_ERRORS: Record<string, string> = {
  not_found: "That record no longer exists.",
  permission_denied: "You do not have permission to add a document.",
  unexpected: "We could not create the document. Try again.",
};

interface CreateDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly { id: string; name: string }[];
  onCreate: CreateDocument;
  onCreated: (document: DocumentRecord) => void;
  /** Uploads the file to the created document (defaults to the API). */
  uploadFile?: (documentId: string, file: File) => Promise<unknown>;
}

function empty(): CreateDocumentValues {
  return {
    displayName: "",
    documentType: "OTHER",
    projectId: null,
    description: "",
  };
}

function SectionHeading({
  icon: Icon,
  children,
}: {
  icon: typeof FileText;
  children: string;
}) {
  return (
    <h3 className="mb-1 flex items-center gap-2.5 text-base font-semibold">
      <span className="bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      {children}
    </h3>
  );
}

export function CreateDocumentDialog({
  open,
  onOpenChange,
  projects,
  onCreate,
  onCreated,
  uploadFile = uploadDocumentFile,
}: CreateDocumentDialogProps) {
  const formId = useId();
  const ids = {
    displayName: useId(),
    documentType: useId(),
    project: useId(),
    description: useId(),
  };

  const [values, setValues] = useState<CreateDocumentValues>(empty);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CreateDocumentValues, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The file is uploaded after the document exists. If that fails the
  // document is kept, so a retry uploads without creating it again.
  const [files, setFiles] = useState<File[]>([]);
  const [createdDocument, setCreatedDocument] = useState<DocumentRecord | null>(
    null,
  );
  const [uploaded, setUploaded] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Reset the form whenever the dialog transitions from closed to open,
  // using the "adjust state during render" pattern (not an effect) so the
  // reset is not a cascading post-render setState.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(empty());
      setFieldErrors({});
      setFormError(null);
      setFiles([]);
      setCreatedDocument(null);
      setUploaded(false);
      setUploading(false);
      setUploadError(null);
    }
  }

  function set<K extends keyof CreateDocumentValues>(
    key: K,
    value: CreateDocumentValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function finish(document: DocumentRecord, hasFile: boolean) {
    onCreated(hasFile ? { ...document, fileAvailable: true } : document);
    onOpenChange(false);
  }

  // Closing after the document was created still refreshes the list.
  function handleOpenChange(next: boolean) {
    if (!next && createdDocument) {
      finish(createdDocument, uploaded);
      return;
    }
    onOpenChange(next);
  }

  async function uploadSelected(document: DocumentRecord, queue: File[]) {
    setUploadError(null);
    setUploading(true);
    const result = await uploadBatch(queue, (file) =>
      uploadFile(document.id, file),
    );
    setUploading(false);
    setFiles(result.remaining);
    if (result.remaining.length > 0) {
      setUploadError(
        `Document "${document.displayName}" was created, but its file could not be uploaded${result.error ? `: ${result.error}` : "."} Try again, or close to keep the document without it.`,
      );
      return;
    }
    setUploaded(true);
    finish(document, true);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    // A retry after a failed upload must not create the document again.
    if (createdDocument) {
      await uploadSelected(createdDocument, files);
      setSubmitting(false);
      return;
    }

    const outcome = await onCreate(values);

    switch (outcome.status) {
      case "success":
        setCreatedDocument(outcome.document);
        if (files.length === 0) {
          setSubmitting(false);
          finish(outcome.document, false);
          return;
        }
        await uploadSelected(outcome.document, files);
        setSubmitting(false);
        return;
      case "field_errors":
        setSubmitting(false);
        setFieldErrors(outcome.fieldErrors);
        return;
      case "assignment_invalid":
        setSubmitting(false);
        setFormError(outcome.detail ?? "Check the details and try again.");
        return;
      default:
        setSubmitting(false);
        setFormError(FORM_ERRORS[outcome.status] ?? FORM_ERRORS.unexpected!);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex h-[98vh] max-h-[98vh] w-[96vw] max-w-6xl flex-col gap-0 overflow-hidden p-0 sm:max-w-[94vw] lg:max-w-300 xl:max-w-340">
        <DialogHeader className="border-border from-accent to-card flex-row items-center justify-between gap-4 border-b bg-linear-to-br px-6 py-5 text-left sm:px-10">
          <div className="flex items-center gap-3">
            <span className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
              <FileText aria-hidden="true" className="size-6" />
            </span>
            <div>
              <DialogTitle className="text-xl">New document</DialogTitle>
              <DialogDescription>
                Add the document&apos;s details and, optionally, its file. The
                file is uploaded right after the document is created.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10 sm:py-8">
          <form
            id={formId}
            aria-label="Create document"
            className="space-y-8"
            onSubmit={(event) => void handleSubmit(event)}
          >
            {formError ? (
              <Alert variant="destructive" aria-live="assertive">
                <AlertTitle>{formError}</AlertTitle>
              </Alert>
            ) : null}
            {uploadError ? (
              <Alert variant="destructive" aria-live="assertive">
                <AlertTitle>{uploadError}</AlertTitle>
              </Alert>
            ) : null}

            <fieldset
              disabled={createdDocument !== null || submitting}
              className="m-0 min-w-0 space-y-8 border-0 p-0"
            >
              <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
                <SectionHeading icon={FileText}>
                  Document details
                </SectionHeading>
                <div className="space-y-2">
                  <Label htmlFor={ids.displayName}>Name</Label>
                  <Input
                    id={ids.displayName}
                    required
                    value={values.displayName}
                    aria-invalid={fieldErrors.displayName ? true : undefined}
                    onChange={(event) => set("displayName", event.target.value)}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={ids.documentType}>Type</Label>
                    <Select
                      value={values.documentType}
                      onValueChange={(value) =>
                        set("documentType", value as DocumentType)
                      }
                    >
                      <SelectTrigger id={ids.documentType}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(DOCUMENT_TYPE_LABELS).map(
                          ([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={ids.project}>Document of (optional)</Label>
                    <Select
                      value={values.projectId ?? NONE}
                      onValueChange={(value) =>
                        set("projectId", value === NONE ? null : value)
                      }
                    >
                      <SelectTrigger id={ids.project}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>No linked project</SelectItem>
                        {projects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {project.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </section>

              <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
                <SectionHeading icon={MessageSquare}>
                  Description
                </SectionHeading>
                <div className="space-y-2">
                  <Label htmlFor={ids.description}>
                    Description (optional)
                  </Label>
                  <Textarea
                    id={ids.description}
                    rows={5}
                    value={values.description}
                    onChange={(event) => set("description", event.target.value)}
                  />
                </div>
              </section>
            </fieldset>

            <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
              <SectionHeading icon={Paperclip}>File</SectionHeading>
              <p className="text-muted-foreground text-sm">
                Optional. A document holds one file.
              </p>
              <StagedFilesField
                inputLabel="Choose document file"
                files={files}
                onChange={setFiles}
                disabled={submitting}
                multiple={false}
              />
              {uploading ? (
                <p role="status" className="text-muted-foreground text-sm">
                  Uploading the file…
                </p>
              ) : null}
            </section>
          </form>
        </div>

        <DialogFooter className="border-border bg-card border-t px-6 py-4 sm:px-10">
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={submitting}
          >
            {createdDocument ? "Close" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting
              ? uploading
                ? "Uploading…"
                : "Creating…"
              : createdDocument
                ? "Retry upload"
                : "Create document"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
