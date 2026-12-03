import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { CreateGoalSchema } from "../goals/dto/create-goal.dto";
import { GoalsService } from "../goals/goals.service";
import { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import { RoadmapsService } from "../roadmaps/roadmaps.service";
import type { WhatsAppReply } from "./whatsapp-meta";

const UUID = z.string().uuid();
const goalCommand = /^(?:goals|my goals|goal add\s+.+|goal progress\s+.+)$/i;
const roadmapCommand =
  /^(?:my roadmaps|roadmaps(?:\s+.+)?|adopt\s+.+|steps\s+.+|done\s+.+)$/i;
const adoptedSteps = z.array(z.object({ id: z.string(), title: z.string() }));
const LIST_LIMIT = 5;

@Injectable()
export class WhatsAppPlanningService {
  constructor(
    private readonly goals: GoalsService,
    private readonly roadmaps: RoadmapsService,
    private readonly access: WebPaidToolsGuard,
  ) {}

  recognizes(text: string) {
    return goalCommand.test(text) || roadmapCommand.test(text);
  }

  async reply(text: string, userId: string): Promise<WhatsAppReply | null> {
    if (goalCommand.test(text)) {
      await this.access.assertAccess(userId, "/goals");
      return this.goalReply(text, userId);
    }
    if (roadmapCommand.test(text)) {
      await this.access.assertAccess(userId, "/roadmaps/my-enrollments");
      return this.roadmapReply(text, userId);
    }
    return null;
  }

  private async goalReply(
    text: string,
    userId: string,
  ): Promise<WhatsAppReply> {
    if (/^(?:my )?goals$/i.test(text)) {
      const goals = (await this.goals.findAllByUser(userId))
        .filter((goal) => goal.status !== "archived")
        .slice(0, LIST_LIMIT);
      const list = goals.map(
        (goal) => `${goal.title} · ${goal.progress ?? 0}%\nID ${goal.id}`,
      );
      return {
        text: [
          ...list,
          goals.length
            ? "To update a goal, send GOAL PROGRESS followed by its ID and a percentage from 0 to 100."
            : "No goals yet. Send GOAL ADD followed by the goal you want to save.",
        ].join("\n\n"),
      };
    }

    const add = /^goal add\s+(.+)$/i.exec(text);
    if (add) {
      const input = CreateGoalSchema.safeParse({ title: add[1] });
      if (!input.success)
        return {
          text: "Send GOAL ADD followed by a title up to 150 characters.",
        };
      const goal = await this.goals.create(userId, input.data);
      return { text: `Added your goal “${goal.title}”.\nID ${goal.id}` };
    }

    const progress = /^goal progress\s+(\S+)\s+(\d{1,3})%?$/i.exec(text);
    if (
      !progress ||
      !UUID.safeParse(progress[1]).success ||
      Number(progress[2]) > 100
    ) {
      return {
        text: "Send GOAL PROGRESS followed by the goal ID and a percentage from 0 to 100. Reply GOALS to see your IDs.",
      };
    }
    const goal = await this.goals.update(userId, progress[1], {
      progress: Number(progress[2]),
    });
    return { text: `“${goal.title}” is now ${goal.progress}% complete.` };
  }

  private async roadmapReply(
    text: string,
    userId: string,
  ): Promise<WhatsAppReply> {
    if (/^my roadmaps$/i.test(text)) {
      const plans = (await this.roadmaps.getUserEnrollments(userId)).slice(
        0,
        LIST_LIMIT,
      );
      return {
        text: plans.length
          ? plans
              .map(
                ({ roadmap, enrollment }) =>
                  `${roadmap.title} · ${enrollment.progress ?? 0}%\nSend STEPS ${roadmap.id}`,
              )
              .join("\n\n")
          : "You have no roadmaps yet. Reply ROADMAPS to browse.",
      };
    }

    const browse = /^roadmaps(?:\s+(.+))?$/i.exec(text);
    if (browse) {
      const roadmaps = await this.roadmaps.findAll({
        search: browse[1]?.trim().slice(0, 100),
        limit: LIST_LIMIT,
      });
      return {
        text: roadmaps.length
          ? roadmaps
              .map((roadmap) => `${roadmap.title}\nSend ADOPT ${roadmap.id}`)
              .join("\n\n")
          : "No roadmaps match that search. Try ROADMAPS followed by a shorter topic.",
      };
    }

    const action = /^(adopt|steps|done)\s+(\S+)(?:\s+(\S+))?$/i.exec(text);
    if (!action || !UUID.safeParse(action[2]).success) {
      return {
        text: "Reply ROADMAPS to browse or MY ROADMAPS for the roadmaps on your account.",
      };
    }
    const operation = action[1].toLowerCase();
    const roadmapId = action[2].toLowerCase();
    const plans = await this.roadmaps.getUserEnrollments(userId);
    const plan = plans.find(({ roadmap }) => roadmap.id === roadmapId);

    if (operation === "adopt" && !action[3]) {
      if (plan?.enrollment.adopted_plan) {
        return {
          text: `This roadmap is already on your plan. Send STEPS ${roadmapId}.`,
        };
      }
      const roadmap = await this.roadmaps.findPublishedById(roadmapId);
      await this.roadmaps.adopt(userId, roadmapId, {
        calendarSyncEnabled: false,
      });
      return {
        text: `Added “${roadmap.title}” to your plan. Send STEPS ${roadmapId}.`,
      };
    }

    const steps = adoptedSteps.safeParse(plan?.enrollment.adopted_plan?.steps);
    if (!plan || !steps.success || !steps.data.length) {
      return {
        text: "This roadmap has no steps on your plan. Reply MY ROADMAPS to see your roadmaps.",
      };
    }
    if (operation === "steps" && !action[3]) {
      const completed = new Set<string>(plan.enrollment.completed_steps ?? []);
      const pending = steps.data
        .filter((step) => !completed.has(step.id))
        .slice(0, LIST_LIMIT);
      return {
        text: pending.length
          ? pending
              .map(
                (step) =>
                  `${step.title}\nSend DONE ${roadmapId} ${encodeURIComponent(step.id)}`,
              )
              .join("\n\n")
          : "You've completed all steps in this roadmap.",
      };
    }
    if (operation !== "done" || !action[3]) {
      return { text: `Send STEPS ${roadmapId} to see the available steps.` };
    }
    const step = steps.data.find(
      (item) => encodeURIComponent(item.id) === action[3],
    );
    if (!step)
      return {
        text: `That step is unavailable. Send STEPS ${roadmapId} for the current steps.`,
      };
    const updated = await this.roadmaps.updateProgress(
      userId,
      roadmapId,
      step.id,
      true,
    );
    return {
      text: `Completed “${step.title}”. Your roadmap is ${updated.progress}% complete.`,
    };
  }
}
