import { createHmac, randomUUID } from "node:crypto";
import {
  apiCallback,
  checkUnsigned,
  request,
  runCli,
} from "./chat-webhook-check.mjs";

function checkComponents(template, required) {
  const components = template.components ?? [];
  const bodies = components.filter((c) => c.type === "BODY");
  if (
    bodies.length !== 1 ||
    typeof bodies[0].text !== "string" ||
    template.parameter_format === "NAMED"
  )
    return false;
  const tokens = [
    ...new Set(bodies[0].text.match(/\{\{[^}]*\}\}/g) ?? []),
  ].sort();
  if (
    tokens.join(",") !==
    Array.from({ length: required }, (_, i) => "{{" + (i + 1) + "}}").join(",")
  )
    return false;
  return components.every((c) => {
    if (c.type === "BODY" || c.type === "FOOTER") return true;
    if (c.type === "HEADER")
      return c.format === "TEXT" && !c.text?.includes("{{");
    return (
      c.type === "BUTTONS" &&
      c.buttons?.every(
        (b) =>
          ["QUICK_REPLY", "PHONE_NUMBER", "URL"].includes(b.type) &&
          !b.url?.includes("{{"),
      )
    );
  });
}

export async function whatsappSetup(args, env, fetchImpl) {
  const [action, origin] = args;
  if (args.length !== 2 || !["check", "submit-templates"].includes(action))
    throw new Error(
      "Use whatsapp-setup.mjs check|submit-templates https://your-api-origin.",
    );
  const callback = apiCallback(origin, "whatsapp");
  const requirements = {
    WHATSAPP_GRAPH_VERSION: /^v\d+\.\d+$/,
    WHATSAPP_BUSINESS_ACCOUNT_ID: /^\d{1,30}$/,
    WHATSAPP_PHONE_NUMBER_ID: /^\d{1,30}$/,
    WHATSAPP_DISPLAY_NUMBER: /^\+?[1-9]\d{6,14}$/,
    WHATSAPP_ACCESS_TOKEN: /^\S+$/,
    WHATSAPP_DEADLINE_TEMPLATE: /^[a-z0-9_]{1,512}$/,
    WHATSAPP_SCHEDULED_REMINDER_TEMPLATE: /^[a-z0-9_]{1,512}$/,
    WHATSAPP_DEADLINE_TEMPLATE_LANGUAGE: /^[a-z]{2,3}(?:_[A-Z]{2})?$/,
    WHATSAPP_SCHEDULED_REMINDER_TEMPLATE_LANGUAGE: /^[a-z]{2,3}(?:_[A-Z]{2})?$/,
  };
  if (action === "check")
    Object.assign(requirements, {
      WHATSAPP_APP_SECRET: /^\S+$/,
      WHATSAPP_APP_ID: /^\d{1,30}$/,
    });
  const missing = Object.entries(requirements)
    .filter(([k, pattern]) => !pattern.test(env[k] || ""))
    .map(([k]) => k);
  if (missing.length)
    throw new Error(
      "Check these API service settings: " + missing.join(", ") + ".",
    );
  const base =
    "https://graph.facebook.com/" +
    env.WHATSAPP_GRAPH_VERSION +
    "/" +
    env.WHATSAPP_BUSINESS_ACCOUNT_ID +
    "/";
  async function graph(edge, params, payload) {
    const url = new URL(edge, base);
    url.search = new URLSearchParams(params).toString();
    const response = await request(
      fetchImpl,
      url,
      {
        method: payload ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + env.WHATSAPP_ACCESS_TOKEN,
          "Content-Type": "application/json",
        },
        body: payload ? JSON.stringify(payload) : undefined,
      },
      edge,
    );
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.error)
      throw new Error(
        "Meta rejected " + edge + " (HTTP " + response.status + ").",
      );
    return data;
  }
  async function locate(edge, params, matches) {
    let after;
    do {
      const page = await graph(edge, {
        ...params,
        limit: "100",
        ...(after ? { after } : {}),
      });
      if (!Array.isArray(page.data))
        throw new Error("Meta returned an incomplete " + edge + " record.");
      const item = page.data.find(matches);
      if (item || !page.paging?.next) return item;
      const cursor = page.paging.cursors?.after;
      if (!cursor || cursor === after)
        throw new Error("Meta could not complete " + edge + " pagination.");
      after = cursor;
    } while (after);
  }

  const phone = await locate(
    "phone_numbers",
    { fields: "id,display_phone_number" },
    (item) => item.id === env.WHATSAPP_PHONE_NUMBER_ID,
  );
  if (
    !phone ||
    phone.display_phone_number?.replace(/\D/g, "") !==
      env.WHATSAPP_DISPLAY_NUMBER.replace(/\D/g, "")
  )
    throw new Error(
      "The business account, phone-number ID and public WhatsApp number do not match.",
    );
  if (action === "check") {
    const app = await locate(
      "subscribed_apps",
      {},
      (item) => item.whatsapp_business_api_data?.id === env.WHATSAPP_APP_ID,
    );
    if (
      !app ||
      (app.override_callback_uri && app.override_callback_uri !== callback)
    )
      throw new Error(
        "Verify this Meta app's subscription and callback in WhatsApp Manager.",
      );
    await checkUnsigned(fetchImpl, callback);
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [],
      check: randomUUID(),
    });
    const signature =
      "sha256=" +
      createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex");
    const response = await request(
      fetchImpl,
      callback,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Hub-Signature-256": signature,
        },
        body,
      },
      "the signed webhook check",
    );
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.received !== true)
      throw new Error(
        "The API did not accept the signed, empty WhatsApp update.",
      );
  }

  const issues = [],
    results = [];
  const definitions = [
    {
      key: "DEADLINE",
      params: 0,
      text: "An opportunity deadline you asked Edutu to track is approaching. Reply DEADLINES to see your dates or STOP to turn off reminders.",
    },
    {
      key: "SCHEDULED_REMINDER",
      params: 2,
      text: "You asked Edutu to remind you to apply for {{1}}. Open your opportunity at {{2}} to review it. Reply STOP to turn off reminders.",
    },
  ];
  if (
    env.WHATSAPP_APPLICATION_UPDATE_TEMPLATE ||
    env.WHATSAPP_APPLICATION_UPDATE_TEMPLATE_LANGUAGE
  ) {
    if (
      !/^[a-z0-9_]{1,512}$/.test(
        env.WHATSAPP_APPLICATION_UPDATE_TEMPLATE || "",
      ) ||
      !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(
        env.WHATSAPP_APPLICATION_UPDATE_TEMPLATE_LANGUAGE || "",
      )
    )
      throw new Error("Set the application update template name and language.");
    definitions.push({
      key: "APPLICATION_UPDATE",
      params: 3,
      text: "Your application for {{1}} changed to {{2}}. View your applications at {{3}}. Reply UPDATES OFF to stop these updates.",
    });
  }
  if (
    new Set(definitions.map((d) => env["WHATSAPP_" + d.key + "_TEMPLATE"]))
      .size !== definitions.length
  )
    throw new Error("Give each WhatsApp utility template a different name.");
  for (const definition of definitions) {
    const name = env["WHATSAPP_" + definition.key + "_TEMPLATE"];
    const language = env["WHATSAPP_" + definition.key + "_TEMPLATE_LANGUAGE"];
    const existing = await locate(
      "message_templates",
      {
        name,
        fields: "name,language,status,category,components,parameter_format",
      },
      (item) => item.name === name && item.language === language,
    );
    if (existing) {
      if (
        existing.status !== "APPROVED" ||
        existing.category !== "UTILITY" ||
        !checkComponents(existing, definition.params)
      ) {
        const status = [
          "PENDING",
          "REJECTED",
          "APPROVED",
          "PAUSED",
          "DISABLED",
        ].includes(existing.status)
          ? existing.status
          : "unavailable";
        issues.push(
          name +
            " (" +
            language +
            ") has status " +
            status +
            ". Check its utility category and body parameters in WhatsApp Manager.",
        );
      } else results.push(name + " approved");
    } else if (action === "submit-templates" && /^en(?:_|$)/.test(language)) {
      const body = { type: "BODY", text: definition.text };
      if (definition.params)
        body.example = {
          body_text: [
            [
              "Example Fellowship",
              ...(definition.params === 3
                ? ["needs review", "https://www.edutu.org/app/applications"]
                : [
                    "https://www.edutu.org/opportunities/00000000-0000-4000-8000-000000000001",
                  ]),
            ],
          ],
        };
      await graph(
        "message_templates",
        {},
        { name, language, category: "UTILITY", components: [body] },
      );
      results.push(name + " submitted for review");
    } else
      issues.push(
        name +
          " (" +
          language +
          ") is missing. Submit the template in its configured language.",
      );
  }
  if (issues.length) throw new Error([...results, ...issues].join("\n"));
  return results.join("\n");
}

runCli(import.meta.url, whatsappSetup);
