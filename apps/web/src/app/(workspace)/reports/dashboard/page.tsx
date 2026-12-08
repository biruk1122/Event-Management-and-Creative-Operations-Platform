import { redirect } from "next/navigation";

/** The Reports dashboard is the Reports page; keep old links working. */
export default function ReportsDashboardRedirect(): never {
  redirect("/reports");
}
