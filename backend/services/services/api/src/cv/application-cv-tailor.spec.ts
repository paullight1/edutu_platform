import type { AiService } from "../ai";
import { tailorApplicationCv } from "./application-cv-tailor";

const listing = {
  title: "Materials placement",
  description: "Alloy testing",
  criteria: null,
  skills: ["Metallography"],
};
const original = {
  header: { full_name: "Synthetic learner", email: "fixture@example.invalid" },
  summary: "Engineering student.",
  skills: ["Design", "Metallography"],
  projects: [{ name: "Design studio" }, { name: "Alloy testing" }],
  experience: [
    {
      role: "Assistant",
      highlights: ["Drafted drawings", "Prepared alloy specimens"],
    },
  ],
  references: [{ name: "Synthetic reference" }],
  additionalSection: { retained: true },
};

function model(response: unknown) {
  const generateJson = jest.fn().mockResolvedValue(response);
  return { ai: { generateJson } as unknown as AiService, generateJson };
}

test("creates a listing-specific draft from owned source facts and keeps every original section", async () => {
  const { ai, generateJson } = model({
    priority: [1, 3, 5, 2, 0, 4],
    featuredSkills: [1, 99],
  });
  const copy = await tailorApplicationCv(ai, "owner", original, listing);
  expect(copy.source).toBe("ai");
  expect(copy.tailored_cv).toEqual({
    ...original,
    summary: "Relevant skills: Metallography. Engineering student.",
    skills: ["Metallography", "Design"],
    projects: [...original.projects].reverse(),
    experience: [
      {
        ...original.experience[0],
        highlights: [...original.experience[0].highlights].reverse(),
      },
    ],
  });
  expect(original.skills[0]).toBe("Design");
  expect(generateJson.mock.calls[0][0]).toMatchObject({
    userId: "owner",
    sensitiveContent: true,
    feature: "auto-apply.cv-tailor",
  });
  const prompt = generateJson.mock.calls[0][0].prompt;
  expect(prompt).toContain("Materials placement");
  expect(prompt).not.toContain("fixture@example.invalid");
  expect(prompt).not.toContain("Synthetic reference");
});

test.each([
  { priority: [3000] },
  { priority: [0, 0] },
  { summary: "Invented award" },
])(
  "keeps credentials intact and labels local ordering when the model returns invalid content",
  async (invalid) => {
    const { ai } = model(invalid);
    const copy = await tailorApplicationCv(ai, "owner", original, listing);
    expect(copy.source).toBe("fallback");
    expect(copy.tailored_cv.skills).toEqual(["Metallography", "Design"]);
    expect(copy.tailored_cv.summary).toBe(
      "Relevant skills: Metallography. Engineering student.",
    );
    expect(JSON.stringify(copy)).not.toContain("Invented award");
  },
);

test("retains a summary-only CV without making an AI call or inventing evidence", async () => {
  const { ai, generateJson } = model({});
  const copy = await tailorApplicationCv(
    ai,
    "owner",
    { summary: "Student" },
    listing,
  );
  expect(copy.tailored_cv).toEqual({ summary: "Student" });
  expect(generateJson).not.toHaveBeenCalled();
});
