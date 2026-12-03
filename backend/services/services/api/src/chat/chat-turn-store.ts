import { BadRequestException, ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { pool } from "../db";
import type { ChatRequest } from "./chat.service";

export async function claimChatRequest(userId: string, body: ChatRequest) {
  const clientId = body.clientMessageId;
  if (
    typeof clientId !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(clientId)
  )
    throw new BadRequestException("Invalid client message ID.");
  // Fixed field order: a retry may serialize its JSON object differently.
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        body.message?.trim(),
        body.threadId ?? null,
        body.channel ?? "text",
        body.intent ?? null,
        Object.entries(body.context ?? {}).sort(([a], [b]) =>
          a.localeCompare(b),
        ),
        body.locale ?? null,
      ]),
    )
    .digest("hex");
  const inserted = await pool.query<{
    user_message_id: string;
    assistant_message_id: string;
  }>(
    `
    insert into coach_turn_requests (user_id, client_id, fingerprint) values ($1,$2,$3)
    on conflict do nothing returning user_message_id, assistant_message_id`,
    [userId, clientId, fingerprint],
  );
  if (inserted.rows.length) return { ids: inserted.rows[0] };
  const { rows } = await pool.query(
    `
    select fingerprint, finished, user_message_id, assistant_message_id,
      started_at < now() - interval '10 minutes' as stale
    from coach_turn_requests where user_id=$1 and client_id=$2`,
    [userId, clientId],
  );
  const row = rows[0];
  if (row && row.fingerprint !== fingerprint)
    throw new ConflictException({
      code: "turn_conflict",
      message: "This message ID already belongs to another question.",
    });
  if (!row)
    throw new ConflictException({
      code: "turn_processing",
      message: "Please retry this message.",
    });
  return {
    previous: {
      ids: [row.user_message_id, row.assistant_message_id] as string[],
      finished: Boolean(row.finished || row.stale),
    },
  };
}

export async function finishChatRequest(
  userId: string,
  id: string,
  uncharged: boolean,
) {
  await pool.query(
    uncharged
      ? "delete from coach_turn_requests where user_id=$1 and client_id=$2"
      : "update coach_turn_requests set finished=true where user_id=$1 and client_id=$2",
    [userId, id],
  );
}
