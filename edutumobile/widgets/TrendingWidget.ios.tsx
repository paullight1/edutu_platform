import { HStack, Image, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  background,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  layoutPriority,
  cornerRadius,
  padding,
  truncationMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { createEdutuWidget } from "./createEdutuWidget";

import type { TrendingWidgetItem, TrendingWidgetProps } from "./TrendingWidget";
import { timelineProps } from "./timelineProps";

const DEFAULT_PROPS: TrendingWidgetProps = {
  items: [],
};

function TrendingWidgetLayout(props: TrendingWidgetProps, environment: WidgetEnvironment) {
  "widget";

  const TRENDING_LINK = "edutu://opportunities";

  function palette(dark: boolean) {
    return dark
      ? { bg: "#262119", inset: "#3E3020", ink: "#FFF9ED", sub: "#D9CBB5", accent: "#FFD19C" }
      : { bg: "#FFF8EE", inset: "#F9EAD3", ink: "#322719", sub: "#62513B", accent: "#854415" };
  }

  function urgencyInk(tone: string | undefined, dark: boolean) {
    if (tone === "red") return dark ? "#FFA7AC" : "#A72434";
    return tone === "amber" ? palette(dark).accent : palette(dark).sub;
  }

  function Header({ dark }: { dark: boolean }) {
    const p = palette(dark);
    return (
      <HStack spacing={6}>
        <Image systemName="flame" size={13} color={p.accent}
          modifiers={[frame({ width: 23, height: 23 }), background(p.inset), cornerRadius(7)]} />
        <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>Trending</Text>
        <Spacer minLength={0} />
      </HStack>
    );
  }

  function SystemSmall(props: TrendingWidgetProps & { dark: boolean }) {
    const p = palette(props.dark);
    const hero = props.items[0];
    return (
      <VStack alignment="leading" spacing={7}
        modifiers={[padding({ all: 13 }), background(p.bg), widgetURL(hero?.deepLink || TRENDING_LINK)]}>
        <Header dark={props.dark} />
        <Spacer minLength={0} />
        <Text modifiers={[font({ size: 14, weight: "bold" }), foregroundStyle(p.ink), lineLimit(3),
          truncationMode("tail"), layoutPriority(1)]}>{hero?.title || "Explore opportunities"}</Text>
        <Spacer minLength={0} />
        <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(urgencyInk(hero?.tone, props.dark)), lineLimit(1)]}>
          {hero ? hero.deadline : "Browse Edutu"}
        </Text>
      </VStack>
    );
  }

  function TrendRow({ item, rank, dark }: { item: TrendingWidgetItem; rank: number; dark: boolean }) {
    const p = palette(dark);
    return (
      <Link destination={item.deepLink || TRENDING_LINK}>
        <HStack alignment="center" spacing={8} modifiers={[frame({ maxWidth: 2000, minHeight: 32, alignment: "leading" })]}>
          <Text modifiers={[font({ size: 14, weight: "bold" }), foregroundStyle(p.accent),
            frame({ width: 26, height: 26 }), background(p.inset), cornerRadius(7)]}>{`${rank}`}</Text>
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(p.ink), lineLimit(1), truncationMode("tail")]}>
              {item.title}
            </Text>
            <Text modifiers={[font({ size: 11 }), foregroundStyle(p.sub), lineLimit(1), truncationMode("tail")]}>
              {item.organization}
            </Text>
          </VStack>
          <Spacer minLength={0} />
          <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(urgencyInk(item.tone, dark)), lineLimit(1)]}>
            {item.deadline}
          </Text>
        </HStack>
      </Link>
    );
  }

  function TrendList(props: TrendingWidgetProps & { dark: boolean; maxRows: number }) {
    const p = palette(props.dark);
    if (!props.items.length) return <SystemSmall {...props} />;
    return (
      <VStack alignment="leading" spacing={7} modifiers={[padding({ all: 13 }), background(p.bg), widgetURL(TRENDING_LINK)]}>
        <Header dark={props.dark} />
        {props.items.slice(0, props.maxRows).map((item, index) => (
          <TrendRow key={`${item.deepLink}-${index}`} item={item} rank={index + 1} dark={props.dark} />
        ))}
        <Spacer minLength={0} />
      </VStack>
    );
  }

  const merged = props;
  const dark = environment.colorScheme === "dark";

  if (environment.widgetFamily === "systemSmall") {
    return <SystemSmall {...merged} dark={dark} />;
  }

  if (environment.widgetFamily === "systemMedium") {
    return <TrendList {...merged} dark={dark} maxRows={3} />;
  }

  return <TrendList {...merged} dark={dark} maxRows={5} />;
}

const TrendingWidget = createEdutuWidget<TrendingWidgetProps>("TrendingWidget", TrendingWidgetLayout);

TrendingWidget.updateSnapshot(DEFAULT_PROPS);

export function updateTrendingWidget(props: TrendingWidgetProps) {
  TrendingWidget.updateSnapshot(timelineProps({ ...DEFAULT_PROPS, ...props }));
}

export function updateTrendingWidgetTimeline(
  entries: Array<{ date: Date; props: TrendingWidgetProps }>,
) {
  if (!entries.length) {
    TrendingWidget.updateSnapshot(DEFAULT_PROPS);
    return;
  }
  TrendingWidget.updateTimeline(
    entries.map((entry) => ({
      date: entry.date,
      props: timelineProps({ ...DEFAULT_PROPS, ...entry.props }),
    })),
  );
}

export default TrendingWidget;
