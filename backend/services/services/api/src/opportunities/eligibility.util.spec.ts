import { checkEligibility } from "./eligibility.util";

const profile = {
  country: "GH",
  citizenship: "NG",
  age: 24,
  degree: "BSc",
  fieldOfStudy: "Computer Science",
};

describe("recommendation eligibility evidence", () => {
  it.each([
    [null, "unknown"],
    ["US only", "unknown"],
    [{}, "unknown"],
    [{ countries: [], age_min: null, age_max: null, gender: null }, "unknown"],
    [{ unrestricted: true }, "matched"],
    [{ countries: ["Nigeria"], country_basis: "citizenship" }, "matched"],
    [{ countries: ["Nigeria"], country_basis: "residence" }, "ineligible"],
    [{ countries: ["Nigeria"] }, "unknown"],
    [{ countries: ["Ghana", "Nigeria"] }, "matched"],
    [{ countries: ["Canada"] }, "ineligible"],
    [{ countries: ["African countries"] }, "unknown"],
    [{ countries: ["EU"] }, "unknown"],
    [{ countries: ["worldwide", "Canada"] }, "unknown"],
    [{ age_min: 24, age_max: 24 }, "matched"],
    [{ age_min: null, age_max: 23 }, "ineligible"],
    [{ age_min: "25", age_max: null }, "ineligible"],
    [{ age_min: 18, age_max: null }, "matched"],
    [{ age_min: 35, age_max: 30 }, "unknown"],
    [{ age_max: "", unrestricted: true }, "unknown"],
    [{ degree_levels: ["Undergraduate", "Doctoral"] }, "matched"],
    [{ fields_of_study: ["Computer science", "Physics"] }, "matched"],
    [{ fields_of_study: ["Finance"] }, "unknown"],
    [{ degree_levels: ["Graduate"] }, "ineligible"],
    [{ degree_levels: ["not undergraduate"] }, "unknown"],
    [{ degree_levels: "undergraduate" }, "unknown"],
    [{ unrestricted: true, gender: "women" }, "unknown"],
    [{ age_min: 18, min_gpa: 3.5 }, "unknown"],
    [{ age_min: 18, rules_complete: false }, "unknown"],
  ])("checks %j as %s", (rules, expected) => {
    const reviewed =
      typeof rules === "object" && rules !== null
        ? { rules_complete: true, ...rules }
        : rules;
    expect(checkEligibility(reviewed, profile).status).toBe(expected);
  });

  it("withholds restricted listings when the necessary profile facts are missing", () => {
    for (const rules of [
      { age_max: 25 },
      { countries: ["Kenya"] },
      { degree_levels: ["graduate"] },
    ]) {
      expect(checkEligibility(rules, {}).status).toBe("unknown");
    }
  });

  it("withholds a legacy age-only extraction even when the applicant is old enough", () => {
    const listing = {
      title: "Entrepreneurship competition",
      description: "Open to early-stage technology startups.",
    };
    expect(checkEligibility({ age_min: 18 }, profile, listing).status).toBe(
      "unknown",
    );
  });

  it("requires coverage of separate written requirements", () => {
    expect(
      checkEligibility({ age_min: 18 }, profile, {
        eligibilityCriteria: "Minimum age 18",
      }).status,
    ).toBe("unknown");
    expect(
      checkEligibility({ age_min: 18, rules_complete: true }, profile, {
        eligibilityCriteria: "Minimum age 18",
      }).status,
    ).toBe("matched");
  });
});
