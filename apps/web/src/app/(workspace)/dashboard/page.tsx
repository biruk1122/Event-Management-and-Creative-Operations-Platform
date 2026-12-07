import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import {
  DashboardWorkspace,
  DashboardScreen,
  canEnter,
} from "@/features/dashboards";
import { DashboardIntro } from "@/features/dashboards/components/dashboard-intro";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Dashboard" };
export default async function DashboardPage() {
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401) redirect("/login?next=%2Fdashboard");
  if (!data) throw new Error("We could not check your permissions. Try again.");
  // Server-rendered so the title and description are the first paint (LCP),
  // not behind the client-side access and data fetch.
  const intro = <DashboardIntro access={data} />;
  return (
    <main className="@container mx-auto w-full max-w-352 min-w-0 px-4 pt-7 pb-11 sm:px-9">
      {canEnter(data, "management") || canEnter(data, "employee") ? (
        <Suspense
          fallback={
            <DashboardWorkspace
              access={null}
              audience="employee"
              accessStatus="checking"
              intro={intro}
            />
          }
        >
          <DashboardScreen intro={intro} />
        </Suspense>
      ) : (
        <DashboardWorkspace access={data} audience="employee" intro={intro} />
      )}
    </main>
  );
}
