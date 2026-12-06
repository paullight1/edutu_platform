import { z } from "zod";
import type { AiToolDefinition } from "../ai/ai.types";

// Only these operations can be proposed by the coach. Proofs, consent, and
// unlinking are deliberately handled only from the user's original message.
const noArgs = /^$/;
const shortText = /^.{1,150}$/u;
const searchText = /^.{0,150}$/u;
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const id = new RegExp("^" + uuid + "$", "i");
const index = /^[1-3]$/;
type Action = {
  prefix: string;
  args: RegExp;
  format?: string;
  preview?: boolean;
};

const actions: Record<string, Action> = {
  assess_fit: {
    prefix: "FIT",
    args: index,
    format: "result number; previews a paid fit assessment",
  },
  matches: { prefix: "MATCHES", args: noArgs },
  search: { prefix: "SEARCH", args: shortText, format: "topic" },
  saved: { prefix: "SAVED", args: noArgs },
  save: {
    prefix: "SAVE",
    args: index,
    format: "result number 1-3",
    preview: true,
  },
  track: {
    prefix: "TRACK",
    args: index,
    format: "result number 1-3",
    preview: true,
  },
  applications: { prefix: "APPLICATIONS", args: noArgs },
  apply: {
    prefix: "APPLY",
    args: index,
    format: "result number 1-3; opens its application instructions",
  },
  record_submission: {
    prefix: "SUBMITTED",
    args: /^[1-8]$/,
    format:
      "tracked application number, only when the learner explicitly says they already submitted",
  },
  deadlines: { prefix: "DEADLINES", args: noArgs },
  cv_help: { prefix: "CV HELP", args: noArgs },
  tailor_cv: { prefix: "TAILOR", args: index, format: "result number 1-3" },
  documents: { prefix: "DOCUMENTS", args: noArgs },
  document_pdf: { prefix: "DOCUMENT", args: id, format: "owned document UUID" },
  goals: { prefix: "GOALS", args: noArgs },
  add_goal: {
    prefix: "GOAL ADD",
    args: shortText,
    format: "goal title",
    preview: true,
  },
  update_goal: {
    prefix: "GOAL PROGRESS",
    args: new RegExp("^" + uuid + " (?:100|[1-9]?\\d)%?$", "i"),
    format: "goal UUID and percentage",
    preview: true,
  },
  roadmaps: { prefix: "ROADMAPS", args: searchText, format: "optional topic" },
  my_roadmaps: { prefix: "MY ROADMAPS", args: noArgs },
  adopt: { prefix: "ADOPT", args: id, format: "roadmap UUID", preview: true },
  steps: { prefix: "STEPS", args: id, format: "roadmap UUID" },
  complete_step: {
    prefix: "DONE",
    args: new RegExp("^" + uuid + " [\\w.%~-]{1,180}$", "i"),
    format: "roadmap UUID and step ID",
    preview: true,
  },
  profile: { prefix: "PROFILE", args: noArgs },
  edit_profile: {
    prefix: "PROFILE SET",
    args: /^(NAME|COUNTRY|SCHOOL|MAJOR|DEGREE|INTERESTS|SKILLS|DESTINATIONS) .{1,150}$/iu,
    format:
      "NAME, COUNTRY, SCHOOL, MAJOR, DEGREE, INTERESTS, SKILLS or DESTINATIONS followed by value; lists replace the current values",
    preview: true,
  },
  preferences: { prefix: "PREFERENCES", args: noArgs },
  edit_preferences: {
    prefix: "PREFER",
    args: /^(?:(?:CATEGORIES|REGIONS) .{1,300}|REMOTE (?:ON|OFF))$/iu,
    format: "REGIONS/CATEGORIES with pipe-separated values, or REMOTE ON/OFF",
    preview: true,
  },
  unread_notifications: { prefix: "INBOX", args: noArgs },
  notifications: { prefix: "NOTIFICATIONS", args: noArgs },
  edit_notifications: {
    prefix: "NOTIFICATIONS",
    args: /^(DEADLINES|GOALS|OPPORTUNITIES|PUSH|EMAIL) (ON|OFF)$/i,
    format: "setting and ON/OFF",
    preview: true,
  },
  scheduled_reminders: { prefix: "REMINDERS LIST", args: noArgs },
  schedule_reminder: {
    prefix: "REMIND",
    args: /^(?:this|[1-3]) .{1,80}$/iu,
    format:
      "this or the learner's result number, then their original date or relative time phrase",
  },
  cancel_reminder: {
    prefix: "CANCEL REMINDER",
    args: /^[a-f0-9]{8}$/i,
    format: "reminder code",
    preview: true,
  },
  move_reminder: {
    prefix: "MOVE REMINDER",
    args: /^[a-f0-9]{8} .{1,80}$/iu,
    format: "reminder code and new time",
  },
  auto_cvs: { prefix: "AUTO CVS", args: noArgs },
  auto_apply: {
    prefix: "AUTO APPLY",
    args: new RegExp("^(?:this|[1-3])(?: WITH CV " + uuid + ")?$", "i"),
    format:
      "this or result number and optional WITH CV followed by an owned CV UUID; prepares an application after confirmation",
  },
  auto_status: {
    prefix: "AUTO STATUS",
    args: id,
    format: "owned Auto Apply attempt UUID",
  },
  auto_answer: {
    prefix: "AUTO ANSWER",
    args: new RegExp("^" + uuid + " .{1,1200}$", "iu"),
    format: "owned attempt UUID then the learner's own answer verbatim",
  },
  call_me: { prefix: "CALL ME", args: noArgs },
  reminders: { prefix: "REMINDERS", args: noArgs },
  voice_help: { prefix: "VOICE HELP", args: noArgs },
  wallet: { prefix: "WALLET", args: noArgs },
  upgrade: { prefix: "UPGRADE", args: noArgs },
  events: { prefix: "EVENTS", args: searchText, format: "optional topic" },
  register_event: { prefix: "RSVP", args: id, format: "event UUID" },
  decks: { prefix: "DECKS", args: noArgs },
  new_deck: {
    prefix: "DECK NEW",
    args: shortText,
    format: "deck title",
    preview: true,
  },
  add_card: {
    prefix: "CARD ADD",
    args: new RegExp("^" + uuid + " [^|]{1,250}\\|.{1,500}$", "i"),
    format: "deck UUID question | answer",
    preview: true,
  },
  study: { prefix: "STUDY", args: id, format: "deck UUID" },
  flip: { prefix: "FLIP", args: id, format: "card UUID" },
  rate: {
    prefix: "RATE",
    args: new RegExp("^" + uuid + " [0-5]$", "i"),
    format: "card UUID and grade 0-5",
    preview: true,
  },
  quizzes: { prefix: "QUIZZES", args: noArgs },
  make_quiz: {
    prefix: "QUIZ NEW",
    args: /^.{1,140}$/u,
    format: "quiz topic",
    preview: true,
  },
  quiz: {
    prefix: "QUIZ",
    args: new RegExp("^" + uuid + "(?: [1-9]\\d{0,3})?$", "i"),
    format: "quiz UUID and optional question number",
  },
  submit_quiz: {
    prefix: "QUIZ SUBMIT",
    args: new RegExp("^" + uuid + " [A-F ]{1,100}$", "i"),
    format: "quiz UUID and answer letters",
    preview: true,
  },
  communities: {
    prefix: "COMMUNITIES",
    args: searchText,
    format: "optional search",
  },
  my_communities: { prefix: "MY COMMUNITIES", args: noArgs },
  group: { prefix: "GROUP", args: id, format: "group UUID" },
  posts: { prefix: "POSTS", args: id, format: "group UUID" },
  join_group: { prefix: "JOIN GROUP", args: id, format: "group UUID" },
  leave_group: { prefix: "LEAVE GROUP", args: id, format: "group UUID" },
  post: {
    prefix: "POST",
    args: new RegExp("^" + uuid + " .{1,1500}$", "iu"),
    format: "group UUID and message",
  },
  marketplace: {
    prefix: "MARKETPLACE",
    args: searchText,
    format: "optional search",
  },
  listing: { prefix: "LISTING", args: id, format: "listing UUID" },
  enroll: { prefix: "ENROLL", args: id, format: "listing UUID" },
  my_enrollments: { prefix: "MY ENROLLMENTS", args: noArgs },
  creator_status: { prefix: "CREATOR STATUS", args: noArgs },
  creator_dashboard: { prefix: "CREATOR DASHBOARD", args: noArgs },
  creator_apply: { prefix: "CREATOR APPLY", args: noArgs },
  creator_listing: {
    prefix: "CREATOR LIST",
    args: /^.{0,1600}$/u,
    format:
      "title | category | price | preview URL | description, or empty for help",
  },
  support: { prefix: "SUPPORT", args: noArgs },
};

// A transcript may propose the same actions as the coach. Only this allowlist
// can dispatch; account linking, grants of consent and proofs have no entries.
export function spokenChatAction(text: string) {
  if (/[\p{Cc}\p{Cf}]/u.test(text)) return null;
  const upper = text.toUpperCase();
  for (const action of Object.values(actions)) {
    if (upper !== action.prefix && !upper.startsWith(action.prefix + " "))
      continue;
    const args = text.slice(action.prefix.length).trim();
    if (action.args.test(args))
      return {
        command: [action.prefix, args].filter(Boolean).join(" "),
        preview: !!action.preview,
      };
  }
  return null;
}

export const messagingActionTool: AiToolDefinition = {
  name: "prepare_edutu_action",
  description:
    "Handle a learner's request in their connected Edutu chat. Choose one action. Pass an empty value when it needs no argument. Ask which result/item they mean when uncertain. Use only actual identifiers from the conversation or the learner; never invent IDs. Argument formats: " +
    Object.entries(actions)
      .filter(([, a]) => a.format)
      .map(([name, a]) => name + ": " + a.format)
      .join("; "),
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: Object.keys(actions) },
      value: { type: "string" },
    },
    required: ["action", "value"],
  },
};

export function parseChatAction(raw: string) {
  if (raw.length > 3000) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = z
    .object({ action: z.string(), value: z.string().max(1600) })
    .strict()
    .safeParse(json);
  if (!parsed.success || !Object.hasOwn(actions, parsed.data.action))
    return null;
  const action = actions[parsed.data.action];
  const value = parsed.data.value.trim();
  if (/\p{Cc}|\p{Cf}/u.test(value) || !action.args.test(value)) return null;
  return {
    command: [action.prefix, value].filter(Boolean).join(" "),
    preview: action.preview === true,
  };
}

const readPhrases: [RegExp, string][] = [
  [
    /^(?:(?:show(?: me)?|list) my (?:unread )?(?:notifications|alerts)|what (?:unread )?notifications do i have)$/,
    "INBOX",
  ],
  [
    /^(?:what(?:'s| is) (?:on|in) my profile|(?:show|view|check)(?: me)? my (?:edutu )?profile)$/,
    "PROFILE",
  ],
  [
    /^(?:what (?:upcoming )?deadlines do i have|(?:what are|show(?: me)?|list) my (?:upcoming )?deadlines)$/,
    "DEADLINES",
  ],
  [
    /^(?:show(?: me)?|list|what are) my (?:saved (?:opportunities|scholarships)|bookmarks)$/,
    "SAVED",
  ],
  [/^(?:show(?: me)?|list|what are) my (?:opportunity )?matches$/, "MATCHES"],
  [
    /^(?:find|show)(?: me)? (?:opportunities|scholarships) (?:that (?:match|fit) my profile|for me)$/,
    "MATCHES",
  ],
  [/^(?:show(?: me)?|list|what are) my goals$/, "GOALS"],
  [/^(?:show(?: me)?|list|what are) my documents$/, "DOCUMENTS"],
  [/^(?:show(?: me)?|list) my (?:flashcard )?decks$/, "DECKS"],
  [/^(?:show(?: me)?|list) my quizzes$/, "QUIZZES"],
  [
    /^(?:how many credits do i have|what(?:'s| is) my (?:credit )?balance|check my balance)$/,
    "WALLET",
  ],
];

// Explicit single requests can use the same deterministic path as typed commands.
export function conversationalCommand(input: string): string {
  const phrase = input
    .trim()
    .replace(
      /^(?:please\s+)?(?:(?:could|can|would) you\s+)?(?:please\s+)?/i,
      "",
    )
    .replace(/[.!?]+$/u, "")
    .trim();
  const read = readPhrases.find(([pattern]) =>
    pattern.test(phrase.toLowerCase()),
  );
  if (read) return read[1];
  const target = (words: string) => {
    const n =
      /^(?:the |result |option )?(first|second|third|[1-3](?:st|nd|rd)?)(?: (?:one|result|opportunity|option|scholarship|fellowship))?$/i
        .exec(words)?.[1]
        ?.toLowerCase();
    if (n)
      return (
        ({ first: "1", second: "2", third: "3" } as Record<string, string>)[
          n
        ] ?? n[0]
      );
    return /^(?:(?:this|that|the) (?:one|opportunity|scholarship|fellowship|result)|this|that|it)$/i.test(
      words,
    )
      ? "this"
      : null;
  };
  const change =
    /^(?:reschedule|move) (?:my )?reminder ([a-f0-9]{8}) (?:to |for )?(.{1,80})$/i.exec(
      phrase,
    );
  if (change) return "MOVE REMINDER " + change[1] + " " + change[2];
  const cancel =
    /^(?:delete|cancel|remove) (?:my )?reminder ([a-f0-9]{8})$/i.exec(phrase);
  if (cancel) return "CANCEL REMINDER " + cancel[1];
  if (/^(?:show|list)(?: me)? my (?:scheduled )?reminders$/i.test(phrase))
    return "REMINDERS LIST";
  if (/^(?:call me|give me a call)(?: now| on whatsapp)?$/i.test(phrase))
    return "CALL ME";
  const auto =
    /^(?:(?:use|start|enable) )?auto[ -]?apply(?: (?:to|for|on))? (.+?)(?: for me)?$/i.exec(
      phrase,
    );
  if (auto && target(auto[1])) return "AUTO APPLY " + target(auto[1]);
  const remind =
    /^remind me to apply (?:for|to) (.+?) (?:by |on )?(next month|next week|in (?:\d+|a|an) (?:day|week|month)s?|today|tomorrow|\d{4}-\d{2}-\d{2})(.*)$/i.exec(
      phrase,
    );
  if (remind) {
    const item = target(remind[1]);
    if (item) return "REMIND " + item + " " + remind[2] + remind[3];
  }
  const ordinal =
    /^(save|bookmark|track|apply (?:for|to)|tailor(?: my (?:cv|resume) (?:for|to))?) (?:the |result |option )?(first|second|third|1st|2nd|3rd|[1-3])(?: (?:one|result|option|opportunity|scholarship|fellowship))?(?: for me)?$/i.exec(
      phrase,
    );
  if (ordinal) {
    const n =
      ({ first: 1, second: 2, third: 3 } as Record<string, number>)[
        ordinal[2].toLowerCase()
      ] ?? Number(ordinal[2][0]);
    return ordinal[1].split(" ")[0].toUpperCase() + " " + n;
  }
  const quiz =
    /^(?:quiz me (?:on|about)|(?:create|make)(?: me)? a quiz (?:on|about)) (.{1,140})$/iu.exec(
      phrase,
    );
  if (quiz) return "QUIZ NEW " + quiz[1];
  const edit =
    /^(?:set|update|change) my (name|country|school|major|degree|field of study|interests|skills|destinations) to (.{1,150})$/iu.exec(
      phrase,
    );
  if (edit)
    return (
      "PROFILE SET " +
      (edit[1].toLowerCase() === "field of study" ? "major" : edit[1]) +
      " " +
      edit[2]
    );
  const goal =
    /^(?:add|create|set) (?:a |my )?(?:new )?goal (?:to |called |named )(.{1,150})$/iu.exec(
      phrase,
    );
  if (goal) return "GOAL ADD " + goal[1];
  return input;
}
