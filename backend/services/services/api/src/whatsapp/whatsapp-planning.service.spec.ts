import { ForbiddenException } from "@nestjs/common";
import type { GoalsService } from "../goals/goals.service";
import type { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import type { RoadmapsService } from "../roadmaps/roadmaps.service";
import { WhatsAppPlanningService } from "./whatsapp-planning.service";

describe("WhatsApp learner planning", () => {
  const user = "linked-user";
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const roadmap = { id, title: "Scholarship preparation" };
  let goals: { create: jest.Mock; update: jest.Mock; findAllByUser: jest.Mock };
  let roadmaps: {
    findAll: jest.Mock;
    findPublishedById: jest.Mock;
    getUserEnrollments: jest.Mock;
    adopt: jest.Mock;
    updateProgress: jest.Mock;
  };
  let access: { assertAccess: jest.Mock };
  let planning: WhatsAppPlanningService;

  beforeEach(() => {
    goals = {
      create: jest.fn().mockResolvedValue({ id, title: "Finish essay" }),
      update: jest
        .fn()
        .mockResolvedValue({ id, title: "Finish essay", progress: 50 }),
      findAllByUser: jest.fn().mockResolvedValue([]),
    };
    roadmaps = {
      findAll: jest.fn().mockResolvedValue([roadmap]),
      findPublishedById: jest.fn().mockResolvedValue(roadmap),
      getUserEnrollments: jest.fn().mockResolvedValue([]),
      adopt: jest.fn(),
      updateProgress: jest.fn().mockResolvedValue({ progress: 100 }),
    };
    access = { assertAccess: jest.fn() };
    planning = new WhatsAppPlanningService(
      goals as unknown as GoalsService,
      roadmaps as unknown as RoadmapsService,
      access as unknown as WebPaidToolsGuard,
    );
  });

  it("creates and updates goals using the linked owner and checks progress before updating", async () => {
    await planning.reply("GOAL ADD Finish essay", user);
    expect(goals.create).toHaveBeenCalledWith(user, { title: "Finish essay" });
    await planning.reply("GOAL PROGRESS " + id + " 101", user);
    expect(goals.update).not.toHaveBeenCalled();
    const reply = await planning.reply("GOAL PROGRESS " + id + " 50%", user);
    expect(goals.update).toHaveBeenCalledWith(user, id, { progress: 50 });
    expect(reply?.text).toContain("50%");
  });

  it("uses the canonical module policy before calling Edutu services", async () => {
    access.assertAccess.mockRejectedValueOnce(new ForbiddenException());
    await expect(planning.reply("GOALS", user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(access.assertAccess).toHaveBeenCalledWith(user, "/goals");
    expect(goals.findAllByUser).not.toHaveBeenCalled();
  });

  it("browses published roadmaps, adopts once, and checks owned steps before updating", async () => {
    const result = await planning.reply("ROADMAPS scholarship", user);
    expect(roadmaps.findAll).toHaveBeenCalledWith({
      search: "scholarship",
      limit: 5,
    });
    expect(result?.text).toContain("ADOPT " + id);
    await planning.reply("ADOPT " + id, user);
    expect(roadmaps.findPublishedById).toHaveBeenCalledWith(id);
    expect(roadmaps.adopt).toHaveBeenCalledWith(user, id, {
      calendarSyncEnabled: false,
    });

    await planning.reply("DONE " + id + " essay", user);
    expect(roadmaps.updateProgress).not.toHaveBeenCalled();
    roadmaps.getUserEnrollments.mockResolvedValue([
      {
        roadmap,
        enrollment: {
          adopted_plan: {
            steps: [{ id: "essay draft", title: "Draft essay" }],
          },
        },
      },
    ]);
    await planning.reply("ADOPT " + id, user);
    expect(roadmaps.adopt).toHaveBeenCalledTimes(1);
    const steps = await planning.reply("STEPS " + id, user);
    expect(steps?.text).toContain("DONE " + id + " essay%20draft");
    await planning.reply("DONE " + id + " essay%20draft", user);
    expect(roadmaps.updateProgress).toHaveBeenCalledWith(
      user,
      id,
      "essay draft",
      true,
    );
  });
});
