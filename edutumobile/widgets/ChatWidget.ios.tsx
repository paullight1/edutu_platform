import { AccessoryWidgetBackground, HStack, Image, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  background,
  resizable,
  aspectRatio,
  font,
  cornerRadius,
  foregroundStyle,
  frame,
  lineLimit,
  layoutPriority,
  padding,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { createEdutuWidget } from "./createEdutuWidget";

import type { ChatWidgetProps } from "./ChatWidget";
import { timelineProps } from "./timelineProps";

const DEFAULT_PROPS: ChatWidgetProps = {
  prompt: "Ask me anything…",
};

function ChatWidgetLayout(props: ChatWidgetProps, environment: WidgetEnvironment) {
  "widget";

  const CHAT_LINK = "edutu://chat";

  const dark = environment.colorScheme === "dark";
  const p = dark
    ? { bg: "#251D3B", inset: "#392B54", ink: "#FFF9FF", accent: "#D6BBFF" }
    : { bg: "#F7F2FD", inset: "#EEE2FA", ink: "#281D3E", accent: "#63409D" };

  if (environment.widgetFamily === "accessoryCircular") {
    return (
      <ZStack modifiers={[widgetURL(CHAT_LINK)]}>
        <AccessoryWidgetBackground />
        <Image systemName="bubble.left.and.text.bubble.right.fill" size={18} />
      </ZStack>
    );
  }

  const medium = environment.widgetFamily === "systemMedium";
  const prompt = props.prompt || "What should I focus on next?";
  return (
    <HStack spacing={12} modifiers={[padding({ all: 13 }), background(p.bg), widgetURL(CHAT_LINK)]}>
      <VStack alignment="leading" spacing={7} modifiers={[frame({ maxWidth: 2000, alignment: "leading" })]}>
        <HStack spacing={6}>
          <Image systemName="bubble.left" size={13} color={p.accent}
            modifiers={[frame({ width: 23, height: 23 }), background(p.inset), cornerRadius(7)]} />
          <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>Ask Edutu</Text>
        </HStack>
        <Spacer minLength={0} />
        <Text modifiers={[font({ size: medium ? 17 : 14, weight: "bold" }), foregroundStyle(p.ink),
          lineLimit(3), layoutPriority(1)]}>{prompt}</Text>
        <Spacer minLength={0} />
        <HStack spacing={5}>
          <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>Open chat</Text>
          <Image systemName="arrow.right" size={10} color={p.accent} />
        </HStack>
      </VStack>
      {medium && props.mascotUri ? (
        <Image uiImage={props.mascotUri} modifiers={[resizable(), aspectRatio({ contentMode: "fit" }), frame({ width: 88, height: 110 })]} />
      ) : null}
    </HStack>
  );
}

const ChatWidget = createEdutuWidget<ChatWidgetProps>("ChatWidget", ChatWidgetLayout);

ChatWidget.updateSnapshot(DEFAULT_PROPS);

export function updateChatWidget(props: ChatWidgetProps) {
  ChatWidget.updateSnapshot(timelineProps({ ...DEFAULT_PROPS, ...props }));
}

export default ChatWidget;
