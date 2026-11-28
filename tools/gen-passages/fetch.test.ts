import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { authHeaders, download } from "./fetch";

describe("fetchNav downloads", () => {
  it("sends the GitHub token as a bearer header only when one is set", () => {
    expect(authHeaders("abc")).toEqual(["--header", "Authorization: Bearer abc"]);
    expect(authHeaders("")).toEqual([]);
    expect(authHeaders(null)).toEqual([]);
  });

  it("keeps the token out of a failed download's error", () => {
    const dir = mkdtempSync(join(tmpdir(), "gen-passages-"));
    try {
      expect(() => download("file:///gen-passages-missing-file", join(dir, "out"), authHeaders("s3cret"))).toThrow(/download of file:\/\/\/gen-passages-missing-file failed/);
      try {
        download("file:///gen-passages-missing-file", join(dir, "out"), authHeaders("s3cret"));
      } catch (error: unknown) {
        expect(String(error)).not.toContain("s3cret");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
