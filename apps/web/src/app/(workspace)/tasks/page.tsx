import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { TasksPage } from "@/features/tasks";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Tasks" };

export default async function TasksRoute() {
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401) redirect("/login?next=%2Ftasks");
  if (!data) throw new Error("We could not check your permissions. Try again.");
  const allowed = data.grants.some(
    (grant) => grant.permissionKey === "task.read",
  );

  return (
    <main className="@container w-full min-w-0">
      {allowed ? (
        <Suspense
          fallback={
            <p role="status" className="mx-auto max-w-352 px-4 py-8 sm:px-8">
              Loading tasks…
            </p>
          }
        >
          <TasksPage />
        </Suspense>
      ) : (
        <section className="mx-auto max-w-352 px-4 py-8 sm:px-8">
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p role="alert" className="text-muted-foreground mt-2 text-sm">
            You do not have access to tasks.
          </p>
        </section>
      )}
    </main>
  );
}
