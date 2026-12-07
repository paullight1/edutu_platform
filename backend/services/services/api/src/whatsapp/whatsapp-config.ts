import { Injectable } from "@nestjs/common";
import { getPublicAppBaseUrl } from "../opportunities/opportunity-public-app-url";
import { MetaWhatsApp } from "./whatsapp-meta";

@Injectable()
export class WhatsAppConfig {
  publicChatNumber(): string | null {
    const number = process.env.WHATSAPP_DISPLAY_NUMBER?.trim().replace(
      /^\+/,
      "",
    );
    return number && /^[1-9]\d{6,14}$/.test(number) ? number : null;
  }

  deadlineTemplate(
    kind: "DEADLINE" | "SCHEDULED_REMINDER" | "APPLICATION_UPDATE" = "DEADLINE",
  ) {
    const name = process.env[`WHATSAPP_${kind}_TEMPLATE`]?.trim() ?? "";
    const language =
      process.env[`WHATSAPP_${kind}_TEMPLATE_LANGUAGE`]?.trim() ?? "";
    return /^[a-z0-9_]{1,512}$/.test(name) &&
      /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)
      ? { name, language }
      : null;
  }

  get() {
    if (process.env.WHATSAPP_ENABLED !== "true") return null;
    const {
      WHATSAPP_PHONE_NUMBER_ID: phoneId,
      WHATSAPP_ACCESS_TOKEN: token,
      WHATSAPP_APP_SECRET: secret,
      WHATSAPP_VERIFY_TOKEN: verifyToken,
      WHATSAPP_GRAPH_VERSION: version,
    } = process.env;
    if (
      !phoneId ||
      !/^\d{1,30}$/.test(phoneId) ||
      !token ||
      !secret ||
      !verifyToken ||
      !version ||
      !/^v\d+\.\d+$/.test(version)
    )
      return null;
    const transport = new MetaWhatsApp(version, phoneId, token);
    const template = this.deadlineTemplate();
    const updates = this.deadlineTemplate("APPLICATION_UPDATE");
    const scheduled = this.deadlineTemplate("SCHEDULED_REMINDER");
    const appUrl = getPublicAppBaseUrl();
    return {
      provider: "whatsapp" as const,
      key: phoneId,
      secret,
      verifyToken,
      appUrl,
      sendApplicationUpdate: updates
        ? (
            recipient: string,
            title: string,
            status: string,
            applicationId: string,
          ) =>
            transport.sendTemplate(recipient, updates.name, updates.language, [
              title,
              status,
              appUrl +
                "/app/applications?id=" +
                encodeURIComponent(applicationId),
            ])
        : undefined,
      sendScheduledReminder: scheduled
        ? (recipient: string, title: string, id: string) =>
            transport.sendTemplate(
              recipient,
              scheduled.name,
              scheduled.language,
              [title, appUrl + "/opportunities/" + id],
            )
        : undefined,
      transport,
      sendDeadlineReminder: template
        ? (recipient: string) =>
            transport.sendTemplate(recipient, template.name, template.language)
        : undefined,
    };
  }
}
