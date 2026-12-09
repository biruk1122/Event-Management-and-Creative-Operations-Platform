import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AnalyticsPage, analyticsAbilities } from "@/features/analytics";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Management analytics" };

export default async function AnalyticsRoute() {
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401) redirect("/login?next=%2Fanalytics");
  if (!data) throw new Error("We could not check your permissions. Try again.");
  const abilities = analyticsAbilities(data);
  const holds = (key: string) =>
    data.grants.some((grant) => grant.permissionKey === key);
  return (
    <main className="@container w-full min-w-0">
      {abilities.overview ? (
        <Suspense
          fallback={
            <p role="status" className="mx-auto max-w-352 px-4 py-8 sm:px-8">
              Loading analytics…
            </p>
          }
        >
          <AnalyticsPage
            abilities={abilities}
            userId={data.userId}
            department={data.department ?? null}
            canReadDepartments={holds("department.read")}
            canReadPeople={holds("user.read")}
          />
        </Suspense>
      ) : (
        <section className="mx-auto max-w-352 px-4 py-8 sm:px-8">
          <h1 className="text-2xl font-semibold tracking-tight">
            Analytics access required
          </h1>
          <p role="alert" className="text-muted-foreground mt-2 text-sm">
            You do not have access to analytics. Ask an administrator if you
            need it.
          </p>
        </section>
      )}
    </main>
  );
}
