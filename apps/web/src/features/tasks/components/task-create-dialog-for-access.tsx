"use client";

import type { CurrentAccess } from "@/features/auth/api/access-queries";
import { listCampaigns } from "@/features/campaigns/api/campaigns-gateway";
import { listEvents } from "@/features/events/api/events-gateway";

import * as gateway from "../api/tasks-gateway";
import type { AssignableDepartment } from "../api/tasks-gateway";
import { useTaskMutations } from "../api/tasks-queries";
import { canCreateTasksForAnyDepartment } from "../lib/task-access";
import { taskDraftStorageKey } from "../lib/task-create-draft";
import type { Task } from "../lib/tasks-types";

import { CreateTaskDialog } from "./create-task-dialog";

/**
 * The "Create task" dialog wired to the caller's access: organization-scoped
 * creators pick any person, a Department Manager is locked to their own
 * department, and only Super Admin chooses who the task reports to. Shared by
 * the Tasks page and the embedded task lists so both create tasks the same way.
 */
export function CreateTaskDialogForAccess({
  access,
  open,
  onOpenChange,
  departments,
  onCreated,
}: {
  access: CurrentAccess;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  departments: readonly AssignableDepartment[];
  onCreated: (task: Task) => void;
}) {
  const mutations = useTaskMutations(access);
  const anyDepartment = canCreateTasksForAnyDepartment(access);
  return (
    <CreateTaskDialog
      open={open}
      onOpenChange={onOpenChange}
      departments={departments}
      departmentLocked={!anyDepartment}
      draftKey={taskDraftStorageKey(access.userId)}
      loadEligibleAssignees={(departmentId, signal) =>
        gateway.listEligibleAssignees(departmentId, signal)
      }
      {...(anyDepartment && gateway.listAssignablePeople
        ? {
            loadAssignablePeople: (signal?: AbortSignal) =>
              gateway.listAssignablePeople(signal),
          }
        : {})}
      loadRelatedEvents={(signal) =>
        listEvents({ pageSize: 100 }, signal)
          .then((page) =>
            page.items.map((event) => ({ id: event.id, name: event.name })),
          )
          .catch(() => [])
      }
      loadRelatedCampaigns={(signal) =>
        listCampaigns({ pageSize: 100 }, signal)
          .then((page) =>
            page.items.map((campaign) => ({
              id: campaign.id,
              name: campaign.name,
            })),
          )
          .catch(() => [])
      }
      {...(access.role === "SUPER_ADMIN"
        ? {
            loadEligibleRecipients: (
              departmentId: string,
              signal?: AbortSignal,
            ) => gateway.listEligibleRecipients(departmentId, signal),
          }
        : {})}
      onCreate={(values) => mutations.create.mutateAsync(values)}
      onUploadAttachment={(taskId, file) =>
        mutations.upload.mutateAsync({ id: taskId, file })
      }
      onCreated={onCreated}
    />
  );
}
