import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { ReportDraftDetailsScreen } from "@/features/reports";
import { createServerApi } from "@/lib/api/server";

export const metadata: Metadata = { title: "Report details" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A draft report's own page. The API decides whether the caller may read
 * this report: a draft is visible to its author only. */
export default async function ReportDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const api = createServerApi({ cookie: (await cookies()).toString() });
  const { data, response } = await api.GET("/api/v1/auth/me/permissions", {
    cache: "no-store",
  });
  if (response.status === 401)
    redirect(`/login?next=${encodeURIComponent(`/reports/${id}`)}`);
  if (!data) throw new Error("We could not check your permissions. Try again.");

  const canRead = data.grants.some(
    (grant) => grant.permissionKey === "report.read",
  );

  return (
    <main className="w-full min-w-0">
      {canRead ? (
        <ReportDraftDetailsScreen reportId={id} />
      ) : (
        <p role="alert" className="mx-auto max-w-352 px-4 py-8 sm:px-8">
          You do not have access to reports.
        </p>
      )}
    </main>
  );
}
