import { AccessoryWidgetBackground, HStack, Image, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  aspectRatio,
  background,
  clipped,
  resizable,
  accessibilityLabel,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  layoutPriority,
  padding,
  truncationMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { createEdutuWidget } from "./createEdutuWidget";

import type { OpportunityWidgetItem, OpportunityWidgetProps } from "./OpportunityWidget";
import { seedWidgetTimeline, timelineProps } from "./timelineProps";

const DEFAULT_OPPORTUNITY: OpportunityWidgetProps = {
  title: "Find opportunities",
  provider: "Edutu",
  deadline: "Open now",
  category: "Opportunity",
  location: "Global",
  tone: "slate",
  deepLink: "edutu://opportunities",
  items: [],
};

function OpportunityWidgetLayout(props: OpportunityWidgetProps, environment: WidgetEnvironment) {
  "widget";

  const palette = { bg: "#131218", inset: "#272530", ink: "#F8F5FA", sub: "#CCC5D5", accent: "#E0CBFF" };

  function urgencyInk(tone?: string) {
    if (tone === "red") return "#FFACB1";
    if (tone === "amber") return "#FFD194";
    return palette.sub;
  }

  function getWidgetItems(props: OpportunityWidgetProps): OpportunityWidgetItem[] {
    const items = props.items?.length
      ? props.items
      : [{
        title: props.title,
        imageUri: props.imageUri,
        provider: props.provider,
        deadline: props.deadline,
        category: props.category,
        location: props.location,
        match: props.match,
        urgent: props.urgent,
        tone: props.tone,
        daysLeft: props.daysLeft,
        deepLink: props.deepLink,
        saveLink: props.saveLink,
      }];

    return items.slice(0, 6);
  }

  function getWidgetLink(props: OpportunityWidgetProps, fallbackItem?: OpportunityWidgetItem): string {
    return fallbackItem?.deepLink || props.deepLink || "edutu://opportunities";
  }

  function Artwork({ uri, wide }: { uri?: string; wide: boolean }) {
    return (
      <ZStack modifiers={[frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: 2000 }), clipped()]}>
        {uri ? (
          <Image uiImage={uri} modifiers={[resizable(), aspectRatio({ contentMode: "fill" }),
            frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: 2000 }), clipped()]} />
        ) : null}
        <Spacer modifiers={[frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: 2000 }), background({
          type: "linearGradient",
          colors: wide ? ["#08090CF5", "#090A11AF", "#130E1970"] : ["#090A115C", "#090A1166", "#08090CFA"],
          startPoint: wide ? { x: 0, y: 1 } : { x: 0.5, y: 0 },
          endPoint: wide ? { x: 1, y: 0 } : { x: 0.5, y: 0.82 },
        })]} />
      </ZStack>
    );
  }

  function DeadlineLabel({ item, compact }: { item: OpportunityWidgetItem; compact?: boolean }) {
    const ink = urgencyInk(item.tone);
    const days = item.daysLeft;
    const label = compact && typeof days === "number"
      ? days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${days} days`
      : compact && item.deadline === "Rolling deadline" ? "Rolling" : item.deadline;
    return (
      <HStack spacing={4}>
        <Image systemName="clock" size={11} color={ink} />
        <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(ink), lineLimit(1)]}>
          {label}
        </Text>
      </HStack>
    );
  }

  function AccessoryLayout(props: OpportunityWidgetProps, environment: WidgetEnvironment) {
    if (environment.widgetFamily === "accessoryInline") {
      return (
        <Text modifiers={[font({ size: 12, weight: "semibold" }), lineLimit(1)]}>
          {props.deadline} · {props.title}
        </Text>
      );
    }

    if (environment.widgetFamily === "accessoryCircular") {
      const days = props.daysLeft;
      return (
        <ZStack modifiers={[widgetURL(getWidgetLink(props))]}>
          <AccessoryWidgetBackground />
          {typeof days === "number" && days >= 0 ? (
            <VStack alignment="center" spacing={0}>
              <Text modifiers={[font({ size: 20, weight: "bold" }), lineLimit(1)]}>
                {`${days}`}
              </Text>
              <Text modifiers={[font({ size: 9, weight: "semibold" }), lineLimit(1)]}>
                {days === 1 ? "day" : "days"}
              </Text>
            </VStack>
          ) : (
            <Image systemName="graduationcap.fill" size={18} />
          )}
        </ZStack>
      );
    }

    return (
      <ZStack modifiers={[widgetURL(getWidgetLink(props))]}>
        <AccessoryWidgetBackground />
        <VStack alignment="leading" spacing={2} modifiers={[padding({ horizontal: 8, vertical: 4 })]}>
          <Text modifiers={[font({ size: 12, weight: "bold" }), lineLimit(2), truncationMode("tail")]}>
            {props.title}
          </Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>
            {props.deadline}
          </Text>
        </VStack>
      </ZStack>
    );
  }

  function Card(props: OpportunityWidgetProps & { small: boolean; inset?: boolean }) {
    const hero = getWidgetItems(props)[0];
    const hasMatch = Boolean(props.items?.length || hero.deepLink?.startsWith("edutu://opportunity/"));
    const destination = getWidgetLink(props, hero);
    return (
      <ZStack modifiers={[background("#29203D"), clipped(), ...(props.inset ? [] : [widgetURL(destination)])]}>
        <Artwork uri={hero.imageUri} wide={!props.small} />
        <VStack alignment="leading" spacing={6} modifiers={[padding({ all: props.inset ? 10 : 13 }),
          frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: props.inset ? 140 : 2000, alignment: "leading" }),
          layoutPriority(1)]}>
          <HStack spacing={5}>
            <Image systemName="scope" size={12} color="#FF5B68" />
            <Text modifiers={[font({ size: 11, weight: "bold" }), foregroundStyle("#FFFFFF"), lineLimit(1)]}>
              Top Matches
            </Text>
            <Spacer minLength={0} />
            {!props.small && typeof hero.match === "number" ? (
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle("#FFFFFF"),
                padding({ horizontal: 7, vertical: 4 }), background("#090A117D"), cornerRadius(6), lineLimit(1)]}>
                {`${hero.match}% match`}
              </Text>
            ) : null}
          </HStack>
          <Spacer minLength={0} />
          <Text modifiers={[font({ size: props.small ? 15 : 19, weight: "bold" }), foregroundStyle("#FFFFFF"),
            lineLimit(props.small ? 3 : 2), truncationMode("tail"), layoutPriority(1)]}>
            {hasMatch ? hero.title : "Discover your next opportunity"}
          </Text>
          <HStack spacing={6}>
            {hasMatch ? <DeadlineLabel item={hero} compact={props.small} /> : (
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle("#EADFF4"), lineLimit(1)]}>Browse opportunities</Text>
            )}
            <Spacer minLength={0} />
            {props.small && typeof hero.match === "number" ? (
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle("#FFFFFF"), lineLimit(1)]}>
                {`${hero.match}% match`}
              </Text>
            ) : null}
            {!props.small && !props.inset && hero.saveLink ? (
              <SaveLink destination={hero.saveLink} title={hero.title} />
            ) : null}
            {props.inset ? <Image systemName="chevron.right" size={11} color="#FFFFFF" /> : null}
          </HStack>
        </VStack>
      </ZStack>
    );
  }

  function SaveLink({ destination, title, label = "Save" }: { destination: string; title: string; label?: string }) {
    const p = palette;
    return (
      <Link destination={destination} modifiers={[accessibilityLabel(`Save ${title}`)]}>
        <HStack spacing={5} modifiers={[padding({ horizontal: 10 }), frame({ minHeight: 32 }), background(p.inset), cornerRadius(8)]}>
          <Image systemName="bookmark" size={11} color={p.accent} />
          <Text modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(p.accent)]}>{label}</Text>
        </HStack>
      </Link>
    );
  }

  function SystemLarge(props: OpportunityWidgetProps) {
    const p = palette;
    if (!props.items?.length) return <Card {...props} small={false} />;
    return (
      <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 14 }), background(p.bg), widgetURL("edutu://opportunities")]}>
        <Link destination={getWidgetLink(props, props.items[0])}>
          <ZStack modifiers={[frame({ maxWidth: 2000, height: 140 }), cornerRadius(12), clipped()]}>
            <Card {...props} small={false} inset />
          </ZStack>
        </Link>
        {props.items.slice(1, 3).map((item, index) => (
          <HStack key={`${item.deepLink}-${index}`} spacing={6}>
            <Link destination={item.deepLink || "edutu://opportunities"} modifiers={[frame({ maxWidth: 2000, alignment: "leading" })]}>
              <HStack spacing={8}>
                {item.imageUri ? (
                  <Image uiImage={item.imageUri} modifiers={[resizable(), aspectRatio({ contentMode: "fill" }),
                    frame({ width: 38, height: 36 }), clipped(), cornerRadius(6)]} />
                ) : null}
                <VStack alignment="leading" spacing={4} modifiers={[padding({ horizontal: 9, vertical: 6 }), frame({ maxWidth: 2000, alignment: "leading" }), background(p.inset), cornerRadius(8)]}>
                  <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(p.ink), lineLimit(2), truncationMode("tail")]}>
                    {item.title}
                  </Text>
                  <HStack spacing={5}>
                    <DeadlineLabel item={item} />
                    <Spacer minLength={0} />
                    {typeof item.match === "number" ? (
                      <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>
                        {`${item.match}% match`}
                      </Text>
                    ) : null}
                  </HStack>
                </VStack>
              </HStack>
            </Link>
            {item.saveLink ? <SaveLink destination={item.saveLink} title={item.title} /> : null}
          </HStack>
        ))}
        <Spacer minLength={0} />
        <HStack spacing={8}>
          <Link destination="edutu://opportunities">
            <HStack spacing={5}>
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>Browse opportunities</Text>
              <Image systemName="arrow.right" size={10} color={p.accent} />
            </HStack>
          </Link>
          <Spacer minLength={0} />
          {props.items[0].saveLink ? (
            <SaveLink destination={props.items[0].saveLink} title={props.items[0].title} label="Save top match" />
          ) : null}
        </HStack>
      </VStack>
    );
  }

  const opportunity = props;

  if (environment.widgetFamily.startsWith("accessory")) {
    return AccessoryLayout(opportunity, environment);
  }

  if (environment.widgetFamily === "systemSmall") {
    return <Card {...opportunity} small />;
  }

  if (environment.widgetFamily === "systemMedium") {
    return <Card {...opportunity} small={false} />;
  }

  return <SystemLarge {...opportunity} />;
}

const OpportunityWidget = createEdutuWidget<OpportunityWidgetProps>(
  "OpportunityWidget",
  OpportunityWidgetLayout
);

const cancelSeed = seedWidgetTimeline(OpportunityWidget, DEFAULT_OPPORTUNITY);

export function updateOpportunityWidget(props: OpportunityWidgetProps) {
  cancelSeed();
  OpportunityWidget.updateSnapshot(timelineProps({ ...DEFAULT_OPPORTUNITY, ...props }));
}

/**
 * Schedule dated entries so WidgetKit re-renders countdowns on-device at each
 * midnight (no network, no background task needed between syncs).
 */
export function updateOpportunityWidgetTimeline(
  entries: Array<{ date: Date; props: OpportunityWidgetProps }>,
) {
  cancelSeed();
  if (!entries.length) {
    OpportunityWidget.updateSnapshot(DEFAULT_OPPORTUNITY);
    return;
  }
  OpportunityWidget.updateTimeline(
    entries.map((entry) => ({
      date: entry.date,
      props: timelineProps({ ...DEFAULT_OPPORTUNITY, ...entry.props }),
    })),
  );
}

export default OpportunityWidget;
