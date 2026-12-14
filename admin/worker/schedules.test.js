import { test } from "node:test";
import assert from "node:assert/strict";
import { nextRun } from "./schedules.js";

// times in Philippine time (UTC+8), as the team says them
const ph = (s) => Date.parse(`${s}+08:00`);
const at = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 16);

test("the next run, in Philippine time", () => {
  const mon9 = ph("2026-12-14T09:00"); // a Monday
  assert.equal(at(nextRun({ every: "day", at_time: "08:00" }, mon9)), "2026-12-15T08:00", "today's 8:00 has passed: tomorrow");
  assert.equal(at(nextRun({ every: "day", at_time: "17:30" }, mon9)), "2026-12-14T17:30", "later today");
  assert.equal(at(nextRun({ every: "weekday", at_time: "08:00" }, ph("2026-12-18T09:00"))), "2026-12-21T08:00", "Friday after 8: Monday");
  assert.equal(at(nextRun({ every: "week", at_time: "09:00", weekday: 5 }, mon9)), "2026-12-18T09:00", "Friday");
  assert.equal(at(nextRun({ every: "week", at_time: "09:00", weekday: 1 }, mon9)), "2026-12-21T09:00", "this Monday's has just fired: next week");
  assert.equal(at(nextRun({ every: "month", at_time: "08:00", monthday: 31 }, ph("2027-02-01T09:00"))), "2027-02-28T08:00", "a short month: its last day");
  assert.equal(at(nextRun({ every: "once", at_time: "23:00" }, mon9)), "2026-12-14T23:00");
  assert.equal(at(nextRun({ every: "day", at_time: "00:15" }, ph("2026-12-14T23:50"))), "2026-12-15T00:15", "past midnight there, still the 14th in UTC");
});
