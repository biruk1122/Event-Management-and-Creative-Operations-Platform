import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { ReportsScreen } from "@/features/reports";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { report } = await searchParams;
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401)
    redirect(
      `/login?next=${encodeURIComponent(
        typeof report === "string"
          ? `/reports?report=${encodeURIComponent(report)}`
          : "/reports",
      )}`,
    );
  if (!data) throw new Error("We could not check your permissions. Try again.");

  const canRead = data.grants.some(
    (grant) => grant.permissionKey === "report.read",
  );

  // The Reports page: summary, charts and every accessible report, one page.
  // `?report=<id>` opens that report full-page in place of the dashboard.
  return (
    <main className="@container w-full min-w-0">
      {canRead ? (
        <ReportsScreen />
      ) : (
        <p role="alert" className="mx-auto max-w-352 px-4 py-8 sm:px-8">
          You do not have access to reports.
        </p>
      )}
    </main>
  );
}
