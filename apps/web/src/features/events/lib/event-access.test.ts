import { describe, expect, it } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";
import {
  talentAbilities,
  canReadTalent,
} from "@/features/talent/lib/talent-access";

import { canReadEvents, eventAbilities } from "./event-access";

type Grant = CurrentAccess["grants"][number];

const org = (permissionKey: string): Grant => ({
  permissionKey,
  scope: "ORGANIZATION",
});

/** The grants every Department Manager and Member gets for events and talent. */
const everyoneReads = [org("event.read"), org("talent.read")];

const MANAGEMENT = [
  "event.create",
  "event.update",
  "event.delete",
  "event.assign_manager",
  "event.assign_teams",
  "event.transition_status",
  "event.budget.read",
  "event.budget.update",
  "talent.create",
  "talent.update",
  "talent.transition_status",
  "talent.assign",
  "talent.manage_activities",
];

function access(
  grants: Grant[],
  role: CurrentAccess["role"],
  departmentName = "Marketing",
): CurrentAccess {
  return {
    userId: "user-1",
    role,
    department: { id: "dept-1", name: departmentName, active: true },
    grants,
  } as CurrentAccess;
}

describe("events and talent access per role", () => {
  for (const role of ["DEPARTMENT_MANAGER", "DEPARTMENT_MEMBER"] as const) {
    it(`gives a ${role} a read-only view of events and talent`, () => {
      const caller = access(everyoneReads, role);
      expect(canReadEvents(caller)).toBe(true);
      expect(canReadTalent(caller)).toBe(true);
      expect(eventAbilities(caller)).toMatchObject({
        canCreate: false,
        canUpdate: false,
        canTransition: false,
        canAssignManager: false,
        canAssignTeams: false,
        canUpdateBudget: false,
        canDelete: false,
        canChooseDepartment: false,
      });
      expect(talentAbilities(caller)).toEqual({
        canCreate: false,
        canUpdate: false,
        canTransition: false,
        canAssign: false,
        canManageActivities: false,
        contactMasked: false,
      });
    });
  }

  it("gives Admin the full event and talent surface", () => {
    const caller = access([...everyoneReads, ...MANAGEMENT.map(org)], "ADMIN");
    expect(Object.values(eventAbilities(caller)).slice(0, 9)).toEqual(
      Array(9).fill(true),
    );
    expect(talentAbilities(caller)).toMatchObject({
      canCreate: true,
      canUpdate: true,
      canTransition: true,
      canAssign: true,
      canManageActivities: true,
      contactMasked: false,
    });
  });

  it("lets only an organization-wide editor choose an event's department", () => {
    expect(
      eventAbilities(access([org("event.update")], "ADMIN"))
        .canChooseDepartment,
    ).toBe(true);
    expect(
      eventAbilities(
        access(
          [{ permissionKey: "event.update", scope: "DEPARTMENT" }],
          "DEPARTMENT_MANAGER",
        ),
      ).canChooseDepartment,
    ).toBe(false);
  });

  it("keeps talent assignment for the Production department's manager only", () => {
    const productionManager = access(
      everyoneReads,
      "DEPARTMENT_MANAGER",
      "Production",
    );
    expect(talentAbilities(productionManager).canAssign).toBe(true);
    expect(talentAbilities(productionManager).canCreate).toBe(false);
    expect(eventAbilities(productionManager).canUpdate).toBe(false);
  });
});
