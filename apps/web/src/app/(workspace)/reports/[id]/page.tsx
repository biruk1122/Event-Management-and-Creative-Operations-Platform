import { notFound, redirect } from "next/navigation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A report opens on the Reports page (`/reports?report=<id>`); keep this
 * address working for links that already point here. */
export default async function ReportDetailsRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<never> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  redirect(`/reports?report=${encodeURIComponent(id)}`);
}
