import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`Redirect:${url}`);
  },
  notFound: () => {
    throw new Error("NotFound");
  },
}));

import RedirectPage from "./page";

const ID = "0b8c7a52-3f1e-4a9b-9c2d-6e5f4a3b2c1d";
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("old report address", () => {
  it("forwards to the report on the Reports page", async () => {
    await expect(RedirectPage(params(ID))).rejects.toThrow(
      `Redirect:/reports?report=${ID}`,
    );
  });

  it("treats a malformed id as not found", async () => {
    await expect(RedirectPage(params("not-a-uuid"))).rejects.toThrow(
      "NotFound",
    );
  });
});
