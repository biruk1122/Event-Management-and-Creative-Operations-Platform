"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WorkDialogContent as DialogContent } from "@/components/ui/work-dialog-content";

import {
  TASK_STATUS_LABELS,
  type Task,
  type TaskStatus,
} from "../lib/tasks-types";

/**
 * "Update status" from the task list: offers only the moves the server's
 * lifecycle allows from the task's current status, for someone allowed to
 * move it. Submitting for review and review decisions stay on the task page,
 * where the completion note and feedback are collected.
 */
export function TaskStatusDialog({
  task,
  moves,
  onClose,
  onMove,
}: {
  task: Task | null;
  moves: readonly TaskStatus[];
  onClose: () => void;
  onMove: (task: Task, status: TaskStatus) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState<TaskStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function move(status: TaskStatus) {
    if (!task) return;
    setBusy(status);
    setError(null);
    try {
      await onMove(task, status);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The status was not changed. Try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open={task !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null);
          onClose();
        }
      }}
    >
      {task ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Update status</DialogTitle>
            <DialogDescription>
              {task.identifier} · {task.title} is{" "}
              <strong>{TASK_STATUS_LABELS[task.status]}</strong>.
            </DialogDescription>
          </DialogHeader>
          {moves.length > 0 ? (
            <ul aria-label="Move to" className="grid gap-2">
              {moves.map((status) => (
                <li key={status}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full justify-start"
                    disabled={busy !== null}
                    onClick={() => void move(status)}
                  >
                    {busy === status
                      ? "Saving…"
                      : `Move to ${TASK_STATUS_LABELS[status]}`}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              There is no status change you can make from here.
            </p>
          )}
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
          <DialogFooter className="sm:justify-between">
            <Link
              href={`/tasks/${task.id}` as Route}
              className="self-center text-sm underline underline-offset-4"
            >
              Submit or review on the task page
            </Link>
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
