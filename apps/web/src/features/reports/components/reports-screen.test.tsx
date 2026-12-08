import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";
import { accessKey } from "@/features/auth/api/access-queries";

import { ReportsScreen } from "./reports-screen";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/browser", () => ({
  browserApi: { GET: get, POST: vi.fn(), PATCH: vi.fn() },
}));

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// The full-page views have their own tests; here only the choice matters.
vi.mock("./report-draft-details", () => ({
  ReportDraftDetails: ({ reportId }: { reportId: string }) => (
    <p>Author view {reportId}</p>
  ),
}));
vi.mock("./report-review-details", () => ({
  ReportReviewDetails: ({ reportId }: { reportId: string }) => (
    <p>Review view {reportId}</p>
  ),
}));

const reader: CurrentAccess = {
  userId: "author-1",
  grants: [{ permissionKey: "report.read", scope: "SELF" }],
} as CurrentAccess;
let current: CurrentAccess | null;

beforeEach(() => {
  nav.search = "";
  current = reader;
  get.mockReset();
  get.mockImplementation(async (path: string) => {
    if (path === "/api/v1/auth/me/permissions")
      return { data: current, response: { status: current ? 200 : 401 } };
    if (path === "/api/v1/reports")
      return {
        data: { items: [], page: 1, pageSize: 10, total: 0 },
        response: { status: 200 },
      };
    if (path === "/api/v1/reports/summary") {
      const zero = { current: 0, previous: 0 };
      return {
        data: {
          from: "2024-02-04",
          to: "2024-03-04",
          previousFrom: "2024-01-05",
          previousTo: "2024-02-03",
          unit: "WEEK",
          buckets: [],
          submitted: zero,
          onTimeRate: { current: null, previous: null },
          avgReviewHours: { current: null, previous: null },
          awaitingReview: zero,
          byType: [],
          byDepartment: [],
          pipeline: { draft: 0, awaitingReview: 0, approved: 0, returned: 0 },
          avgApprovalHours: null,
          departments: [],
          asOf: "2024-03-04T10:00:00.000Z",
        },
        response: { status: 200 },
      };
    }
    if (path === "/api/v1/reports/{id}" && reportAuthor)
      return {
        data: { id: "report-9", authorId: reportAuthor },
        response: { status: 200 },
      };
    return { data: undefined, response: { status: 404 } };
  });
});
let reportAuthor = "author-1";

function setup(embedded = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ReportsScreen embedded={embedded} />
    </QueryClientProvider>,
  );
  return client;
}

describe("ReportsScreen access boundary", () => {
  it("lists reports only after a report read grant is confirmed", async () => {
    setup();
    expect(await screen.findByText("0 reports")).toBeVisible();
    expect(get).toHaveBeenCalledWith("/api/v1/reports", expect.anything());
  });

  it("never requests reports for a caller without report.read", async () => {
    current = { userId: "author-1", grants: [] } as unknown as CurrentAccess;
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "do not have access",
    );
    expect(get).not.toHaveBeenCalledWith("/api/v1/reports", expect.anything());
  });

  it("drops report cache and content on session expiry", async () => {
    const client = setup();
    expect(await screen.findByText("0 reports")).toBeVisible();
    current = null;
    await client.invalidateQueries({ queryKey: accessKey });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "session expired",
    );
    await waitFor(() =>
      expect(
        client.getQueryCache().findAll({ queryKey: ["reports"] }),
      ).toHaveLength(0),
    );
  });
});

describe("ReportsScreen ?report=<id>", () => {
  it("opens the author's own report full-page instead of the list", async () => {
    nav.search = "report=report-9";
    reportAuthor = "author-1";
    setup();
    expect(await screen.findByText("Author view report-9")).toBeVisible();
    expect(screen.queryByText("0 reports")).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith("/api/v1/reports", expect.anything());
  });

  it("opens someone else's report on the review view", async () => {
    nav.search = "report=report-9";
    reportAuthor = "someone-else";
    setup();
    expect(await screen.findByText("Review view report-9")).toBeVisible();
  });

  it("keeps the list inside an embedded workspace tab", async () => {
    nav.search = "report=report-9";
    // Not found, so the tab's inline panel stays out of the way.
    reportAuthor = "";
    setup(true);
    expect(await screen.findByText("0 reports")).toBeVisible();
    expect(screen.queryByText(/view report-9/)).not.toBeInTheDocument();
  });
});
