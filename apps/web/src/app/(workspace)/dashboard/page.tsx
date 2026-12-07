import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  DashboardWorkspace,
  DashboardScreen,
  canEnter,
} from "@/features/dashboards";
import {
  DashboardHeader,
  DashboardIntro,
} from "@/features/dashboards/components/dashboard-intro";
import styles from "@/features/dashboards/components/dashboard-workspace.module.css";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Dashboard" };
export default async function DashboardPage() {
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401) redirect("/login?next=%2Fdashboard");
  if (!data) throw new Error("We could not check your permissions. Try again.");
  return (
    <main className="@container mx-auto w-full max-w-352 min-w-0 px-4 pt-7 pb-11 sm:px-9">
      <div className={styles.workspace}>
        {/* Rendered once on the server and outside the client dashboard, so
            the title and description are the first paint (LCP) and are never
            remounted by access or data changes. The client portals the
            header actions into its slot. */}
        <DashboardHeader intro={<DashboardIntro access={data} />} slot />
        {canEnter(data, "management") || canEnter(data, "employee") ? (
          <Suspense fallback={<p role="status">Checking dashboard access…</p>}>
            <DashboardScreen headerInPage />
          </Suspense>
        ) : (
          <DashboardWorkspace access={data} audience="employee" headerInPage />
        )}
      </div>
    </main>
  );
}
