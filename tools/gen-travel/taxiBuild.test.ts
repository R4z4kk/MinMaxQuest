import { expect, it } from "vitest";
import { taxiBuild } from "./taxiBuild";

it("keeps a build when Shortest Path Forever already matches it", () => {
  expect(taxiBuild("2", "2", () => { throw new Error("no fetch expected"); })).toBe("2");
});

it("moves to the newer build when the taxi tables are identical", () => {
  expect(taxiBuild("1", "2", (table) => `ID\n${table}\n`)).toBe("2");
});

it("refuses when a taxi table changed", () => {
  const fetchTable = (table: string, build: string) => (table === "TaxiPathNode" ? `ID\n${build}\n` : "ID\n");
  expect(() => taxiBuild("1", "2", fetchTable)).toThrow(/TaxiPathNode differs/);
});
