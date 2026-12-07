import { Injectable } from "@nestjs/common";
import { getPublicAppBaseUrl } from "../opportunities/opportunity-public-app-url";
import { TelegramBot } from "./telegram-bot";

@Injectable()
export class TelegramConfig {
  get() {
    if (process.env.TELEGRAM_ENABLED !== "true") return null;
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
    const botId = /^([1-9]\d{0,15}):[A-Za-z0-9_-]{20,}$/.exec(token)?.[1];
    const username =
      process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
    if (
      !botId ||
      !/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(username) ||
      !/^[A-Za-z0-9_-]{1,256}$/.test(secret)
    )
      return null;
    const appUrl = getPublicAppBaseUrl();
    const transport = new TelegramBot(token);
    return {
      provider: "telegram" as const,
      key: "telegram:" + botId,
      username,
      secret,
      appUrl,
      transport,
      sendScheduledReminder: (recipient: string, title: string, id: string) =>
        transport.send(
          recipient,
          "You asked me to remind you to apply for " +
            title +
            ".\n" +
            appUrl +
            "/opportunities/" +
            id +
            "\nReply STOP to turn off reminders.",
        ),
      sendDeadlineReminder: (recipient: string) =>
        transport.send(
          recipient,
          "An opportunity deadline is coming up. Check your dates at " +
            appUrl +
            "/deadlines or reply DEADLINES. Reply STOP to turn off reminders.",
        ),
    };
  }
}
