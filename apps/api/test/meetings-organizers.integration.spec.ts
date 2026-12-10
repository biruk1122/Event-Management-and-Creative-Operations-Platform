import { PrismaPg } from "@prisma/adapter-pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/generated/prisma/client.js";
import { seedRbac } from "../src/rbac/seed-rbac.js";
import { FILE_SCANNER } from "../src/file-management/file-scanner.js";
import {
  FILE_OBJECT_STORAGE,
  type ObjectStorage,
} from "../src/file-management/storage/object-storage.js";
import {
  createIsolatedDatabase,
  type IsolatedDatabase,
} from "./support/database.js";

const PASSWORD = "correct horse battery staple";

const unusedStorage: ObjectStorage = {
  createUploadGrant: () => Promise.reject(new Error("not used")),
  readObject: () => Promise.resolve(null),
  createDownloadGrant: () => Promise.reject(new Error("not used")),
  deleteObject: () => Promise.resolve(),
};

interface Principal {
  id: string;
  cookies: string[];
  csrfToken: string;
}

interface MeetingBody {
  id: string;
  title: string;
  status: string;
  organizer: { id: string };
  participants: Array<{ id: string }>;
}

function setCookies(response: request.Response): string[] {
  const raw = response.headers["set-cookie"] as unknown;
  return Array.isArray(raw) ? (raw as string[]) : [];
}

function cookieValue(cookies: string[], name: string): string {
  const cookie = cookies.find((entry) => entry.startsWith(`${name}=`));
  const value = cookie?.slice(name.length + 1).split(";")[0];
  if (!value) throw new Error(`cookie ${name} not present`);
  return value;
}

/**
 * Every signed-in user may organize meetings through the seeded baseline
 * `meeting.create` / `meeting.update` grants at `self`, invite any active
 * person whatever their role or department, and edit or cancel only the
 * meetings they organize.
 */
describe("meeting organizers (every role)", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let credentialHash: string;

  let superAdmin: Principal;
  let admin: Principal;
  let productionManager: Principal;
  let productionMember: Principal;
  let marketingMember: Principal;

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "meeting-organizers-access-token-secret-32";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "meeting-organizers-refresh-token-secret-32";
    process.env.AUTH_LOGIN_RATE_LIMIT_MAX = "10000";
    process.env.API_RATE_LIMIT_MAX = "100000";
    process.env.FILE_SCANNER_MODE = "test";

    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: database.url },
        { schema: database.schema },
      ),
    });
    await seedRbac(prisma);

    const [{ Test }, appModule, appSetup, hasherModule] = await Promise.all([
      import("@nestjs/testing"),
      import("../src/app.module.js"),
      import("../src/app.setup.js"),
      import("../src/auth/domain/password-hasher.js"),
    ]);
    credentialHash = await new hasherModule.PasswordHasher().hash(PASSWORD);
    const moduleRef = await Test.createTestingModule({
      imports: [appModule.AppModule],
    })
      .overrideProvider(FILE_OBJECT_STORAGE)
      .useValue(unusedStorage)
      .overrideProvider(FILE_SCANNER)
      .useValue({ scan: () => Promise.resolve("clean") })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    appSetup.configureApplication(app);
    await app.init();
    http = app.getHttpServer();

    const [production, marketing, eventOffice] = await Promise.all(
      ["Production", "Marketing", "Manager / Event & Office Manager"].map(
        (name) => prisma.department.create({ data: { name } }),
      ),
    );
    superAdmin = await principal("sa@meetings.test", "Super Admin");
    admin = await principal("admin@meetings.test", "Admin", eventOffice!.id);
    productionManager = await principal(
      "manager@meetings.test",
      "Department Manager",
      production!.id,
    );
    productionMember = await principal(
      "member@meetings.test",
      "Department Member",
      production!.id,
    );
    marketingMember = await principal(
      "marketing-member@meetings.test",
      "Department Member",
      marketing!.id,
    );
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await database?.drop();
  });

  async function principal(
    email: string,
    roleName: string,
    departmentId?: string,
  ): Promise<Principal> {
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: roleName },
    });
    const user = await prisma.user.create({
      data: {
        email,
        ...(departmentId ? { departmentId } : {}),
        credential: { create: { passwordHash: credentialHash } },
        roleAssignment: { create: { roleId: role.id } },
      },
    });
    const response = await request(http)
      .post("/api/v1/auth/login")
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    const cookies = setCookies(response);
    return {
      id: user.id,
      cookies,
      csrfToken: cookieValue(cookies, "csrf_token"),
    };
  }

  function as(
    who: Principal,
    method: "get" | "post" | "put" | "patch",
    path: string,
  ) {
    const call = request(http)[method](path).set("Cookie", who.cookies);
    return method === "get" ? call : call.set("x-csrf-token", who.csrfToken);
  }

  function createAs(who: Principal, title: string, participantIds: string[]) {
    return as(who, "post", "/api/v1/meetings").send({
      title,
      type: "ONLINE",
      startAt: "2031-03-03T09:00:00.000Z",
      endAt: "2031-03-03T10:00:00.000Z",
      participantIds,
    });
  }

  it("lets a Department Member organize a meeting and invite anyone, of any role or department", async () => {
    const created = await createAs(productionMember, "Member-led sync", [
      superAdmin.id,
      admin.id,
      productionManager.id,
      marketingMember.id,
    ]);
    expect(created.status).toBe(201);
    const meeting = created.body as MeetingBody;
    expect(meeting.organizer.id).toBe(productionMember.id);
    expect(meeting.participants.map((p) => p.id).sort()).toEqual(
      [
        superAdmin.id,
        admin.id,
        productionManager.id,
        marketingMember.id,
      ].sort(),
    );

    // Every invitee, whatever their role, can open it.
    for (const invitee of [admin, productionManager, marketingMember]) {
      const read = await as(invitee, "get", `/api/v1/meetings/${meeting.id}`);
      expect(read.status).toBe(200);
    }

    // The organizer edits it and cancels it.
    const renamed = await as(
      productionMember,
      "patch",
      `/api/v1/meetings/${meeting.id}`,
    ).send({ title: "Member-led sync (moved)" });
    expect(renamed.status).toBe(200);
    expect((renamed.body as MeetingBody).title).toBe("Member-led sync (moved)");

    // An invitee cannot edit or cancel a meeting they did not organize.
    const notTheirs = await as(
      marketingMember,
      "patch",
      `/api/v1/meetings/${meeting.id}`,
    ).send({ title: "Hijacked" });
    expect(notTheirs.status).toBe(403);
    const notTheirsCancel = await as(
      admin,
      "post",
      `/api/v1/meetings/${meeting.id}/transition`,
    ).send({ status: "CANCELLED" });
    expect(notTheirsCancel.status).toBe(403);

    const cancelled = await as(
      productionMember,
      "post",
      `/api/v1/meetings/${meeting.id}/transition`,
    ).send({ status: "CANCELLED" });
    expect(cancelled.status).toBe(200);
    expect((cancelled.body as MeetingBody).status).toBe("CANCELLED");
  });

  it("lets an Admin organize a meeting and invite a member of another department later", async () => {
    const created = await createAs(admin, "Admin coordination", [
      productionMember.id,
    ]);
    expect(created.status).toBe(201);
    const meeting = created.body as MeetingBody;
    const added = await as(
      admin,
      "put",
      `/api/v1/meetings/${meeting.id}/participants/${marketingMember.id}`,
    ).send({});
    expect(added.status).toBe(200);
    expect((added.body as MeetingBody).participants.map((p) => p.id)).toContain(
      marketingMember.id,
    );
  });

  it("keeps Department Managers and Super Admin able to organize meetings", async () => {
    for (const organizer of [productionManager, superAdmin]) {
      const created = await createAs(organizer, "Still allowed", [
        productionMember.id,
      ]);
      expect(created.status).toBe(201);
    }
  });
});
