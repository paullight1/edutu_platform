import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { canPostInGroup } from "../communities/community-authz";
import { SendMessageSchema } from "../communities/dto/community.dto";
import { FormsService } from "../communities/forms.service";
import { GroupsService } from "../communities/groups.service";
import { MessagesService } from "../communities/messages.service";
import type { WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

const command =
  /^(?:communities(?:\s+.+)?|my communities|(?:group|posts|join group|leave group|post)\s+.+|confirm (?:join|leave|post)\s+.+)$/is;
const groupIdSchema = z.string().uuid();
const examples =
  "Send COMMUNITIES to browse or MY COMMUNITIES to see your groups.";

@Injectable()
export class WhatsAppCommunityService {
  constructor(
    private readonly groups: GroupsService,
    private readonly forms: FormsService,
    private readonly messages: MessagesService,
    private readonly store: WhatsAppStore,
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
    const userId = binding.auth_id;
    try {
      const list = /^(my )?communities(?:\s+(.+))?$/i.exec(text);
      if (list) {
        const groups = await this.groups.list(userId, {
          mine: Boolean(list[1]),
          query: list[2]?.trim().slice(0, 100),
          limit: 5,
        });
        return {
          text: groups.length
            ? groups
                .map(({ group, membership }) =>
                  [
                    group.name.slice(0, 160),
                    membership?.status === "active"
                      ? "Member"
                      : (membership?.status ?? "Discover"),
                    "Send GROUP " + group.id,
                  ].join("\n"),
                )
                .join("\n\n")
            : "No communities matched. " + examples,
        };
      }

      const confirmed = /^confirm (join|leave|post) ([a-f0-9]{12})$/i.exec(
        text,
      );
      if (confirmed) {
        const operation = confirmed[1].toLowerCase() as
          | "join"
          | "leave"
          | "post";
        const action = await this.store.consumeAction(
          binding.binding_id,
          operation,
          confirmed[2].toLowerCase(),
        );
        if (!action)
          return {
            text: "That confirmation expired or was already used. " + examples,
          };
        const id = action.action_target_id;
        if (operation === "join") {
          const form = await this.forms.getForm(userId, id);
          if (form.questions.length)
            return {
              text:
                "Open Edutu to answer this group's questions: " +
                this.groupUrl(appUrl, id),
            };
          await this.forms.validateAnswers(userId, id, []);
          const result = await this.groups.join(userId, id, []);
          return {
            text:
              result.status === "active"
                ? "You joined. Send POSTS " + id + " to see recent posts."
                : "Your request to join was sent for review.",
          };
        }
        if (operation === "leave") {
          await this.groups.leave(userId, id);
          return { text: "You left the group." };
        }
        const post = SendMessageSchema.safeParse({
          kind: "text",
          body: action.action_text,
        });
        if (!post.success)
          return { text: "That draft is unavailable. Start a new post." };
        await this.messages.send(userId, id, post.data);
        return { text: "Posted to the group. " + this.groupUrl(appUrl, id) };
      }

      const input =
        /^(group|posts|join group|leave group|post)\s+(\S+)(?:\s+(.+))?$/is.exec(
          text,
        );
      if (!input || !groupIdSchema.safeParse(input[2]).success)
        return { text: examples };
      const operation = input[1].toLowerCase();
      const id = input[2].toLowerCase();
      const href = this.groupUrl(appUrl, id);
      if (operation !== "post" && input[3]) return { text: examples };
      if (operation === "posts") {
        const posts = await this.messages.list(userId, id, { limit: 5 });
        return {
          text: [
            ...posts.map(
              (post) =>
                `${post.author.displayName.slice(0, 100)}\n${post.kind === "text" ? post.body.slice(0, 450) : "Open this post in Edutu."}\n${href}/posts/${post.id}`,
            ),
            href,
          ].join("\n\n"),
        };
      }

      const { group, membership } = await this.groups.get(userId, id);
      if (operation === "group") {
        return {
          text: [
            group.name.slice(0, 160),
            group.description?.slice(0, 500),
            membership?.status === "active" || group.ownerId === userId
              ? `Send POSTS ${id} to read or POST ${id} followed by a message to write.`
              : `Send JOIN GROUP ${id} to join or request access.`,
            href,
          ]
            .filter(Boolean)
            .join("\n\n"),
        };
      }

      if (operation === "join group") {
        if (membership?.status === "active")
          return { text: "You already belong to this group. " + href };
        const form = await this.forms.getForm(userId, id);
        if (form.questions.length)
          return {
            text: "Open Edutu to answer this group's questions: " + href,
          };
        return this.confirm(
          binding,
          "join",
          id,
          "Join or request to join “" + group.name + "”?",
        );
      }
      if (operation === "leave group") {
        return this.confirm(
          binding,
          "leave",
          id,
          "Leave “" + group.name + "”?",
        );
      }

      if (group.archivedAt || !canPostInGroup(group, membership)) {
        return {
          text:
            "Posting is unavailable for your account in this group. " + href,
        };
      }
      const draft = SendMessageSchema.safeParse({
        kind: "text",
        body: input[3],
      });
      if (!draft.success || draft.data.kind !== "text") {
        return {
          text: `Send POST ${id} followed by a message up to 2,000 characters.`,
        };
      }
      return this.confirm(
        binding,
        "post",
        id,
        `Post to “${group.name}”?\n\n${draft.data.body}`,
        draft.data.body,
      );
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        return { text: error.message + "\n\n" + appUrl + "/app/community" };
      }
      throw error;
    }
  }

  private async confirm(
    binding: Binding,
    action: "join" | "leave" | "post",
    groupId: string,
    preview: string,
    body?: string,
  ) {
    const code = await this.store.requestAction(
      binding.binding_id,
      action,
      groupId,
      body,
    );
    return {
      text: code
        ? `${preview}\n\nSend CONFIRM ${action.toUpperCase()} ${code} within 10 minutes.`
        : "Link your Edutu account again before continuing.",
    };
  }

  private groupUrl(appUrl: string, groupId: string) {
    return appUrl + "/app/community/groups/" + groupId;
  }
}
