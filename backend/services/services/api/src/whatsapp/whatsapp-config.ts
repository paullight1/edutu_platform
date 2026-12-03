import { Injectable } from "@nestjs/common";
import { getPublicAppBaseUrl } from "../opportunities/opportunity-public-app-url";
import { MetaWhatsApp } from "./whatsapp-meta";

@Injectable()
export class WhatsAppConfig {
  publicChatNumber(): string | null {
    const number = process.env.WHATSAPP_DISPLAY_NUMBER?.trim().replace(/^\+/, "");
    return number && /^[1-9]\d{6,14}$/.test(number) ? number : null;
  }

  deadlineTemplate() {
    const name = process.env.WHATSAPP_DEADLINE_TEMPLATE?.trim() ?? "";
    const language =
      process.env.WHATSAPP_DEADLINE_TEMPLATE_LANGUAGE?.trim() ?? "";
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
    return {
      phoneId,
      secret,
      verifyToken,
      appUrl: getPublicAppBaseUrl(),
      meta: new MetaWhatsApp(version, phoneId, token),
    };
  }
}
