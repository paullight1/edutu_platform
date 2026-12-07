import { Test, TestingModule } from "@nestjs/testing";
import { ScraperService } from "./scraper.service";
import { categorizeOpportunityTitle } from "./scraper-classification";
import { SchedulerRegistry } from "@nestjs/schedule";
import { AiService } from "../ai";
import { OpportunityShareCardService } from "../opportunities/opportunity-share-card.service";
import { OpportunityEmbeddingService } from "../opportunities/opportunity-embedding.service";
import { ScraperAlertsService } from "./scraper-alerts.service";
import { RobotsChecker } from "./robots-checker";
import { OpportunityDedupService } from "./opportunity-dedup.service";
import {
  cleanOpportunityTitle,
  extractOpportunityPageTitle,
  isGenericOpportunityTitle,
  selectOpportunityTitle,
} from "./scraper-opportunity-title";
import axios from "axios";

describe("ScraperService", () => {
  let service: ScraperService;

  it.each([
    ["Applicants must be at least 18 years old.", "", true],
    ["Only women aged 18 or older may apply.", "", false],
    [
      "Applicants must be at least 18 years old.",
      "Applicants need three years of research experience.",
      false,
    ],
  ])(
    "checks the extracted eligibility evidence against the source article",
    async (quote, extraCondition, expected) => {
      mockAiService.generateJson.mockResolvedValueOnce({
        eligibility: {
          age_min: 18,
          rules_complete: true,
          source_evidence: [quote],
        },
      });
      const source = `Applicants must be at least 18 years old. ${extraCondition} Applications are accepted throughout the year.`;
      const result = await (service as any).refineWithDeepSeek(source);
      expect(result.eligibility.rules_complete).toBe(expected);
    },
  );

  const mockSchedulerRegistry = {
    deleteCronJob: jest.fn(),
    addCronJob: jest.fn(),
  };
  const mockAiService = {
    generateJson: jest.fn(),
  };
  const mockOpportunityShareCardService = {
    ensureShareCardsForOpportunities: jest.fn(),
    ensureSharePdfsForOpportunities: jest.fn(),
    ensureShareCardForOpportunity: jest.fn(),
    buildSharePdfForOpportunity: jest.fn(),
  };
  const mockScraperAlertsService = {
    checkAlertConditions: jest.fn().mockResolvedValue([]),
    checkYieldDrop: jest.fn().mockResolvedValue(null),
    checkErrorSpike: jest.fn().mockResolvedValue(null),
  };
  const mockRobotsChecker = {
    isAllowed: jest.fn().mockResolvedValue(true),
  };

  beforeEach(async () => {
    // Clear env vars to test fallback behavior
    const originalEnv = { ...process.env };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScraperService,
        { provide: SchedulerRegistry, useValue: mockSchedulerRegistry },
        { provide: AiService, useValue: mockAiService },
        {
          provide: OpportunityShareCardService,
          useValue: mockOpportunityShareCardService,
        },
        {
          provide: ScraperAlertsService,
          useValue: mockScraperAlertsService,
        },
        {
          provide: RobotsChecker,
          useValue: mockRobotsChecker,
        },
        {
          provide: OpportunityDedupService,
          useValue: {
            annotateDuplicates: jest.fn().mockResolvedValue({
              checked: 0,
              duplicates: 0,
              byFingerprint: 0,
              byTitleOrg: 0,
            }),
            applyDomainTrustGate: jest.fn().mockResolvedValue({ capped: 0 }),
          },
        },
        {
          provide: OpportunityEmbeddingService,
          useValue: { embedOpportunity: jest.fn().mockResolvedValue(false) },
        },
      ],
    }).compile();

    service = module.get<ScraperService>(ScraperService);

    // Restore env
    Object.assign(process.env, originalEnv);
  });

  it("backfills the eligibility column used by ranking for a legacy active row", async () => {
    const row = {
      id: "legacy",
      title: "AI fellowship",
      source: "scraper",
      apply_url: "https://example.org/fellowship",
      metadata: {},
    };
    const selection = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: [row], error: null }),
    };
    const write = {
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: { id: row.id } }),
    };
    const update = jest.fn().mockReturnValue(write);
    const internals = service as any;
    internals.supabase = {
      from: jest
        .fn()
        .mockReturnValueOnce(selection)
        .mockReturnValueOnce({ update }),
    };
    const eligibility = {
      age_min: 18,
      rules_complete: true,
      source_evidence: ["Applicants must be 18 or older."],
    };
    jest
      .spyOn(internals, "enrichItem")
      .mockResolvedValue({ ...row, eligibility, enrichment_status: "ai" });
    jest
      .spyOn(internals, "transformToOpportunity")
      .mockReturnValue({ ...row, eligibility, validation_status: "valid" });
    const result = await service.backfillIncompleteOpportunities(1, true);
    expect(selection.is).toHaveBeenCalledWith(
      "eligibility->>rules_complete",
      null,
    );
    expect(update).toHaveBeenCalledWith({
      eligibility,
      updated_at: expect.any(String),
    });
    expect(result.updated).toBe(1);
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  describe("getSettings", () => {
    it("should return defaults when Supabase not configured", async () => {
      const settings = await service.getSettings();
      expect(settings).toEqual({
        auto_run_enabled: false,
        cron_schedule: "0 0 * * *",
        data_retention_days: null,
        recheck_after_days: 3,
      });
    });
  });

  describe("opportunity image storage", () => {
    it("reuses one content-addressed object when the same image is scraped twice", async () => {
      const image = Buffer.from("same-image");
      jest.spyOn(axios, "get").mockResolvedValue({
        data: image,
        headers: { "content-type": "image/jpeg" },
      });

      const upload = jest.fn().mockResolvedValue({ error: null });
      const exists = jest
        .fn()
        .mockResolvedValueOnce({ data: false, error: null })
        .mockResolvedValueOnce({ data: true, error: null });
      const getPublicUrl = jest.fn((path: string) => ({
        data: { publicUrl: `https://cdn.example.com/${path}` },
      }));
      const bucket = { exists, upload, getPublicUrl };

      (service as any).supabase = {
        storage: {
          listBuckets: jest.fn().mockResolvedValue({
            data: [{ name: "opportunities_images" }],
          }),
          createBucket: jest.fn(),
          from: jest.fn().mockReturnValue(bucket),
        },
      };

      const first = await (service as any).proxyImageToStorage(
        "https://source.example.com/first.jpg",
      );
      const second = await (service as any).proxyImageToStorage(
        "https://mirror.example.com/copy.jpg",
      );

      const expectedPath =
        "sha256/fc/c6/fcc6824d4f99b1b5b6011e00c9b3db91555e6d2d8aab66693bc3a324c437bc6c.jpg";
      expect(first).toBe(`https://cdn.example.com/${expectedPath}`);
      expect(second).toBe(first);
      expect(exists).toHaveBeenNthCalledWith(1, expectedPath);
      expect(exists).toHaveBeenNthCalledWith(2, expectedPath);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledWith(expectedPath, image, {
        contentType: "image/jpeg",
        upsert: false,
        cacheControl: "31536000",
      });
    });

    it("uses the stored object when another worker wins the upload race", async () => {
      jest.spyOn(axios, "get").mockResolvedValue({
        data: Buffer.from("same-image"),
        headers: { "content-type": "image/jpeg" },
      });

      const bucket = {
        exists: jest.fn().mockResolvedValue({ data: false, error: null }),
        upload: jest.fn().mockResolvedValue({
          error: {
            error: "Duplicate",
            message: "The resource already exists",
            statusCode: "409",
          },
        }),
        getPublicUrl: jest.fn((path: string) => ({
          data: { publicUrl: `https://cdn.example.com/${path}` },
        })),
      };
      (service as any).supabase = {
        storage: {
          listBuckets: jest.fn().mockResolvedValue({
            data: [{ name: "opportunities_images" }],
          }),
          createBucket: jest.fn(),
          from: jest.fn().mockReturnValue(bucket),
        },
      };

      expect(
        (service as any).isStorageDuplicateError({
          error: "Duplicate",
          message: "The resource already exists",
          statusCode: "409",
        }),
      ).toBe(true);

      const result = await (service as any).proxyImageToStorage(
        "https://source.example.com/image.jpg",
      );

      expect(result).toBe(
        "https://cdn.example.com/sha256/fc/c6/fcc6824d4f99b1b5b6011e00c9b3db91555e6d2d8aab66693bc3a324c437bc6c.jpg",
      );
    });
  });

  describe("runScraper", () => {
    it("reports unavailable storage without returning simulated results", async () => {
      await expect(
        service.runScraper({ allSources: true }),
      ).resolves.toMatchObject({ success: false });
    });

    it("records an empty run without re-enabling sources or performing retention", async () => {
      const internal = service as any;
      jest.spyOn(internal, "startJobLog").mockResolvedValue("job-1");
      jest.spyOn(internal, "resolveSources").mockResolvedValue([]);
      const eq = jest.fn().mockResolvedValue({ error: null });
      const update = jest.fn().mockReturnValue({ eq });
      internal.supabase = { from: jest.fn().mockReturnValue({ update }) };
      const retention = jest.spyOn(internal, "enforceRetentionPolicy");
      await expect(
        internal.executeScraperRun({ allSources: true }),
      ).resolves.toMatchObject({
        jobId: "job-1",
        success: true,
        sourcesScraped: 0,
        skipReason: expect.any(String),
      });
      expect(internal.supabase.from.mock.calls).toEqual([["scrape_logs"]]);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "completed",
          urls_saved: 0,
          warnings: [expect.anything()],
        }),
      );
      expect(retention).not.toHaveBeenCalled();
    });
  });

  describe("crawl persistence", () => {
    it("persists each completed source before crawling the next source", async () => {
      const internal = service as any;
      internal.fetchListHTML = jest.fn().mockResolvedValue("<html></html>");
      internal.extractItemsFromList = jest.fn((_html, source) => [
        {
          title: `${source.name} scholarship`,
          source: source.name,
          sourceUrl: `${source.url}/opportunity`,
        },
      ]);
      internal.enrichItems = jest.fn(async (items) => items);
      internal.delay = jest.fn().mockResolvedValue(undefined);
      internal.updateSourceStatus = jest.fn().mockResolvedValue(undefined);
      internal.scrapedUrlIndexRepository = {
        recordDiscovered: jest.fn().mockResolvedValue(undefined),
      };
      internal.persistOpportunities = jest.fn(async (items) => ({
        saved: items.length,
        published: items.length,
        needsReview: 0,
        withDeadline: 0,
        withImage: 0,
        withOrganization: 0,
        withDirectApplyLink: 0,
        duplicateImagesStripped: 0,
        missingFieldCounts: {},
      }));

      const result = await internal.crawlSources(
        [
          { id: 1, name: "Source A", url: "https://a.example", config: {} },
          { id: 2, name: "Source B", url: "https://b.example", config: {} },
        ],
        1,
        "job-1",
      );

      expect(internal.persistOpportunities).toHaveBeenCalledTimes(2);
      expect(internal.persistOpportunities.mock.calls[0][0]).toEqual([
        expect.objectContaining({ source: "Source A" }),
      ]);
      expect(internal.persistOpportunities.mock.calls[1][0]).toEqual([
        expect.objectContaining({ source: "Source B" }),
      ]);
      expect(result.outcome).toMatchObject({ saved: 2, published: 2 });
    });
  });

  describe("parseAmount", () => {
    it("should parse USD amount", () => {
      const result = (service as any).parseAmount("$5000");
      expect(result.stipend).toBe(5000);
      expect(result.currency).toBe("USD");
    });

    it("should parse EUR amount", () => {
      const result = (service as any).parseAmount("€3000");
      expect(result.stipend).toBe(3000);
      expect(result.currency).toBe("EUR");
    });

    it("should parse GBP amount", () => {
      const result = (service as any).parseAmount("£2500");
      expect(result.stipend).toBe(2500);
      expect(result.currency).toBe("GBP");
    });

    it("should return null for invalid amount", () => {
      const result = (service as any).parseAmount("no amount here");
      expect(result.stipend).toBeNull();
      expect(result.currency).toBe("USD");
    });

    it("should return null for null input", () => {
      const result = (service as any).parseAmount(null);
      expect(result.stipend).toBeNull();
      expect(result.currency).toBe("USD");
    });
  });

  describe("parseDate", () => {
    it("should parse valid ISO date", () => {
      const result = (service as any).parseDate("2025-06-15");
      expect(result).toBe("2025-06-15");
    });

    it("should return null for invalid date", () => {
      const result = (service as any).parseDate("not-a-date");
      expect(result).toBeNull();
    });

    it("should return null for null input", () => {
      const result = (service as any).parseDate(null);
      expect(result).toBeNull();
    });
  });

  describe("cleanText", () => {
    it("should clean and truncate text", () => {
      const result = (service as any).cleanText("  Hello   World  ");
      expect(result).toBe("Hello World");
    });

    it("should truncate to 500 chars", () => {
      const longText = "a".repeat(600);
      const result = (service as any).cleanText(longText);
      expect(result.length).toBe(500);
    });

    it("should handle null/undefined", () => {
      const result = (service as any).cleanText(null);
      expect(result).toBe("");
    });
  });

  describe("inferOrganizerName", () => {
    const infer = (item: Record<string, unknown>) =>
      (service as any).inferOrganizerName(item);

    it("keeps a genuinely extracted organiser", () => {
      expect(
        infer({
          title: "IMF Research Analyst Program 2026",
          eligibility: { organization: "International Monetary Fund (IMF)" },
        }),
      ).toBe("International Monetary Fund (IMF)");
    });

    it("never infers an organiser from the title itself", () => {
      // The old non-greedy title-lead match returned "Fully" here.
      expect(
        infer({
          title: "Fully Funded Masters Scholarship in Canada",
          eligibility: {},
        }),
      ).toBeNull();
      expect(
        infer({
          title: "PremiumTrust Bank Graduate Trainee Program 2026",
          eligibility: {},
        }),
      ).toBeNull();
      expect(infer({ title: "2027 RAVE Scholarship in Germany" })).toBeNull();
    });

    it("rejects an extracted organiser that only echoes the title", () => {
      expect(
        infer({
          title: "Mastercard Foundation Scholarship Program at Pretoria 2026",
          eligibility: { organization: "Mastercard Foundation" },
        }),
      ).toBeNull();
    });

    it("rejects aggregator brands before they are substituted away", () => {
      // scrubPublicText rewrites these to "the official organizer", so the
      // guard has to see the raw value or it can never match.
      expect(
        infer({
          title: "Some Scholarship 2026",
          eligibility: { organization: "Opportunities Circle" },
        }),
      ).toBeNull();
      expect(
        infer({
          title: "Some Scholarship 2026",
          eligibility: { organization: "Scholars4Dev" },
        }),
      ).toBeNull();
    });

    it("rejects generic organiser filler", () => {
      for (const filler of [
        "the official organizer",
        "The Official Organiser",
        "Program Organizer",
        "organizer",
      ]) {
        expect(
          infer({
            title: "Some Scholarship 2026",
            eligibility: { organization: filler },
          }),
        ).toBeNull();
      }
    });
  });

  describe("public opportunity cleanup", () => {
    it("unwraps AddToAny share links to the actual source opportunity", () => {
      const addToAnyUrl = new URL("https://www.addtoany.com/add_to/x");
      addToAnyUrl.searchParams.set(
        "linkurl",
        "https://opportunitypool.org/example-fellowship/",
      );
      addToAnyUrl.searchParams.set("linkname", "Example Fellowship");

      const destination = "https://opportunitypool.org/example-fellowship/";
      const record = (service as any).transformToOpportunity(
        {
          title: "Example Fellowship 2027",
          apply_url: addToAnyUrl.toString(),
          source_url: addToAnyUrl.toString(),
          description:
            "A fellowship with a year of mentorship, funding, professional development, and practical experience for early-career leaders.",
          summary:
            "A funded fellowship offering mentorship, professional development, and practical experience for early-career leaders worldwide.",
          requirements: ["Bachelor's degree"],
          benefits: ["Funding", "Mentorship"],
          application_process: ["Complete the online application"],
          deadline: "March 5, 2027",
          eligibility: { organization: "Example Foundation" },
          source: "Opportunity Pool",
        },
        null,
      );

      expect(record.apply_url).toBe(destination);
      expect(record.source_url).toBe(destination);
      expect(record.canonical_url).toBe(
        "https://opportunitypool.org/example-fellowship",
      );
    });

    it("removes scraper source artifacts from transformed opportunities", () => {
      const transformed = (service as any).transformToOpportunity(
        {
          title:
            "The Bridge Fully funded Leadership Residential Bootcamp 2026 (Nationwide for Nigerian Students)",
          apply_url:
            "https://jobs.smartyacad.com/the-bridge-leadership-residential-bootcamp-2026/",
          direct_apply_url: "https://thebridgeleadership.org/apply",
          description:
            "The Bridge Fully funded Leadership Residential Bootcamp 2026 By Admin On May 19, 2026 Applications are now open for The Bridge Program Fellowship 2026, a fully funded leadership accelerator programme designed for high potential young Nigerians interested in leadership, innovation, policy.",
          requirements: [
            "Review the official dixcoverhubx bootcamp page for final eligibility rules before applying.",
            "Open to young Nigerians interested in leadership, innovation, and policy.",
          ],
          benefits: [
            "Scholarships access through dixcoverhubx bootcamp.",
            "Fully funded residential leadership bootcamp.",
          ],
          application_process: ["Online application"],
          deadline: "2026-05-18",
          location: "Nigeria",
          source: "DixcoverHubX Bootcamp",
          source_url: "https://jobs.smartyacad.com/category/bootcamp/",
        },
        "job-123",
      );

      const publicText = [
        transformed.title,
        transformed.summary,
        transformed.organization,
        transformed.description,
        ...(transformed.tags as string[]),
        ...(transformed.metadata.requirements as string[]),
        ...(transformed.metadata.benefits as string[]),
      ].join(" ");

      expect(publicText).not.toMatch(
        /dixcoverhubx|smartyacad|by admin|scraped/i,
      );
      // Organiser is null, not "The Bridge": that value only ever came from
      // slicing the title at "Fully funded", and a title slice is no longer
      // accepted as an organiser. Null routes the row to re-enrichment.
      expect(transformed.organization).toBeNull();
      expect(transformed.tags).not.toContain("Scraped");
      expect(transformed.metadata.requirements).toContain(
        "Open to young Nigerians interested in leadership, innovation, and policy.",
      );
      expect(transformed.metadata.requirements).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/dixcoverhubx/i)]),
      );
    });
  });

  describe("resolveUrl", () => {
    it("should resolve relative paths against source URLs", () => {
      const result = (service as any).resolveUrl(
        "/scholarships/example",
        "https://opportunitiescircle.com/scholarships/",
      );

      expect(result).toBe(
        "https://opportunitiescircle.com/scholarships/example",
      );
    });

    it("should preserve absolute URLs", () => {
      const result = (service as any).resolveUrl(
        "https://provider.example/apply",
        "https://opportunitiescircle.com/scholarships/",
      );

      expect(result).toBe("https://provider.example/apply");
    });
  });

  describe("extractApplyLink", () => {
    // The aggregator we're scraping; a real apply link points OFF this host.
    const sourceHost = "jobs.smartyacad.com";
    const baseUrl = "https://jobs.smartyacad.com/rhodes-scholarship/";

    it("does not pick an external listing/taxonomy page as the apply link", () => {
      const html = `
        <html><body>
          <a href="https://opportunitiesforafricans.com/category/botswana/" class="apply-button">Apply Now</a>
        </body></html>`;
      const result = (service as any).extractApplyLink(
        html,
        sourceHost,
        baseUrl,
      );
      // A /category/ page lists many opportunities — it is never one item's
      // application URL, even when it is external and the text says "Apply".
      expect(result).toBeNull();
    });

    it("rejects an external /tag/ and /page/ listing too", () => {
      for (const path of ["/tag/scholarships/", "/opportunities/page/2/"]) {
        const html = `<a href="https://example.org${path}" class="apply-button">Apply Now</a>`;
        expect(
          (service as any).extractApplyLink(html, sourceHost, baseUrl),
        ).toBeNull();
      }
    });

    it("still returns a genuine external application URL", () => {
      const html = `
        <html><body>
          <a href="https://rhodeshouse.ox.ac.uk/apply/" class="apply-button">Apply Now</a>
        </body></html>`;
      const result = (service as any).extractApplyLink(
        html,
        sourceHost,
        baseUrl,
      );
      expect(result).toBe("https://rhodeshouse.ox.ac.uk/apply/");
    });
  });

  describe("categorize", () => {
    it("should categorize computer science opportunities", () => {
      const result = categorizeOpportunityTitle(
        "Software Engineering Scholarship",
      );
      expect(result).toBe("Computer Science");
    });

    it("should categorize business opportunities", () => {
      const result = categorizeOpportunityTitle("MBA Fellowship Program");
      expect(result).toBe("Business");
    });

    it("should return null for unknown categories so the caller derives a label", () => {
      const result = categorizeOpportunityTitle("Random Opportunity");
      expect(result).toBeNull();
    });

    it("should map canonical categories to display labels", () => {
      expect((service as any).displayCategoryFor("scholarships")).toBe(
        "Scholarships",
      );
      expect((service as any).displayCategoryFor("unknown_thing")).toBe(
        "General",
      );
    });
  });

  describe("anti-generic guards", () => {
    it("normalizeSummary returns empty string when no real content exists", () => {
      const result = (service as any).normalizeSummary("", "", "");
      expect(result).toBe("");
    });

    it("normalizeSummary never emits placeholder copy", () => {
      const result = (service as any).normalizeSummary(null, null, "");
      expect(result).not.toMatch(/being verified by Edutu/i);
    });

    it("inferOrganizerName returns null instead of a generic default", () => {
      const result = (service as any).inferOrganizerName({
        title: "",
        apply_url: "https://example.com",
        source: "",
        source_url: "https://example.com",
      });
      expect(result).toBeNull();
    });

    it("inferType detects non-scholarship opportunity types", () => {
      expect((service as any).inferType("Software Internship 2026")).toBe(
        "internship",
      );
      expect((service as any).inferType("Research Fellowship")).toBe(
        "fellowship",
      );
      // "grant" is not in the opportunities_type_check constraint — grants
      // map to scholarship (canonical_category keeps the precise class).
      expect((service as any).inferType("Innovation Grant for Startups")).toBe(
        "scholarship",
      );
      expect((service as any).inferType("Fully Funded Scholarship")).toBe(
        "scholarship",
      );
      expect(
        (service as any).inferType("Leadership Training Conference 2026"),
      ).toBe("course");
      expect((service as any).inferType("Data Science Bootcamp")).toBe(
        "bootcamp",
      );
      // Every inferType output must satisfy the DB constraint.
      for (const sample of [
        "Innovation Grant",
        "Tech Workshop",
        "Annual Summit",
        "Random Opportunity",
      ]) {
        expect(
          (service as any).toAllowedType((service as any).inferType(sample)),
        ).toBe((service as any).inferType(sample));
      }
    });
  });

  describe("unique meta images", () => {
    it("rejects an image already claimed by a different opportunity in the run", async () => {
      const banner = "https://cdn.example.com/site-default-banner.jpg";

      const first = await (service as any).claimUniqueImage(
        [banner],
        "https://source.example.com/post-a",
      );
      const second = await (service as any).claimUniqueImage(
        [banner, "https://cdn.example.com/post-b-hero.jpg"],
        "https://source.example.com/post-b",
      );
      const third = await (service as any).claimUniqueImage(
        [banner],
        "https://source.example.com/post-c",
      );

      expect(first).toBe(banner);
      // Second item skips the shared banner and keeps its own article image.
      expect(second).toBe("https://cdn.example.com/post-b-hero.jpg");
      // No unique candidate left → no image (UI renders a category tile).
      expect(third).toBeNull();
    });

    it("lets the same opportunity re-claim its own image on retry", async () => {
      const image = "https://cdn.example.com/unique-hero.jpg";
      const applyUrl = "https://source.example.com/post-a";

      const first = await (service as any).claimUniqueImage([image], applyUrl);
      const retry = await (service as any).claimUniqueImage([image], applyUrl);

      expect(first).toBe(image);
      expect(retry).toBe(image);
    });

    it("does not adopt recommendation thumbnails or advertisements when an article has no image", () => {
      const html = `<main class="pw">
        <section class="box content"><h2>Chevron internship details</h2>
          <div class="icad-slot"><a href="https://advertiser.example"><img src="/advert.png"></a></div>
        </section>
        <section class="box fund"><h2>Fully funded abroad</h2>
          <a href="/tongji-scholarship"><img src="/tongji.png"></a>
        </section>
      </main>`;
      expect(
        (service as any).extractImageCandidatesFromHTML(
          html,
          "https://www.icanstudent.com/chevron-internship",
        ),
      ).toEqual([]);
    });

    it("keeps an actual article image while excluding images linked to other posts", () => {
      const html = `<main><section class="content"><img src="/chevron.jpg"></section>
        <a href="/unrelated-scholarship"><img src="/other.jpg"></a></main>`;
      expect(
        (service as any).extractImageCandidatesFromHTML(
          html,
          "https://source.example.com/chevron",
        ),
      ).toEqual(["https://source.example.com/chevron.jpg"]);
    });

    it("extractImageCandidatesFromHTML returns og:image first, then article images", () => {
      const html = `
        <html><head>
          <meta property="og:image" content="https://cdn.example.com/og.jpg" />
        </head><body>
          <article><img src="/uploads/inline-1.jpg" /><img src="/uploads/inline-2.jpg" /></article>
        </body></html>`;

      const candidates = (service as any).extractImageCandidatesFromHTML(
        html,
        "https://source.example.com/post",
      );

      expect(candidates[0]).toBe("https://cdn.example.com/og.jpg");
      expect(candidates).toContain(
        "https://source.example.com/uploads/inline-1.jpg",
      );
    });
  });

  describe("clean output contract", () => {
    const nextYear = new Date().getUTCFullYear() + 1;

    it("parses messy scraped deadline fragments into exact ISO dates", () => {
      const parse = (value: string) =>
        (service as any).parseDeadlineDate(value);

      expect(parse(`Deadline: 15th March ${nextYear} at 11:59 PM GMT`)).toBe(
        `${nextYear}-03-15`,
      );
      expect(parse(`March 5, ${nextYear}`)).toBe(`${nextYear}-03-05`);
      expect(parse(`${nextYear}-11-30`)).toBe(`${nextYear}-11-30`);
      expect(parse(`Applications close on 28/02/${nextYear}`)).toBe(
        `${nextYear}-02-28`,
      );
    });

    it("infers the next occurrence when the year is omitted", () => {
      const result = (service as any).parseDeadlineDate("December 1");
      expect(result).toMatch(/^\d{4}-12-01$/);
      expect(new Date(result).getTime()).toBeGreaterThan(
        Date.now() - 24 * 3600 * 1000,
      );
    });

    it("returns null for rolling deadlines, junk, and implausible dates", () => {
      const parse = (value: string) =>
        (service as any).parseDeadlineDate(value);

      expect(parse("Rolling basis")).toBeNull();
      expect(parse("open until filled")).toBeNull();
      expect(parse("contact the office for details")).toBeNull();
      // Stale/misparsed: years in the past or absurdly far ahead.
      expect(parse("January 10, 2020")).toBeNull();
      expect(parse("March 1, 2085")).toBeNull();
      // Invalid calendar date must not roll over into a real one.
      expect(parse(`February 31, ${nextYear}`)).toBeNull();
    });

    it("strips CTA junk and aggregator branding from titles", () => {
      const clean = (value: string) => cleanOpportunityTitle(value);

      expect(
        clean(
          "Apply Now: Mastercard Foundation Scholarship 2026 – Deadline March 5",
        ),
      ).toBe("Mastercard Foundation Scholarship 2026");
      expect(clean("XYZ Global Fellowship | Opportunities Circle")).toBe(
        "XYZ Global Fellowship",
      );
      expect(clean("UN Youth Programme - Apply Now")).toBe(
        "UN Youth Programme",
      );
      expect(clean("  Chevening   Scholarship  ")).toBe(
        "Chevening Scholarship",
      );
    });

    it("replaces navigation titles with the actual article heading", () => {
      const title = extractOpportunityPageTitle(
        `<html><head><title>Browse Internships | Scholars World</title></head>
          <body><nav>Browse Internships</nav><article>
            <h1>Browse Internships</h1>
            <h2 class="entry-title">FCMB Technology Graduate Trainee Program 2026</h2>
          </article></body></html>`,
      );

      expect(isGenericOpportunityTitle("Browse Internships")).toBe(true);
      expect(isGenericOpportunityTitle("Browse All Opportunities")).toBe(true);
      expect(isGenericOpportunityTitle("Find Scholarships")).toBe(true);
      expect(title).toBe("FCMB Technology Graduate Trainee Program 2026");
      expect(isGenericOpportunityTitle(title)).toBe(false);
      expect(
        selectOpportunityTitle("Latest Fellowships", "Browse Internships", ""),
      ).toBe("Browse Internships");
    });

    it("holds records with already-passed deadlines out of the live feed", () => {
      const item = {
        title: "Complete Fellowship With Every Field Present",
        apply_url: "https://source.example.com/post",
        direct_apply_url: "https://organizer.example.com/apply",
        image_url: "https://cdn.example.com/hero.jpg",
        summary:
          "A fully documented fellowship offering mentorship, funding, and a global cohort experience for early-career professionals across multiple regions.",
        description:
          "This fellowship provides a comprehensive programme including a living stipend, dedicated mentorship, and structured training. Applicants join a global cohort and complete a capstone project with placement support after graduation. The programme runs for twelve months and includes travel support for two in-person residencies.",
        requirements: ["Bachelor's degree", "Two references"],
        benefits: ["Stipend", "Mentorship"],
        application_process: ["Online form", "Interview"],
        deadline: "January 10, 2024",
        eligibility: { organization: "Global Fellowship Institute" },
        source: "Test Source",
        source_url: "https://source.example.com",
      };

      const record = (service as any).transformToOpportunity(item, null);
      // Unparseable-past deadline → no close_date, but the record itself is
      // complete, so it publishes with no deadline rather than a wrong one.
      expect(record.close_date).toBeNull();

      const futureRecord = (service as any).transformToOpportunity(
        { ...item, deadline: `March 5, ${nextYear}` },
        null,
      );
      expect(futureRecord.close_date).toBe(`${nextYear}-03-05`);
      expect(futureRecord.status).toBe("active");
    });

    it("keeps generic opportunity-directory pages out of the learner feed", () => {
      const record = (service as any).transformToOpportunity(
        {
          title: "Browse All Opportunities",
          apply_url:
            "https://scholarsworld.ng/find-scholarships-on-scholars-worldng/",
          direct_apply_url:
            "https://scholarsworld.ng/find-scholarships-on-scholars-worldng/",
          image_url: "https://scholarsworld.ng/directory.jpg",
          summary:
            "Browse All Opportunities is a comprehensive scholarship finder tool that helps students explore scholarships by study level, country, or field of interest.",
          description:
            "This platform offers a user-friendly scholarship finder that allows students to filter opportunities based on their level of study, preferred country, or academic field. It encourages users to start with what matters most to them and provides popular pathways to explore scholarships. The tool emphasizes verifying scholarship details at the official provider's website before applying.",
          requirements: ["Choose a study level"],
          benefits: ["Explore scholarships"],
          application_process: ["Search the directory"],
          deadline: "January 4, 2027",
          location: ".origin);",
          source: "Scholars World",
          source_url:
            "https://scholarsworld.ng/find-scholarships-on-scholars-worldng/",
        },
        null,
      );

      expect(record.metadata.has_core_content).toBe(false);
      expect(record.validation_status).toBe("needs_review");
      expect(record.status).toBe("pending_review");
    });

    it("holds a record with prose that contradicts its deadline for review", () => {
      const item = {
        title: "Complete Fellowship With Every Field Present",
        apply_url: "https://source.example.com/post",
        direct_apply_url: "https://organizer.example.com/apply",
        image_url: "https://cdn.example.com/hero.jpg",
        summary:
          "A fully documented fellowship offering mentorship, funding, and a global cohort experience for early-career professionals across multiple regions.",
        description:
          "This fellowship provides a comprehensive programme including a living stipend, dedicated mentorship, and structured training. Applicants join a global cohort and complete a capstone project with placement support after graduation. The application deadline is September 18, 2026.",
        requirements: ["Bachelor's degree", "Two references"],
        benefits: ["Stipend", "Mentorship"],
        application_process: ["Online form", "Interview"],
        deadline: "October 15, 2026",
        eligibility: { organization: "Global Fellowship Institute" },
        source: "Test Source",
        source_url: "https://source.example.com",
      };

      const record = (service as any).transformToOpportunity(item, null);

      expect(record.description).not.toContain("September 18, 2026");
      expect(record.close_date).toBe("2026-10-15");
      expect(record.validation_status).toBe("needs_review");
      expect(record.metadata.deadline_needs_review).toBe(true);
    });
  });
  describe("article identity and pagination regressions", () => {
    function prepare() {
      const internal = service as any;
      internal.fetchListHTML = jest.fn().mockResolvedValue("<html></html>");
      internal.delay = jest.fn().mockResolvedValue(undefined);
      internal.updateSourceStatus = jest.fn().mockResolvedValue(undefined);
      internal.scrapedUrlIndexRepository = {
        recordDiscovered: jest.fn().mockResolvedValue(undefined),
      };
      internal.enrichItems = jest.fn(async (items) => items);
      internal.persistOpportunities = jest.fn(async (items) => ({
        saved: items.length,
        published: 0,
        needsReview: items.length,
        withDeadline: 0,
        withImage: 0,
        withOrganization: 0,
        withDirectApplyLink: 0,
        duplicateImagesStripped: 0,
        missingFieldCounts: {},
      }));
      return internal;
    }
    it("processes the last listing page before stopping", async () => {
      const internal = prepare();
      internal.hasNextPage = jest
        .fn()
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false);
      internal.extractItemsFromList = jest
        .fn()
        .mockReturnValueOnce([
          {
            title: "First Fellowship",
            apply_url: "https://source.example/first",
          },
        ])
        .mockReturnValueOnce([
          {
            title: "Last Fellowship",
            apply_url: "https://source.example/last",
          },
        ]);
      const result = await internal.crawlSources(
        [
          {
            id: 1,
            name: "Source",
            url: "https://source.example/category",
            config: {},
          },
        ],
        5,
        "job",
      );
      expect(internal.fetchListHTML).toHaveBeenCalledTimes(2);
      expect(result.results.map((item) => item.title)).toEqual([
        "First Fellowship",
        "Last Fellowship",
      ]);
    });
    it("enriches an article shared by two categories only once", async () => {
      const internal = prepare();
      internal.hasNextPage = jest.fn().mockReturnValue(false);
      internal.extractItemsFromList = jest.fn().mockReturnValue([
        {
          title: "Shared Fellowship",
          apply_url: "https://source.example/fellowship",
        },
      ]);
      const result = await internal.crawlSources(
        [
          { id: 1, name: "A", url: "https://source.example/a", config: {} },
          { id: 2, name: "B", url: "https://source.example/b", config: {} },
        ],
        1,
        "job",
      );
      expect(result.results).toHaveLength(1);
      expect(result.sourceResults[1].itemsSkipped).toBe(1);
    });
    it("uses article identity for different programs sharing one application portal", () => {
      const base = {
        title: "Example Fellowship",
        source: "Source",
        source_url: "https://source.example/category",
        direct_apply_url: "https://official.example/apply",
      };
      const first = (service as any).transformToOpportunity(
        { ...base, apply_url: "https://source.example/one" },
        "job",
      );
      const second = (service as any).transformToOpportunity(
        { ...base, apply_url: "https://source.example/two" },
        "job",
      );
      expect(first.canonical_url).not.toBe(second.canonical_url);
      expect(first.application_url).toBe(second.application_url);
    });
    it("does not guess an application year from the program edition", () => {
      expect(
        (service as any).extractDeadline("Deadline: October 30"),
      ).toBeNull();
      expect(
        (service as any).extractDeadline("Posted October 8, 2026"),
      ).toBeNull();
    });
  });
});
