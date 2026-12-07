import { PrismaPg } from "@prisma/adapter-pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/generated/prisma/client.js";
import { seedRbac } from "../src/rbac/seed-rbac.js";
import { FILE_SCANNER } from "../src/file-management/file-scanner.js";
import { FILE_OBJECT_STORAGE } from "../src/file-management/storage/object-storage.js";
import {
  createIsolatedDatabase,
  type IsolatedDatabase,
} from "./support/database.js";

const PASSWORD = "correct horse battery staple";

interface Principal {
  id: string;
  email: string;
  cookies: string[];
  csrfToken: string;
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

const CONTENTS = "report attachment contents";

class MemoryStorage {
  readonly objects = new Map<string, { bytes: Buffer; sizeBytes: number }>();
  createUploadGrant(input: { key: string; mediaType: string }) {
    this.objects.set(input.key, {
      bytes: Buffer.from(CONTENTS),
      sizeBytes: Buffer.byteLength(CONTENTS),
    });
    return Promise.resolve({
      fields: { "Content-Type": input.mediaType, key: input.key },
      url: "https://storage.test/upload",
    });
  }
  readObject(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  createDownloadGrant() {
    return Promise.resolve({
      expiresAt: new Date("2030-01-01T00:05:00.000Z"),
      url: "https://storage.test/download",
    });
  }
  deleteObject(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
}

describe("letter and document attachments, sharing and privacy", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let credentialHash: string;
  let department: string;
  let superAdmin: Principal;
  let documentRecipient: Principal;
  let letterRecipient: Principal;
  let outsider: Principal;

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "attachments-access-token-secret-at-least-32-characters";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "attachments-refresh-token-secret-at-least-32-characters";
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
      .useValue(new MemoryStorage())
      .overrideProvider(FILE_SCANNER)
      .useValue({ scan: () => Promise.resolve("clean") })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    appSetup.configureApplication(app);
    await app.init();
    http = app.getHttpServer();
    department = (
      await prisma.department.create({ data: { name: "Production" } })
    ).id;
    superAdmin = await createPrincipal("sa@attach.test", "Super Admin");
    documentRecipient = await createPrincipal(
      "doc-recipient@attach.test",
      "Department Member",
      department,
    );
    letterRecipient = await createPrincipal(
      "letter-recipient@attach.test",
      "Department Member",
      department,
    );
    outsider = await createPrincipal(
      "outsider@attach.test",
      "Department Member",
      department,
    );
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await database?.drop();
  });

  async function createPrincipal(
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
      email,
      cookies,
      csrfToken: cookieValue(cookies, "csrf_token"),
    };
  }

  function as(
    principal: Principal,
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
  ) {
    const call = request(http)[method](path).set("Cookie", principal.cookies);
    return method === "get"
      ? call
      : call.set("x-csrf-token", principal.csrfToken);
  }

  async function createLetter(): Promise<{
    id: string;
    referenceNumber: string;
  }> {
    const response = await as(superAdmin, "post", "/api/v1/letters").send({
      direction: "INCOMING",
      category: "OTHER",
      date: "2026-12-01",
      subject: "Venue agreement",
      fromParty: "City Hall",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return response.body as { id: string; referenceNumber: string };
  }

  /** The two-step upload every client uses: intent, then finalize. */
  async function attach(prefix: string, actor: Principal, name = "notes.txt") {
    const intent = await as(
      actor,
      "post",
      `${prefix}/files/upload-intents`,
    ).send({
      filename: name,
      mediaType: "text/plain",
      sizeBytes: Buffer.byteLength(CONTENTS),
    });
    if (intent.status !== 201) return { intent, finalized: null, fileId: null };
    const fileId = (intent.body as { id: string }).id;
    const finalized = await as(
      actor,
      "post",
      `${prefix}/files/${fileId}/finalize`,
    );
    return { intent, finalized, fileId };
  }

  it("attaches several files to a letter, links one document per file, and stores each file once", async () => {
    const letter = await createLetter();
    const first = await attach(
      `/api/v1/letters/${letter.id}`,
      superAdmin,
      "one.txt",
    );
    const second = await attach(
      `/api/v1/letters/${letter.id}`,
      superAdmin,
      "two.txt",
    );
    expect(first.finalized?.status).toBe(200);
    expect(second.finalized?.status).toBe(200);

    const listed = await as(
      superAdmin,
      "get",
      `/api/v1/letters/${letter.id}/files`,
    );
    expect(listed.status).toBe(200);
    expect((listed.body as { total: number }).total).toBe(2);

    const attachments = await prisma.letterAttachment.findMany({
      where: { letterId: letter.id },
    });
    const documents = await prisma.document.findMany({
      where: { sourceLetterId: letter.id },
    });
    expect(attachments).toHaveLength(2);
    expect(documents).toHaveLength(2);
    // Each linked document points at the attachment own stored file: one
    // physical file per upload, never copied.
    expect(documents.map((d) => d.managedFileId).sort()).toEqual(
      attachments.map((a) => a.managedFileId).sort(),
    );
    expect(
      await prisma.managedFile.count({
        where: { id: { in: attachments.map((a) => a.managedFileId) } },
      }),
    ).toBe(2);
  });

  it("does not create a second attachment or document when the same upload is finalized again", async () => {
    const letter = await createLetter();
    const upload = await attach(`/api/v1/letters/${letter.id}`, superAdmin);
    expect(upload.finalized?.status).toBe(200);
    const again = await as(
      superAdmin,
      "post",
      `/api/v1/letters/${letter.id}/files/${upload.fileId}/finalize`,
    );
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(
      await prisma.letterAttachment.count({ where: { letterId: letter.id } }),
    ).toBe(1);
    expect(
      await prisma.document.count({ where: { sourceLetterId: letter.id } }),
    ).toBe(1);
  });

  it("gives a document exactly one file and refuses a second", async () => {
    const created = await as(superAdmin, "post", "/api/v1/documents").send({
      displayName: "Vendor contract",
      documentType: "CONTRACT",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;
    const first = await attach(`/api/v1/documents/${id}`, superAdmin);
    expect(first.finalized?.status).toBe(200);
    const second = await attach(
      `/api/v1/documents/${id}`,
      superAdmin,
      "other.txt",
    );
    expect(second.finalized?.status ?? 400).toBeGreaterThanOrEqual(400);
    expect(
      (await as(superAdmin, "get", `/api/v1/documents/${id}`)).body,
    ).toMatchObject({ fileAvailable: true, originalFilename: "notes.txt" });
  });

  it("keeps the parent letter hidden from someone given only a linked document, and shared letter attachments reachable", async () => {
    const letter = await createLetter();
    const upload = await attach(
      `/api/v1/letters/${letter.id}`,
      superAdmin,
      "scan.txt",
    );
    expect(upload.finalized?.status).toBe(200);
    const linked = await prisma.document.findFirstOrThrow({
      where: { sourceLetterId: letter.id },
    });
    const secondUpload = await attach(
      `/api/v1/letters/${letter.id}`,
      superAdmin,
      "two.txt",
    );
    expect(secondUpload.finalized?.status).toBe(200);

    // Share only the document with documentRecipient.
    const shareDoc = await as(
      superAdmin,
      "post",
      `/api/v1/documents/${linked.id}/shares`,
    ).send({ recipientId: documentRecipient.id, scope: "VIEW_AND_DOWNLOAD" });
    expect(shareDoc.status, JSON.stringify(shareDoc.body)).toBe(201);

    const seen = await as(
      documentRecipient,
      "get",
      `/api/v1/shared-with-me/documents/${linked.id}`,
    );
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({
      sourceLetterId: null,
      sourceLetterReferenceNumber: null,
      documentType: "OTHER",
    });
    const raw = JSON.stringify(seen.body);
    expect(raw).not.toContain(letter.id);
    expect(raw).not.toContain(letter.referenceNumber);
    const list = await as(
      documentRecipient,
      "get",
      "/api/v1/shared-with-me/documents",
    );
    expect(JSON.stringify(list.body)).not.toContain(letter.referenceNumber);
    // The document itself is viewable and downloadable.
    expect(
      (
        await as(
          documentRecipient,
          "get",
          `/api/v1/shared-with-me/documents/${linked.id}/download`,
        )
      ).status,
    ).toBe(200);
    // ...but the parent letter and its other attachments are not.
    for (const path of [
      `/api/v1/shared-with-me/letters/${letter.id}`,
      `/api/v1/shared-with-me/letters/${letter.id}/files`,
      `/api/v1/letters/${letter.id}`,
    ]) {
      expect([403, 404], path).toContain(
        (await as(documentRecipient, "get", path)).status,
      );
    }

    // Share the letter with letterRecipient: its attachments are reachable.
    const shareLetter = await as(
      superAdmin,
      "post",
      `/api/v1/letters/${letter.id}/shares`,
    ).send({ recipientId: letterRecipient.id, scope: "VIEW_AND_DOWNLOAD" });
    expect(shareLetter.status, JSON.stringify(shareLetter.body)).toBe(201);
    const files = await as(
      letterRecipient,
      "get",
      `/api/v1/shared-with-me/letters/${letter.id}/files`,
    );
    expect(files.status).toBe(200);
    expect((files.body as { total: number }).total).toBe(2);
    expect(
      (
        await as(
          letterRecipient,
          "get",
          `/api/v1/shared-with-me/letters/${letter.id}/files/${upload.fileId}/download`,
        )
      ).status,
    ).toBe(200);
    // Sharing the letter does not share its linked document record by itself.
    expect(
      (
        await as(
          letterRecipient,
          "get",
          `/api/v1/shared-with-me/documents/${linked.id}`,
        )
      ).status,
    ).toBe(404);
  });

  it("denies a view-only recipient every upload, edit and delete, and answers 401 when signed out", async () => {
    const letter = await createLetter();
    await attach(`/api/v1/letters/${letter.id}`, superAdmin);
    const doc = await prisma.document.findFirstOrThrow({
      where: { sourceLetterId: letter.id },
    });
    await as(superAdmin, "post", `/api/v1/documents/${doc.id}/shares`).send({
      recipientId: outsider.id,
      scope: "VIEW",
    });

    const denied = [
      await as(
        outsider,
        "post",
        `/api/v1/documents/${doc.id}/files/upload-intents`,
      ).send({
        filename: "x.txt",
        mediaType: "text/plain",
        sizeBytes: 5,
      }),
      await as(
        outsider,
        "post",
        `/api/v1/letters/${letter.id}/files/upload-intents`,
      ).send({
        filename: "x.txt",
        mediaType: "text/plain",
        sizeBytes: 5,
      }),
      await as(outsider, "patch", `/api/v1/documents/${doc.id}`).send({
        displayName: "Hijacked",
      }),
      await as(outsider, "delete", `/api/v1/documents/${doc.id}`),
      await as(outsider, "get", `/api/v1/documents/${doc.id}`),
      await as(outsider, "get", `/api/v1/letters/${letter.id}`),
    ];
    expect(denied.map((response) => response.status)).toEqual(
      denied.map(() => 403),
    );
    expect(
      (await request(http).get(`/api/v1/documents/${doc.id}`)).status,
    ).toBe(401);
    // The authorized editor can still change it.
    const edited = await as(
      superAdmin,
      "patch",
      `/api/v1/documents/${doc.id}`,
    ).send({
      displayName: "Renamed by an editor",
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id: doc.id } }))
        .displayName,
    ).toBe("Renamed by an editor");
  });
});
