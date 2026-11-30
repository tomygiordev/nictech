export type DateShortcut = "today" | "thisMonth" | "lastMonth" | "thisYear";
export type DateRange = { from: string; to: string };

const localDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export function getDateShortcut(shortcut: DateShortcut, now = new Date()): DateRange {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = localDate(now);
  if (shortcut === "today") return { from: today, to: today };
  if (shortcut === "thisMonth") return { from: localDate(new Date(year, month, 1)), to: today };
  if (shortcut === "thisYear") return { from: localDate(new Date(year, 0, 1)), to: today };
  return { from: localDate(new Date(year, month - 1, 1)), to: localDate(new Date(year, month, 0)) };
}

export type CsvCell = string | number | null | undefined;

export function serializeCsv(rows: readonly (readonly CsvCell[])[]): string {
  const escapeCell = (value: CsvCell): string => {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${rows.map((row) => row.map(escapeCell).join(",")).join("\r\n")}`;
}

export function getBirthdayRange(period: "week" | "month", now = new Date()): DateRange {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === "month") {
    return { from: localDate(new Date(start.getFullYear(), start.getMonth(), 1)),
      to: localDate(new Date(start.getFullYear(), start.getMonth() + 1, 0)) };
  }
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return { from: localDate(start), to: localDate(end) };
}
