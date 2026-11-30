import { describe, expect, it } from "vitest";
import { getBirthdayRange, getDateShortcut, serializeCsv } from "./utils";

describe("report utilities", () => {
  it("escapes CSV fields and adds a UTF-8 BOM", () => {
    expect(serializeCsv([["Nombre", "Importe"], ['a, "b"\nc', 25], [null, ""]])).toBe(
      '\uFEFFNombre,Importe\r\n"a, ""b""\nc",25\r\n,',
    );
  });

  it("calculates local date shortcuts across year and leap-month boundaries", () => {
    const date = new Date(2024, 2, 15, 23, 30);
    expect(getDateShortcut("today", date)).toEqual({ from: "2024-03-15", to: "2024-03-15" });
    expect(getDateShortcut("thisMonth", date)).toEqual({ from: "2024-03-01", to: "2024-03-15" });
    expect(getDateShortcut("lastMonth", date)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(getDateShortcut("thisYear", date)).toEqual({ from: "2024-01-01", to: "2024-03-15" });
    expect(getDateShortcut("lastMonth", new Date(2025, 0, 1))).toEqual({ from: "2024-12-01", to: "2024-12-31" });
  });
  it("calcula semana entre años y mes bisiesto", () => {
    expect(getBirthdayRange("week", new Date(2024, 11, 31))).toEqual({ from: "2024-12-30", to: "2025-01-05" });
    expect(getBirthdayRange("month", new Date(2024, 1, 2))).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });
});
