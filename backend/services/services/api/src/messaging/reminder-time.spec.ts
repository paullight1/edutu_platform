import { conversationalCommand, parseChatAction } from "./chat-actions";
import { reminderTime, reminderZone } from "./reminder-time";
import { learnerName } from "../profile/learner-name";

it("resolves the learner's example in local calendar time, including December rollover", () => {
  expect(
    conversationalCommand(
      "Please remind me to apply for this opportunity by next month.",
    ),
  ).toBe("REMIND this next month");
  expect(
    reminderTime(
      "next month",
      "Africa/Lagos",
      new Date("2026-11-30T23:30:00Z"),
    )?.toISOString(),
  ).toBe("2027-01-01T08:00:00.000Z");
  expect(
    reminderTime(
      "in a month",
      "Asia/Kolkata",
      new Date("2027-01-31T03:00:00Z"),
    )?.toISOString(),
  ).toBe("2027-02-28T03:30:00.000Z");
  expect(conversationalCommand("auto apply for the second scholarship")).toBe(
    "AUTO APPLY 2",
  );
  expect(conversationalCommand("auto apply for the first and second")).not.toBe(
    "AUTO APPLY 1",
  );
});

it("asks again for clock gaps, repeated hours, impossible dates, past times or excessive horizons", () => {
  const base = new Date("2026-12-01T00:00:00Z");
  for (const time of [
    "2027-03-14 at 02:30",
    "2027-11-07 at 01:30",
    "2027-02-29",
    "2025-01-07",
    "in 15 months",
    "tomorrow at 25:01",
  ]) {
    expect(reminderTime(time, "America/New_York", base)).toBeNull();
  }
  expect(
    reminderTime(
      "tomorrow at 2:30 pm",
      "America/New_York",
      base,
    )?.toISOString(),
  ).toBe("2026-12-01T19:30:00.000Z");
  expect(reminderZone("missing")).toBe("UTC");
});

it("uses real given names and excludes account placeholders and identifiers", () => {
  expect(learnerName(" María-José García ")).toBe("María-José");
  expect(learnerName("李明")).toBe("李明");
  for (const name of ["Edutu User", "a@example.org", "[system]", "A\nB", null])
    expect(learnerName(name)).toBeNull();
  expect(
    parseChatAction(
      JSON.stringify({ action: "confirm", value: "123456789abc" }),
    ),
  ).toBeNull();
});
