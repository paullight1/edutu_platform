import {
  apiCallback,
  checkUnsigned,
  request,
  runCli,
} from "./chat-webhook-check.mjs";

export async function telegramWebhook(args, env, fetchImpl) {
  const [action, origin, option, previous] = args;
  const replacing =
    action === "register" &&
    args.length === 4 &&
    option === "--replace-from" &&
    previous;
  if (
    !["register", "check"].includes(action) ||
    (args.length !== 2 && !replacing)
  )
    throw new Error(
      "Use telegram-webhook.mjs register|check https://your-api-origin [--replace-from previous-webhook-URL].",
    );
  const callback = apiCallback(origin, "telegram");
  const token = env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const username = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || "";
  const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || "";
  if (
    !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,}$/.test(token) ||
    !/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i.test(username) ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(secret)
  )
    throw new Error(
      "Check TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_WEBHOOK_SECRET in the API service.",
    );

  async function call(method, body = {}) {
    const response = await request(
      fetchImpl,
      "https://api.telegram.org/bot" + token + "/" + method,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      method,
    );
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.ok !== true)
      throw new Error(
        "Telegram rejected " + method + " (HTTP " + response.status + ").",
      );
    return data.result;
  }

  const bot = await call("getMe");
  if (!bot?.is_bot || bot.username?.toLowerCase() !== username.toLowerCase())
    throw new Error(
      "The bot token and configured Telegram username do not match.",
    );
  let info = await call("getWebhookInfo");
  if (typeof info?.url !== "string")
    throw new Error("Telegram returned an incomplete webhook record.");
  if (
    action === "register" &&
    info.url &&
    info.url !== callback &&
    (!replacing || previous !== info.url)
  )
    throw new Error(
      "This bot already sends updates elsewhere. Verify that destination and supply its exact URL with --replace-from to move the bot.",
    );
  if (action === "check" && info.url !== callback)
    throw new Error(
      "The registered Telegram callback does not match this API.",
    );
  await checkUnsigned(fetchImpl, callback);
  const probe = await request(fetchImpl, callback, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify({ update_id: 0 }),
  }, "the authenticated Telegram callback check");
  if (!probe.ok || (await probe.json().catch(() => null))?.received !== true)
    throw new Error("The API did not accept an empty Telegram update with the configured webhook secret.");
  if (action === "register") {
    await call("setWebhook", {
      url: callback,
      secret_token: secret,
      allowed_updates: ["message"],
      drop_pending_updates: false,
    });
    info = await call("getWebhookInfo");
  }
  if (
    info?.url !== callback ||
    (info.allowed_updates?.length && !info.allowed_updates.includes("message"))
  )
    throw new Error(
      "Verify the Telegram webhook URL and its message update subscription.",
    );
  return (
    "Verified the callback for @" +
    username +
    ". Pending updates: " +
    info.pending_update_count +
    "."
  );
}

runCli(import.meta.url, telegramWebhook);
