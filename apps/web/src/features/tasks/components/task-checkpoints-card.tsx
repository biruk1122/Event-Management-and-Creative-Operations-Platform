"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";

import { personName, type TaskChecklistItem } from "../lib/tasks-types";

import type { ChecklistActions } from "./checklist-section";
import styles from "./task-details.module.css";

/**
 * The task details page's "Checkpoints" card (approved design). Same rules as
 * the shared checklist used by the embedded task views: only people allowed
 * to update progress may tick items, only an item's own author (or an
 * organization-scoped actor for unattributed items) may move or remove it,
 * and only editors may add new ones. The server enforces all of it again.
 */
export function TaskCheckpointsCard({
  items,
  actions,
  busy,
  fromSubtasks,
}: {
  items: readonly TaskChecklistItem[];
  actions: ChecklistActions;
  busy: boolean;
  /** Progress comes from subtasks instead of these checkpoints. */
  fromSubtasks: boolean;
}) {
  const [draft, setDraft] = useState("");
  const done = items.filter((item) => item.completed).length;
  const percent =
    items.length === 0 ? 0 : Math.round((done / items.length) * 100);

  function isOwner(item: TaskChecklistItem): boolean {
    if (item.createdBy) return item.createdBy.id === actions.currentUserId;
    return actions.canManageUnattributedItems;
  }

  function move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= items.length) return;
    const orderedItemIds = items.map((item) => item.id);
    const [moved] = orderedItemIds.splice(index, 1);
    orderedItemIds.splice(target, 0, moved!);
    void actions.reorderItems(orderedItemIds);
  }

  async function add() {
    const text = draft.trim();
    if (!text) return;
    await actions.addItem(text);
    setDraft("");
  }

  return (
    <section aria-labelledby="checkpoints-heading" className={styles.card}>
      <div className={styles.cardHead} data-align="end">
        <div>
          <h2 id="checkpoints-heading" className={styles.cardTitle}>
            Checkpoints
          </h2>
          <p className={styles.cardSub}>
            {fromSubtasks
              ? "This task has subtasks, so its progress is the average of theirs. Checkpoints here are still tracked."
              : "Complete them in order. Progress updates as you tick them off."}
          </p>
        </div>
        <span className={styles.pct}>{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Checkpoint progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className={styles.bar}
      >
        <div className={styles.barFill} style={{ width: `${percent}%` }} />
      </div>

      {items.length === 0 ? (
        <p className={styles.muted}>No checkpoints yet.</p>
      ) : (
        <ul aria-label="Checklist" className={styles.checkList}>
          {items.map((item, index) => {
            const owner = isOwner(item);
            return (
              <li
                key={item.id}
                className={styles.checkRow}
                data-done={item.completed ? "" : undefined}
              >
                <div className={styles.checkMain}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={item.completed}
                    aria-label={`Mark "${item.description}" ${
                      item.completed ? "incomplete" : "complete"
                    }`}
                    className={styles.checkBox}
                    disabled={!actions.canToggleItems || busy}
                    onClick={() =>
                      void actions.toggleItem(item.id, !item.completed)
                    }
                  >
                    {item.completed ? (
                      <Check
                        aria-hidden="true"
                        className="size-3.5"
                        strokeWidth={3}
                      />
                    ) : null}
                  </button>
                  <span className={styles.checkText}>
                    <span className={styles.checkNum} aria-hidden="true">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className={styles.checkLabel}>
                      {item.description}
                    </span>
                  </span>
                  {actions.canEditItems && owner ? (
                    <span className={styles.rowActions}>
                      <button
                        type="button"
                        className={styles.rowIcon}
                        aria-label={`Move "${item.description}" up`}
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ChevronUp aria-hidden="true" className="size-4" />
                      </button>
                      <button
                        type="button"
                        className={styles.rowIcon}
                        aria-label={`Move "${item.description}" down`}
                        disabled={busy || index === items.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ChevronDown aria-hidden="true" className="size-4" />
                      </button>
                      <button
                        type="button"
                        className={styles.rowIcon}
                        aria-label={`Remove "${item.description}"`}
                        disabled={busy}
                        onClick={() => void actions.removeItem(item.id)}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </button>
                    </span>
                  ) : null}
                </div>
                {item.completed && item.completedBy ? (
                  <p className={styles.checkMeta}>
                    Completed by {personName(item.completedBy)}
                  </p>
                ) : null}
                {actions.canEditItems && !owner && item.createdBy ? (
                  <p
                    className={styles.checkMeta}
                    title={`Only ${personName(item.createdBy)} can edit, move, or remove this checkpoint.`}
                  >
                    Added by {personName(item.createdBy)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {actions.canEditItems ? (
        <form
          className={styles.addForm}
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            className={styles.input}
            value={draft}
            placeholder="Add a checkpoint…"
            aria-label="New checkpoint description"
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className={styles.primaryButton}
            aria-label="Add checkpoint"
            disabled={busy || !draft.trim()}
          >
            <Plus aria-hidden="true" className="size-4" strokeWidth={2.4} />
            Add
          </button>
        </form>
      ) : null}
    </section>
  );
}
