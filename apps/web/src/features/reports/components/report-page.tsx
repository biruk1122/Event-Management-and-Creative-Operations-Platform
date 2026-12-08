"use client";

import { useQuery } from "@tanstack/react-query";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import { getReport } from "../api/reports-gateway";
import { reportKeys } from "../api/reports-queries";
import { ReportDraftDetails } from "./report-draft-details";
import { ReportReviewDetails } from "./report-review-details";

/** One report, full-page, at `/reports?report=<id>`: the author's own page
 * (a draft to finish, or a submitted report to follow) or, for anyone else,
 * the reviewer's page. Both share this query, so the report loads once. */
export function ReportPage({
  access,
  reportId,
}: {
  access: CurrentAccess;
  reportId: string;
}) {
  const detail = useQuery({
    queryKey: reportKeys(access).detail(reportId),
    queryFn: ({ signal }) => getReport(reportId, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });

  if (detail.data && detail.data.authorId !== access.userId)
    return <ReportReviewDetails access={access} reportId={reportId} />;
  // Also shows the loading and error states.
  return <ReportDraftDetails access={access} reportId={reportId} />;
}
