import { describe, expect, it } from "vitest";
import { analyzeCv, parseCvDate } from "./health";

describe("CV health", () => {
  it("rejects impossible months instead of silently moving them into another year", () => {
    expect(parseCvDate("2024-00")).toBeNull();
    expect(parseCvDate("2024-13")).toBeNull();
    expect(parseCvDate("2024-02-31")).toBeNull();
    expect(parseCvDate("2024-02-29")).toBe(2024 * 12 + 1);
    expect(parseCvDate("13/2024")).toBeNull();
    expect(parseCvDate("2024-06")).toBe(2024 * 12 + 5);
  });

  it("requires an end date for finished roles while allowing current roles", () => {
    const report = analyzeCv({
      header: { full_name: "Ada Test", email: "ada@example.com" },
      experience: [
        {
          id: "finished",
          role: "Research assistant",
          company: "North Star",
          start_date: "2023-01",
          end_date: " ",
          description: "Improved a student survey by 20%.",
        },
        {
          id: "current",
          role: "Product intern",
          company: "North Star",
          start_date: "2024-01",
          current: true,
          description: "Built an onboarding flow used by 40 students.",
        },
      ],
    });

    expect(report.issues.find((check) => check.id === "experienceComplete")).toMatchObject({
      status: "fail",
      values: { count: 1 },
    });
  });

  it("flags roles that have no evidence even when there are no unquantified bullets", () => {
    const report = analyzeCv({
      header: { full_name: "Ada Test", email: "ada@example.com" },
      experience: [
        {
          id: "role",
          role: "Research assistant",
          company: "North Star",
          start_date: "2023-01",
          end_date: "2024-01",
          description: "",
        },
      ],
    });

    expect(report.issues.find((check) => check.id === "experienceEvidence")).toMatchObject({
      status: "fail",
      values: { count: 1 },
    });
  });
});
