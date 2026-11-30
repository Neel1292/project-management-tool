import { clsx, type ClassValue } from "clsx";
import type { ProjectHealth } from "@/lib/types";

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

export function formatDate(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatRelative(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(date);
}

export function greetingForHour(hour = new Date().getHours()) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function deriveProjectHealth(project: {
  blockedTasks: number;
}): ProjectHealth {
  if (project.blockedTasks >= 2) return "at_risk";
  if (project.blockedTasks === 1) return "needs_attention";
  return "on_track";
}

/**
 * Repair a `YYYY-MM-DD` date whose year was clobbered while typing.
 *
 * Chromium's `<input type="date">` parses the year segment on every keystroke,
 * so typing "2026" can commit an intermediate state as `0026` (a six-digit
 * `002026` artifact has been reported too). Dates are compared as plain
 * strings across the app — due, overdue, filters, sorting — so a year of
 * `0026` never fails loudly, it just reads as overdue forever.
 *
 * Years 0-99 are treated as the 2000s typo they are; valid dates, timestamps,
 * and unparseable values pass through untouched. Callers commit on blur and
 * only PATCH when the repaired value differs from what the server holds, so
 * the repair never fights the user mid-keystroke. The API runs the same
 * repair at its write boundary.
 */
export function normalizeIsoDate(value: string): string {
  const match = /^(\d{1,6})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const [, yearDigits, month, day] = match;
  const year = Number(yearDigits);
  if (yearDigits.length === 4 && year >= 100) return value;
  const repaired = year < 100 ? year + 2000 : year;
  return `${String(repaired).padStart(4, "0")}-${month}-${day}`;
}
