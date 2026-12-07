"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { FileText, Mail, MessageSquare, Paperclip, Users } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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

import { getReferencePreview, uploadLetterFile } from "../api/letters-gateway";
import type { CreateLetter, CreateLetterValues } from "../lib/letters-outcome";
import {
  LETTER_CATEGORY_LABELS,
  LETTER_DIRECTIONS,
  LETTER_DIRECTION_LABELS,
  type Letter,
  type LetterCategory,
  type LetterDirection,
} from "../lib/letters-types";

const NONE = "NONE";

const FORM_ERRORS: Record<string, string> = {
  not_found: "That record no longer exists.",
  permission_denied: "You do not have permission to register a letter.",
  unexpected: "We could not register the letter. Try again.",
};

interface CreateLetterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly { id: string; name: string }[];
  defaultDirection: LetterDirection;
  onCreate: CreateLetter;
  onCreated: (letter: Letter) => void;
  /** Uploads one attachment to the created letter (defaults to the API). */
  uploadFile?: (letterId: string, file: File) => Promise<unknown>;
}

function empty(direction: LetterDirection): CreateLetterValues {
  return {
    direction,
    category: "OTHER",
    date: new Date().toISOString().slice(0, 10),
    projectId: null,
    subject: "",
    fromParty: "",
    toParty: "",
    senderReferenceNumber: "",
    shortDescription: "",
    remark: "",
  };
}

function SectionHeading({
  icon: Icon,
  children,
}: {
  icon: typeof Mail;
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

export function CreateLetterDialog({
  open,
  onOpenChange,
  projects,
  defaultDirection,
  onCreate,
  onCreated,
  uploadFile = uploadLetterFile,
}: CreateLetterDialogProps) {
  const formId = useId();
  const ids = {
    direction: useId(),
    category: useId(),
    date: useId(),
    project: useId(),
    subject: useId(),
    party: useId(),
    senderReferenceNumber: useId(),
    shortDescription: useId(),
    remark: useId(),
  };

  const [values, setValues] = useState<CreateLetterValues>(() =>
    empty(defaultDirection),
  );
  const [preview, setPreview] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CreateLetterValues, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Attachments are uploaded after the letter exists. If an upload fails the
  // letter is kept, so a retry uploads the rest without registering it again.
  const [files, setFiles] = useState<File[]>([]);
  const [createdLetter, setCreatedLetter] = useState<Letter | null>(null);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [uploadProgress, setUploadProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Reset the form whenever the dialog transitions from closed to open,
  // using the "adjust state during render" pattern (not an effect) so the
  // reset is not a cascading post-render setState.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(empty(defaultDirection));
      setFieldErrors({});
      setFormError(null);
      setFiles([]);
      setCreatedLetter(null);
      setUploadedCount(0);
      setUploadProgress(null);
      setUploadError(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getReferencePreview(values.category).then((reference) => {
      if (!cancelled) setPreview(reference);
    });
    return () => {
      cancelled = true;
    };
  }, [open, values.category]);

  function set<K extends keyof CreateLetterValues>(
    key: K,
    value: CreateLetterValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function finish(letter: Letter, attached: number) {
    onCreated({
      ...letter,
      attachmentCount: letter.attachmentCount + attached,
    });
    onOpenChange(false);
  }

  // Closing after the letter was registered still refreshes the list, so the
  // new letter (and any files already attached) shows up.
  function handleOpenChange(next: boolean) {
    if (!next && createdLetter) {
      finish(createdLetter, uploadedCount);
      return;
    }
    onOpenChange(next);
  }

  async function uploadRemaining(letter: Letter, queue: readonly File[]) {
    setUploadError(null);
    const result = await uploadBatch(
      queue,
      (file) => uploadFile(letter.id, file),
      (done, total) => setUploadProgress({ done, total }),
    );
    setUploadProgress(null);
    const attached = uploadedCount + result.uploaded;
    setUploadedCount(attached);
    setFiles(result.remaining);
    if (result.remaining.length > 0) {
      const count = result.remaining.length;
      setUploadError(
        `Letter ${letter.referenceNumber} was registered, but ${count} file${count === 1 ? "" : "s"} could not be uploaded${result.error ? `: ${result.error}` : "."} Try again, or close to keep the letter without ${count === 1 ? "it" : "them"}.`,
      );
      return;
    }
    finish(letter, attached);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    // A retry after a failed upload must not register the letter a second time.
    if (createdLetter) {
      await uploadRemaining(createdLetter, files);
      setSubmitting(false);
      return;
    }

    const outcome = await onCreate(values);

    switch (outcome.status) {
      case "success":
        setCreatedLetter(outcome.letter);
        if (files.length === 0) {
          setSubmitting(false);
          finish(outcome.letter, 0);
          return;
        }
        await uploadRemaining(outcome.letter, files);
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
              <Mail aria-hidden="true" className="size-6" />
            </span>
            <div>
              <DialogTitle className="text-xl">New letter</DialogTitle>
              <DialogDescription>
                Record the letter&apos;s details. The reference number is
                assigned automatically when you save.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-10 sm:py-8">
          <form
            id={formId}
            aria-label="Register letter"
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
              disabled={createdLetter !== null || submitting}
              className="m-0 min-w-0 space-y-8 border-0 p-0"
            >
              <div className="border-border bg-muted/30 flex items-center justify-between gap-3 rounded-2xl border p-5 sm:p-6">
                <span className="text-sm font-medium">Reference number</span>
                <Badge variant="outline" title="Assigned on save">
                  {preview || "…"} (preview)
                </Badge>
              </div>

              <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
                <SectionHeading icon={FileText}>Letter details</SectionHeading>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="space-y-2">
                    <Label htmlFor={ids.direction}>Direction</Label>
                    <Select
                      value={values.direction}
                      onValueChange={(value) =>
                        set("direction", value as LetterDirection)
                      }
                    >
                      <SelectTrigger id={ids.direction}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LETTER_DIRECTIONS.map((value) => (
                          <SelectItem key={value} value={value}>
                            {LETTER_DIRECTION_LABELS[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={ids.category}>Category</Label>
                    <Select
                      value={values.category}
                      onValueChange={(value) =>
                        set("category", value as LetterCategory)
                      }
                    >
                      <SelectTrigger id={ids.category}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(LETTER_CATEGORY_LABELS).map(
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
                    <Label htmlFor={ids.date}>Date</Label>
                    <Input
                      id={ids.date}
                      type="date"
                      required
                      value={values.date}
                      onChange={(event) => set("date", event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={ids.project}>Project (optional)</Label>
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
                        <SelectItem value={NONE}>No project</SelectItem>
                        {projects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {project.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor={ids.subject}>Subject</Label>
                  <Input
                    id={ids.subject}
                    required
                    value={values.subject}
                    aria-invalid={fieldErrors.subject ? true : undefined}
                    onChange={(event) => set("subject", event.target.value)}
                  />
                </div>
              </section>

              <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
                <SectionHeading icon={Users}>Parties</SectionHeading>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={ids.party}>
                      {values.direction === "INCOMING" ? "From" : "To"}
                    </Label>
                    <Input
                      id={ids.party}
                      required
                      value={
                        values.direction === "INCOMING"
                          ? values.fromParty
                          : values.toParty
                      }
                      onChange={(event) =>
                        set(
                          values.direction === "INCOMING"
                            ? "fromParty"
                            : "toParty",
                          event.target.value,
                        )
                      }
                    />
                  </div>
                  {values.direction === "INCOMING" ? (
                    <div className="space-y-2">
                      <Label htmlFor={ids.senderReferenceNumber}>
                        Sender&apos;s reference no. (optional)
                      </Label>
                      <Input
                        id={ids.senderReferenceNumber}
                        value={values.senderReferenceNumber}
                        onChange={(event) =>
                          set("senderReferenceNumber", event.target.value)
                        }
                      />
                    </div>
                  ) : null}
                </div>
              </section>

              <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
                <SectionHeading icon={MessageSquare}>Notes</SectionHeading>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={ids.shortDescription}>
                      Short description (optional)
                    </Label>
                    <Textarea
                      id={ids.shortDescription}
                      rows={4}
                      value={values.shortDescription}
                      onChange={(event) =>
                        set("shortDescription", event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={ids.remark}>Remark (optional)</Label>
                    <Textarea
                      id={ids.remark}
                      rows={4}
                      value={values.remark}
                      onChange={(event) => set("remark", event.target.value)}
                    />
                  </div>
                </div>
              </section>
            </fieldset>

            <section className="border-border bg-muted/30 space-y-4 rounded-2xl border p-5 sm:p-6">
              <SectionHeading icon={Paperclip}>Attachments</SectionHeading>
              <p className="text-muted-foreground text-sm">
                Optional. Files are uploaded right after the letter is
                registered, and each one also appears in Documents.
              </p>
              <StagedFilesField
                inputLabel="Choose letter attachments"
                files={files}
                onChange={setFiles}
                disabled={submitting}
              />
              {uploadProgress ? (
                <p role="status" className="text-muted-foreground text-sm">
                  Uploading{" "}
                  {Math.min(uploadProgress.done + 1, uploadProgress.total)} of{" "}
                  {uploadProgress.total}…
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
            {createdLetter ? "Close" : "Cancel"}
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={submitting}
            aria-busy={submitting}
          >
            {submitting
              ? uploadProgress
                ? "Uploading…"
                : "Registering…"
              : createdLetter
                ? "Retry upload"
                : "Register letter"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
