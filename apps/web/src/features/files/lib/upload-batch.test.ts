import { describe, expect, it, vi } from "vitest";

import { uploadBatch } from "./upload-batch";

const file = (name: string) => new File(["x"], name, { type: "text/plain" });

describe("uploadBatch", () => {
  it("uploads every file in order and reports progress", async () => {
    const order: string[] = [];
    const progress: Array<[number, number]> = [];
    const result = await uploadBatch(
      [file("a.txt"), file("b.txt"), file("c.txt")],
      async (f) => void order.push(f.name),
      (done, total) => progress.push([done, total]),
    );
    expect(order).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(result).toEqual({ uploaded: 3, remaining: [], error: null });
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("stops at the first failure and keeps the failed and later files for a retry", async () => {
    const files = [file("a.txt"), file("b.txt"), file("c.txt")];
    const upload = vi.fn(async (f: File) => {
      if (f.name === "b.txt") throw new Error("Storage is unavailable.");
    });
    const result = await uploadBatch(files, upload);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.uploaded).toBe(1);
    expect(result.remaining.map((f) => f.name)).toEqual(["b.txt", "c.txt"]);
    expect(result.error).toBe("Storage is unavailable.");
  });

  it("uses a plain message when the failure carries none", async () => {
    const result = await uploadBatch([file("a.txt")], async () => {
      throw "boom";
    });
    expect(result.error).toBe("The file could not be uploaded.");
  });
});
