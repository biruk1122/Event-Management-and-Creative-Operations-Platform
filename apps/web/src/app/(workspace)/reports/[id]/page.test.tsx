import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/server", () => ({ createServerApi: () => api }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "session=test" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`Redirect:${url}`);
  },
  notFound: () => {
    throw new Error("NotFound");
  },
}));
vi.mock("@/features/reports", () => ({
  ReportDraftDetailsScreen: ({ reportId }: { reportId: string }) => (
    <p role="status">Draft {reportId}</p>
  ),
}));

import ReportDetailsPage from "./page";

const ID = "0b8c7a52-3f1e-4a9b-9c2d-6e5f4a3b2c1d";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const grants = (...keys: string[]) => ({
  response: { status: 200 },
  data: {
    grants: keys.map((permissionKey) => ({ permissionKey, scope: "SELF" })),
  },
});

describe("report details server route", () => {
  beforeEach(() => {
    api.GET.mockReset();
  });

  it("sends expired sessions to login and back to this report", async () => {
    api.GET.mockResolvedValue({ response: { status: 401 } });
    await expect(ReportDetailsPage(params(ID))).rejects.toThrow(
      `Redirect:/login?next=${encodeURIComponent(`/reports/${ID}`)}`,
    );
  });

  it("treats a malformed id as not found without calling the API", async () => {
    await expect(ReportDetailsPage(params("not-a-uuid"))).rejects.toThrow(
      "NotFound",
    );
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("fails closed when permissions cannot be checked", async () => {
    api.GET.mockResolvedValue({ response: { status: 500 } });
    await expect(ReportDetailsPage(params(ID))).rejects.toThrow(
      "We could not check your permissions",
    );
  });

  it("refuses callers without report.read", async () => {
    api.GET.mockResolvedValue(grants("task.read"));
    render(await ReportDetailsPage(params(ID)));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You do not have access to reports.",
    );
  });

  it("renders the draft details for report readers", async () => {
    api.GET.mockResolvedValue(grants("report.read"));
    render(await ReportDetailsPage(params(ID)));
    expect(screen.getByRole("status")).toHaveTextContent(`Draft ${ID}`);
  });
});
