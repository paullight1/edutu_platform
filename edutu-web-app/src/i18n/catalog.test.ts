import { describe, expect, it, vi } from "vitest";
import i18n, { changeLanguage, supportedLanguages } from "./index";

function strings(value: Record<string, unknown>, prefix = ""): Array<[string, string]> {
  return Object.entries(value).flatMap(([key, item]): Array<[string, string]> => {
    const path = prefix + key;
    return typeof item === "string" ? [[path, item]] : strings(item as Record<string, unknown>, path + ".");
  });
}

describe("language catalog", () => {
  const english = strings(i18n.getResourceBundle("en", "translation"));
  for (const { code } of supportedLanguages) {
    it(`translates every registered label and keeps interpolation values in ${code}`, async () => {
      await i18n.loadLanguages(code);
      const entries = new Map(strings(i18n.getResourceBundle(code, "translation")));
      const placeholders = (text: string) => (text.match(/{{[^}]+}}/g) ?? []).sort();
      const missing = english.filter(([key, source]) => {
        const translated = entries.get(key);
        return !translated || placeholders(translated).join() !== placeholders(source).join();
      });
      expect(missing.map(([key]) => key)).toEqual([]);
    });
  }

  it("applies another tab’s saved language and text direction", async () => {
    try {
      changeLanguage("fr");
      expect(localStorage.getItem("edutu-language")).toBe("fr");
      window.dispatchEvent(new StorageEvent("storage", { key: "edutu-language", newValue: "ar" }));
      await vi.waitFor(() => expect(document.documentElement.lang).toBe("ar"));
      expect(document.documentElement.dir).toBe("rtl");
    } finally { changeLanguage("en"); }
  });
});
