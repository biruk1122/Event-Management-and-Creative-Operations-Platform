import { describe, expect, it } from "vitest";

import {
  canReviewReport,
  eligibleReportRecipients,
  resolveReportRecipient,
  type ReportRecipientContext,
} from "../src/reports/reports-recipient.domain.js";

const context = (
  overrides: Partial<ReportRecipientContext>,
): ReportRecipientContext => ({
  authorRole: "DEPARTMENT_MEMBER",
  departmentManagerId: "dm-1",
  overseeingManagerId: null,
  activeAdminIds: ["admin-1", "admin-2"],
  activeSuperAdminIds: ["sa-1"],
  ...overrides,
});

describe("eligibleReportRecipients", () => {
  it("offers a member their department manager and every active Admin", () => {
    expect(eligibleReportRecipients(context({}))).toEqual([
      "dm-1",
      "admin-1",
      "admin-2",
    ]);
  });

  it("offers a member every Admin when the department has no manager", () => {
    expect(
      eligibleReportRecipients(context({ departmentManagerId: null })),
    ).toEqual(["admin-1", "admin-2"]);
  });

  it("offers a manager every active Admin, whatever department the Admin belongs to", () => {
    expect(
      eligibleReportRecipients(context({ authorRole: "DEPARTMENT_MANAGER" })),
    ).toEqual(["admin-1", "admin-2"]);
  });

  it("keeps the overseeing manager (EVE-229) as an extra choice for a manager", () => {
    expect(
      eligibleReportRecipients(
        context({
          authorRole: "DEPARTMENT_MANAGER",
          overseeingManagerId: "marketing-manager",
        }),
      ),
    ).toEqual(["marketing-manager", "admin-1", "admin-2"]);
  });

  it("does not offer a member the overseeing manager", () => {
    expect(
      eligibleReportRecipients(
        context({ overseeingManagerId: "marketing-manager" }),
      ),
    ).not.toContain("marketing-manager");
  });

  it("offers an Admin only the active Super Admins, never another Admin", () => {
    expect(eligibleReportRecipients(context({ authorRole: "ADMIN" }))).toEqual([
      "sa-1",
    ]);
  });
});

describe("resolveReportRecipient", () => {
  it("never selects a recipient for a member, even when only a manager is eligible", () => {
    expect(resolveReportRecipient(context({ activeAdminIds: [] }))).toEqual({
      ok: false,
      reason: "selection_required",
    });
  });

  it("never selects an Admin for a manager, even when only one Admin exists", () => {
    expect(
      resolveReportRecipient(
        context({
          authorRole: "DEPARTMENT_MANAGER",
          activeAdminIds: ["admin-1"],
        }),
      ),
    ).toEqual({ ok: false, reason: "selection_required" });
  });

  it("accepts a member's explicit choice of their own manager or any active Admin", () => {
    expect(resolveReportRecipient(context({}), "dm-1")).toEqual({
      ok: true,
      reportToId: "dm-1",
    });
    expect(resolveReportRecipient(context({}), "admin-2")).toEqual({
      ok: true,
      reportToId: "admin-2",
    });
  });

  it("accepts a manager's explicit choice of any active Admin and of the overseeing manager", () => {
    const manager = context({
      authorRole: "DEPARTMENT_MANAGER",
      overseeingManagerId: "marketing-manager",
    });
    expect(resolveReportRecipient(manager, "admin-2")).toEqual({
      ok: true,
      reportToId: "admin-2",
    });
    expect(resolveReportRecipient(manager, "marketing-manager")).toEqual({
      ok: true,
      reportToId: "marketing-manager",
    });
  });

  it("refuses to guess when nobody is eligible", () => {
    expect(
      resolveReportRecipient(
        context({
          authorRole: "DEPARTMENT_MANAGER",
          activeAdminIds: [],
          overseeingManagerId: null,
        }),
      ),
    ).toEqual({ ok: false, reason: "not_designated" });
    expect(
      resolveReportRecipient(
        context({ departmentManagerId: null, activeAdminIds: [] }),
      ),
    ).toEqual({ ok: false, reason: "not_designated" });
  });

  it("refuses a recipient who is not eligible for the author", () => {
    // Another department's manager, a deactivated Admin, a Super Admin.
    for (const target of ["other-dept-manager", "inactive-admin", "sa-1"]) {
      expect(resolveReportRecipient(context({}), target)).toEqual({
        ok: false,
        reason: "ineligible",
      });
    }
    expect(
      resolveReportRecipient(
        context({ authorRole: "DEPARTMENT_MANAGER" }),
        "dm-1",
      ),
    ).toEqual({ ok: false, reason: "ineligible" });
    // An Admin cannot send to another Admin.
    expect(
      resolveReportRecipient(context({ authorRole: "ADMIN" }), "admin-2"),
    ).toEqual({ ok: false, reason: "ineligible" });
  });

  it("sends an Admin's report to the only Super Admin", () => {
    expect(resolveReportRecipient(context({ authorRole: "ADMIN" }))).toEqual({
      ok: true,
      reportToId: "sa-1",
    });
  });

  it("requires an explicit choice when several Super Admins exist", () => {
    const several = context({
      authorRole: "ADMIN",
      activeSuperAdminIds: ["sa-1", "sa-2"],
    });
    expect(resolveReportRecipient(several)).toEqual({
      ok: false,
      reason: "selection_required",
    });
    expect(resolveReportRecipient(several, "sa-2")).toEqual({
      ok: true,
      reportToId: "sa-2",
    });
  });

  it("gives Super Admin (and role-less accounts) no recipient", () => {
    expect(
      resolveReportRecipient(context({ authorRole: "SUPER_ADMIN" })),
    ).toEqual({ ok: true, reportToId: null });
    expect(resolveReportRecipient(context({ authorRole: null }))).toEqual({
      ok: true,
      reportToId: null,
    });
  });
});

describe("canReviewReport", () => {
  it("lets only the recipient or Super Admin review", () => {
    expect(
      canReviewReport({
        actorId: "dm-1",
        actorRole: "DEPARTMENT_MANAGER",
        reportToId: "dm-1",
      }),
    ).toBe(true);
    expect(
      canReviewReport({
        actorId: "admin-1",
        actorRole: "ADMIN",
        reportToId: "admin-1",
      }),
    ).toBe(true);
    // Another Admin cannot review a report addressed to this Admin.
    expect(
      canReviewReport({
        actorId: "admin-2",
        actorRole: "ADMIN",
        reportToId: "admin-1",
      }),
    ).toBe(false);
    expect(
      canReviewReport({
        actorId: "sa",
        actorRole: "SUPER_ADMIN",
        reportToId: "dm-1",
      }),
    ).toBe(true);
  });

  it("keeps reports without a recipient Super-Admin-only", () => {
    const legacy = { reportToId: null };
    expect(
      canReviewReport({ ...legacy, actorId: "sa", actorRole: "SUPER_ADMIN" }),
    ).toBe(true);
    expect(
      canReviewReport({
        ...legacy,
        actorId: "dm",
        actorRole: "DEPARTMENT_MANAGER",
      }),
    ).toBe(false);
    expect(
      canReviewReport({ ...legacy, actorId: "a", actorRole: "ADMIN" }),
    ).toBe(false);
  });
});
