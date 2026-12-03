import { Injectable } from "@nestjs/common";
import { BillingService } from "../billing/billing.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OpportunityPreferenceSchema } from "../opportunities/dto/personalization.dto";
import { OpportunitiesService } from "../opportunities/opportunities.service";
import {
  ProfileNotificationPreferencesSchema,
  UpdateProfileSchema,
} from "../profile/dto/profile.dto";
import { ProfileService } from "../profile/profile.service";
import type { WhatsAppReply } from "./whatsapp-meta";
import type { Binding } from "./whatsapp-store";

const command =
  /^(?:profile(?:\s+set\s+.+)?|preferences|prefer\s+.+|notifications?(?:\s+.+)?|wallet|credits|plan|upgrade)$/is;
const notificationFields = {
  deadlines: "deadlineReminders",
  goals: "goalReminders",
  opportunities: "opportunityAlerts",
  push: "pushNotifications",
  email: "emailNotifications",
} as const;

function listValues(input: string) {
  const values = input.split("|").map((value) => value.trim());
  return values.length <= 12 &&
    values.every((value) => value.length > 0 && value.length <= 100)
    ? [...new Set(values)]
    : null;
}

function describeList(values: string[] | null | undefined) {
  return (
    values
      ?.slice(0, 8)
      .map((value) => value.slice(0, 100))
      .join(", ") || "Any"
  );
}

@Injectable()
export class WhatsAppAccountService {
  constructor(
    private readonly profile: ProfileService,
    private readonly opportunities: OpportunitiesService,
    private readonly notifications: NotificationsService,
    private readonly billing: BillingService,
  ) {}

  recognizes(text: string) {
    return command.test(text);
  }

  async reply(
    text: string,
    appUrl: string,
    binding: Binding,
  ): Promise<WhatsAppReply | null> {
    if (!this.recognizes(text)) return null;
    const user = { id: binding.user_id, authId: binding.auth_id };
    if (/^(?:wallet|credits|plan)$/i.test(text)) {
      const status = await this.billing.getStatus(user.authId);
      const plan = status.planTier === "none" ? "Free" : status.planTier;
      return {
        text: `Edutu plan: ${plan}\nAvailable credits: ${status.credits}\n\nManage your plan or buy credits: ${appUrl}/app/wallet`,
      };
    }
    if (/^upgrade$/i.test(text)) {
      return {
        text:
          "Compare Edutu plans and continue to checkout: " +
          appUrl +
          "/upgrade",
      };
    }

    if (/^profile$/i.test(text)) {
      const profile = await this.profile.getProfile(user);
      return {
        text: [
          "Your Edutu profile",
          ...[
            ["Name", profile.fullName],
            ["Country", profile.country],
            ["School", profile.school],
            ["Field of study", profile.major],
            ["Degree", profile.degree],
          ].map(
            ([label, value]) =>
              `${label}: ${value?.slice(0, 160) || "Not set"}`,
          ),
          `Profile completeness: ${profile.completeness.percent}%`,
          "To edit, send PROFILE SET COUNTRY, SCHOOL, MAJOR, or DEGREE followed by a value.",
          appUrl + "/app/profile",
        ].join("\n"),
      };
    }
    const profileEdit =
      /^profile set\s+(country|school|major|degree)\s+(.+)$/is.exec(text);
    if (profileEdit) {
      const field = profileEdit[1].toLowerCase();
      const value = profileEdit[2].trim();
      const patch = UpdateProfileSchema.safeParse({ [field]: value });
      if (!patch.success || value.length > 150) {
        return { text: "Enter a value from 1 to 150 characters." };
      }
      await this.profile.updateProfile(user, patch.data);
      return { text: `Updated ${field} on your Edutu profile.` };
    }
    if (/^profile\s/i.test(text)) {
      return {
        text: "Send PROFILE SET COUNTRY, SCHOOL, MAJOR, or DEGREE followed by a value.",
      };
    }

    if (/^preferences$/i.test(text)) {
      const prefs = await this.opportunities.getUserOpportunityPreferences(
        user.id,
      );
      return {
        text: [
          "Opportunity preferences",
          "Categories: " + describeList(prefs?.preferredCategories),
          "Regions: " + describeList(prefs?.preferredRegions),
          "Remote only: " + (prefs?.remoteOnly ? "On" : "Off"),
          "Send PREFER CATEGORIES or PREFER REGIONS followed by values separated by |, or CLEAR. Send PREFER REMOTE ON or OFF.",
        ].join("\n"),
      };
    }
    const preferList = /^prefer (categories|regions)\s+(.+)$/is.exec(text);
    const preferRemote = /^prefer remote (on|off)$/i.exec(text);
    if (preferList || preferRemote) {
      const list = preferList
        ? /^clear$/i.test(preferList[2].trim())
          ? []
          : listValues(preferList[2])
        : null;
      const patch = OpportunityPreferenceSchema.safeParse(
        preferRemote
          ? { remoteOnly: preferRemote[1].toLowerCase() === "on" }
          : {
              [preferList?.[1].toLowerCase() === "categories"
                ? "preferredCategories"
                : "preferredRegions"]: list,
            },
      );
      if (!patch.success) {
        return {
          text: "Use up to 12 values of up to 100 characters each, separated by |.",
        };
      }
      await this.opportunities.updateUserOpportunityPreferences(
        user.id,
        patch.data,
      );
      return {
        text: "Opportunity preferences updated. Reply PREFERENCES to see your settings.",
      };
    }
    if (/^prefer\s/i.test(text)) {
      return { text: "Reply PREFERENCES for the available commands." };
    }

    const notify =
      /^notifications?\s+(deadlines|goals|opportunities|push|email)\s+(on|off)$/i.exec(
        text,
      );
    if (notify) {
      const label = notify[1].toLowerCase() as keyof typeof notificationFields;
      const enabled = notify[2].toLowerCase() === "on";
      await this.notifications.savePreferences(
        user.id,
        ProfileNotificationPreferencesSchema.parse({
          [notificationFields[label]]: enabled,
        }),
      );
      return {
        text: `Edutu notification setting for ${label} is now ${enabled ? "on" : "off"}.`,
      };
    }
    if (/^notifications?$/i.test(text)) {
      const prefs = await this.notifications.getPreferences(user.id);
      const lines = Object.entries(notificationFields).map(
        ([label, key]) => `${label}: ${prefs[key] ? "On" : "Off"}`,
      );
      return {
        text: [
          "Your Edutu notification settings",
          ...lines,
          "Send NOTIFICATIONS followed by a setting and ON or OFF. Example: NOTIFICATIONS DEADLINES OFF.",
        ].join("\n"),
      };
    }
    return { text: "Reply NOTIFICATIONS to see the available settings." };
  }
}
