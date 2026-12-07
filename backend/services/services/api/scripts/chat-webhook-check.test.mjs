import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { telegramWebhook } from "./telegram-webhook.mjs";
import { whatsappSetup } from "./whatsapp-setup.mjs";

const origin = "https://edutu.example";
const forbidden = () => Response.json({ statusCode: 403 }, { status: 403 });
const tg = {
  TELEGRAM_BOT_TOKEN: "123:" + "a".repeat(24),
  TELEGRAM_BOT_USERNAME: "EdutuTestBot",
  TELEGRAM_WEBHOOK_SECRET: "test-only",
};

function telegramProvider(oldCallback, unsigned = forbidden) {
  let info = {
    url: oldCallback,
    pending_update_count: 3,
    allowed_updates: ["message"],
  };
  const writes = [];
  return {
    writes,
    async fetch(url, options) {
      if (url === origin + "/telegram/webhook") {
        const secret = options.headers["X-Telegram-Bot-Api-Secret-Token"];
        if (!secret) return unsigned();
        assert.deepEqual(JSON.parse(options.body), { update_id: 0 });
        return secret === tg.TELEGRAM_WEBHOOK_SECRET ? Response.json({ received: true }) : forbidden();
      }
      assert.equal(options.redirect, "error");
      const method = new URL(url).pathname.split("/").at(-1);
      if (method === "getMe")
        return Response.json({
          ok: true,
          result: { is_bot: true, username: tg.TELEGRAM_BOT_USERNAME },
        });
      if (method === "getWebhookInfo")
        return Response.json({ ok: true, result: info });
      assert.equal(method, "setWebhook");
      const body = JSON.parse(options.body);
      writes.push(body);
      info = { ...info, url: body.url, allowed_updates: body.allowed_updates };
      return Response.json({ ok: true, result: true });
    },
  };
}

test("Telegram moves an existing callback only from the named destination, preserving pending updates", async () => {
  const previous = "https://old.example/telegram/webhook";
  const bot = telegramProvider(previous);
  await assert.rejects(
    telegramWebhook(["register", origin], tg, bot.fetch),
    /already sends updates elsewhere/,
  );
  await assert.rejects(
    telegramWebhook(
      ["register", origin, "--replace-from", origin],
      tg,
      bot.fetch,
    ),
    /already sends updates elsewhere/,
  );
  assert.equal(bot.writes.length, 0);
  await telegramWebhook(
    ["register", origin, "--replace-from", previous],
    tg,
    bot.fetch,
  );
  assert.deepEqual(bot.writes, [
    {
      url: origin + "/telegram/webhook",
      secret_token: tg.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message"],
      drop_pending_updates: false,
    },
  ]);
  assert.match(
    await telegramWebhook(["check", origin], tg, bot.fetch),
    /Pending updates: 3/,
  );
});

test("Telegram refuses to register on an unavailable callback or HTML-only edge response", async () => {
  for (const status of [200, 403, 404]) {
    const provider = telegramProvider(
      "",
      () => new Response("<html></html>", { status }),
    );
    await assert.rejects(
      telegramWebhook(["register", origin], tg, provider.fetch),
      /unsigned update/,
    );
    assert.equal(provider.writes.length, 0);
  }
});

test("Telegram leaves the existing delivery settings intact when the backend rejects the secret", async () => {
  const provider = telegramProvider("");
  await assert.rejects(telegramWebhook(["register", origin], { ...tg, TELEGRAM_WEBHOOK_SECRET: "different" }, provider.fetch), /configured webhook secret/);
  assert.equal(provider.writes.length, 0);
});

const wa = {
  WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
  WHATSAPP_APP_ID: "789",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_DISPLAY_NUMBER: "+12345678901",
  WHATSAPP_GRAPH_VERSION: "v99.0",
  WHATSAPP_ACCESS_TOKEN: "test-meta",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_DEADLINE_TEMPLATE: "deadline",
  WHATSAPP_DEADLINE_TEMPLATE_LANGUAGE: "en_US",
  WHATSAPP_SCHEDULED_REMINDER_TEMPLATE: "reminder",
  WHATSAPP_SCHEDULED_REMINDER_TEMPLATE_LANGUAGE: "en_US",
};
function metaProvider() {
  const templates = new Map();
  const calls = [];
  const fetch = async (input, options) => {
    const url = new URL(input);
    calls.push([url.pathname, options.method]);
    if (url.origin === origin) {
      assert.equal(url.pathname, "/whatsapp/webhook");
      const signature = options.headers["X-Hub-Signature-256"];
      if (!signature) return forbidden();
      assert.equal(
        signature,
        "sha256=" +
          createHmac("sha256", wa.WHATSAPP_APP_SECRET)
            .update(options.body)
            .digest("hex"),
      );
      assert.deepEqual(JSON.parse(options.body).entry, []);
      return Response.json({ received: true });
    }
    assert.equal(url.origin, "https://graph.facebook.com");
    assert.equal(options.redirect, "error");
    assert.equal(
      options.headers.Authorization,
      "Bearer " + wa.WHATSAPP_ACCESS_TOKEN,
    );
    const edge = url.pathname.split("/").at(-1);
    if (edge === "phone_numbers")
      return Response.json({
        data: [{ id: "123", display_phone_number: "+1 (234) 567-8901" }],
      });
    if (edge === "subscribed_apps")
      return Response.json({
        data: [{ whatsapp_business_api_data: { id: "789" } }],
      });
    assert.equal(edge, "message_templates");
    if (options.method === "POST") {
      const body = JSON.parse(options.body);
      assert.equal(templates.has(body.name), false);
      templates.set(body.name, { ...body, status: "PENDING" });
      return Response.json({ id: "100", status: "PENDING" });
    }
    const item = templates.get(url.searchParams.get("name"));
    return Response.json({ data: item ? [item] : [] });
  };
  return { templates, calls, fetch };
}
test("Meta template setup is scoped, repeatable and distinguishes submitted, approved and incompatible templates", async () => {
  const meta = metaProvider();
  await assert.rejects(
    whatsappSetup(
      ["submit-templates", origin],
      { ...wa, WHATSAPP_PHONE_NUMBER_ID: "999" },
      meta.fetch,
    ),
    /do not match/,
  );
  assert.equal(meta.templates.size, 0);
  await assert.rejects(
    whatsappSetup(["check", origin], wa, meta.fetch),
    /is missing/,
  );
  await whatsappSetup(["submit-templates", origin], wa, meta.fetch);
  assert.equal(meta.templates.size, 2);
  await assert.rejects(
    whatsappSetup(["submit-templates", origin], wa, meta.fetch),
    /PENDING/,
  );
  for (const template of meta.templates.values()) template.status = "APPROVED";
  assert.match(
    await whatsappSetup(["check", origin], wa, meta.fetch),
    /reminder approved/,
  );
  assert.equal(
    meta.calls.filter(
      ([path, method]) =>
        path.endsWith("/message_templates") && method === "POST",
    ).length,
    2,
  );
  meta.templates.get("reminder").components = [
    { type: "BODY", text: "Missing {{2}}" },
  ];
  await assert.rejects(
    whatsappSetup(["check", origin], wa, meta.fetch),
    /body parameters/,
  );
});

test("Meta verifies the optional application update utility template", async () => {
  const meta = metaProvider();
  const env = {
    ...wa,
    WHATSAPP_APPLICATION_UPDATE_TEMPLATE: "application_update",
    WHATSAPP_APPLICATION_UPDATE_TEMPLATE_LANGUAGE: "en_US",
  };
  await whatsappSetup(["submit-templates", origin], env, meta.fetch);
  const update = meta.templates.get("application_update");
  assert.equal(update.category, "UTILITY");
  assert.equal(update.components[0].example.body_text[0].length, 3);
  for (const template of meta.templates.values()) template.status = "APPROVED";
  assert.match(await whatsappSetup(["check", origin], env, meta.fetch), /application_update approved/);
  update.components = [{ type: "BODY", text: "Updated {{1}} to {{2}}" }];
  await assert.rejects(whatsappSetup(["check", origin], env, meta.fetch), /body parameters/);
});
