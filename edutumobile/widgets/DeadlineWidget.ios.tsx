import { AccessoryWidgetBackground, HStack, Image, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  aspectRatio,
  background,
  clipped,
  resizable,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  layoutPriority,
  monospacedDigit,
  padding,
  truncationMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import type { WidgetEnvironment } from "expo-widgets";
import { createEdutuWidget } from "./createEdutuWidget";

import type { DeadlineWidgetItem, DeadlineWidgetProps } from "./DeadlineWidget";
import { seedWidgetTimeline, timelineProps } from "./timelineProps";

const DEFAULT_PROPS: DeadlineWidgetProps = {
  items: [],
  emptyText: "No deadlines yet",
};

function DeadlineWidgetLayout(props: DeadlineWidgetProps, environment: WidgetEnvironment) {
  "widget";

  const DEADLINES_LINK = "edutu://deadlines";

  function palette(dark: boolean) {
    return dark
      ? { bg: "#251B24", bgInset: "#382737", ink: "#FFF7FA", sub: "#DCC5D2", accent: "#FFB7C3" }
      : { bg: "#FFF6F5", bgInset: "#F9E6E6", ink: "#30202A", sub: "#634450", accent: "#97344C" };
  }

  function urgencyInk(tone: string | undefined, dark: boolean): string {
    if (tone === "red") return dark ? "#FFA7AC" : "#A72434";
    if (tone === "amber") return dark ? "#FFD194" : "#854415";
    return palette(dark).sub;
  }

  function Header({ dark }: { dark: boolean }) {
    const p = palette(dark);
    return (
      <HStack spacing={6}>
        <Image systemName="calendar" size={13} color={p.accent}
          modifiers={[frame({ width: 23, height: 23 }), background(p.bgInset), cornerRadius(7)]} />
        <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent), lineLimit(1)]}>Deadlines</Text>
        <Spacer minLength={0} />
      </HStack>
    );
  }

  /** The calendar block on the left of each agenda row: month over day. */
  function DateRail({ item, dark }: { item: DeadlineWidgetItem; dark: boolean }) {
    const p = palette(dark);
    return (
      <VStack
        alignment="center"
        spacing={0}
        modifiers={[
          padding({ horizontal: 6, vertical: 5 }),
          background(p.bgInset),
          cornerRadius(10),
          frame({ width: 40 }),
        ]}
      >
        <Text modifiers={[font({ size: 9, weight: "semibold" }), foregroundStyle(p.sub), lineLimit(1)]}>
          {item.dateMonth || "Date"}
        </Text>
        <Text modifiers={[font({ size: 16, weight: "bold" }), foregroundStyle(p.ink), lineLimit(1)]}>
          {item.dateDay || "—"}
        </Text>
      </VStack>
    );
  }

  function AgendaRow({ item, dark }: { item: DeadlineWidgetItem; dark: boolean }) {
    const p = palette(dark);
    const status = item.kind === "applied" ? "Applied" : "Saved";
    const organization = item.organization.trim();
    const showOrganization = organization && !["unknown", "edutu"].includes(organization.toLowerCase());
    return (
      <Link destination={item.deepLink || DEADLINES_LINK}>
        <HStack alignment="center" spacing={8} modifiers={[frame({ maxWidth: 2000, alignment: "leading" })]}>
          <DateRail item={item} dark={dark} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(p.ink), lineLimit(2), truncationMode("tail")]}>
              {item.title}
            </Text>
            <Text modifiers={[font({ size: 10 }), foregroundStyle(p.sub), lineLimit(1), truncationMode("tail")]}>
              {showOrganization ? `${status} · ${organization}` : status}
            </Text>
          </VStack>
          <Spacer />
          <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(urgencyInk(item.tone, dark)), lineLimit(1)]}>
            {item.deadline}
          </Text>
        </HStack>
      </Link>
    );
  }

  function EmptyState({ props, dark }: { props: DeadlineWidgetProps; dark: boolean }) {
    const p = palette(dark);
    return (
      <VStack
        alignment="leading"
        spacing={8}
        modifiers={[padding({ all: 14 }), background(p.bg), widgetURL("edutu://opportunities")]}
      >
        <Header dark={dark} />
        <Spacer />
        <Text modifiers={[font({ size: 14, weight: "bold" }), foregroundStyle(p.ink), lineLimit(2)]}>
          {props.emptyText || "No deadlines yet"}
        </Text>
        <Text modifiers={[font({ size: 11 }), foregroundStyle(p.sub), lineLimit(2)]}>
          Save or apply to opportunities to track them here.
        </Text>
      </VStack>
    );
  }

  function Cover(props: DeadlineWidgetProps & { dark: boolean; wide?: boolean; inset?: boolean }) {
    const hero = props.items[0];
    if (!hero) return <EmptyState props={props} dark={props.dark} />;
    const days = hero.daysLeft;
    const ink = urgencyInk(hero.tone, true);
    const destination = hero.deepLink || DEADLINES_LINK;
    const cover = (
      <VStack alignment="leading" spacing={5} modifiers={[padding({ all: 13 }),
        frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: props.inset ? 130 : 2000, alignment: "leading" }), layoutPriority(1)]}>
        <HStack spacing={5}>
          <Image systemName="calendar" size={12} color="#FF909C" />
          <Text modifiers={[font({ size: 11, weight: "bold" }), foregroundStyle("#FFFFFF"), lineLimit(1)]}>Deadlines</Text>
          <Spacer minLength={0} />
          {hero.dateDay && hero.dateMonth ? (
            <Text modifiers={[font({ size: 10, weight: "semibold" }), foregroundStyle("#FFFFFF"),
              padding({ horizontal: 6, vertical: 3 }), background("#12101699"), cornerRadius(5), lineLimit(1)]}>
              {`${hero.dateDay} ${hero.dateMonth}`}
            </Text>
          ) : null}
        </HStack>
        <Spacer minLength={0} />
        <Text modifiers={[font({ size: props.wide ? 17 : 14, weight: "bold" }), foregroundStyle("#FFFFFF"),
          lineLimit(props.wide ? 2 : 3), truncationMode("tail"), layoutPriority(1)]}>{hero.title}</Text>
        <HStack alignment="lastTextBaseline" spacing={4}>
          {typeof days === "number" && days > 1 ? (
            <>
              <Text modifiers={[font({ size: 23, weight: "bold" }), foregroundStyle(ink), lineLimit(1), monospacedDigit()]}>
                {`${days}`}
              </Text>
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(ink), lineLimit(1)]}>days left</Text>
            </>
          ) : (
            <Text modifiers={[font({ size: 13, weight: "bold" }), foregroundStyle(ink), lineLimit(1)]}>{hero.deadline}</Text>
          )}
          <Spacer minLength={0} />
          {props.wide && !props.inset ? (
            <Link destination={DEADLINES_LINK}>
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle("#FFFFFF"),
                padding({ horizontal: 7, vertical: 5 }), background("#12101699"), cornerRadius(6)]}>View agenda</Text>
            </Link>
          ) : null}
        </HStack>
      </VStack>
    );

    return (
      <ZStack modifiers={[background("#3C202A"), clipped(), ...(props.inset ? [] : [widgetURL(destination)])]}>
        {hero.imageUri ? (
          <Image uiImage={hero.imageUri} modifiers={[resizable(), aspectRatio({ contentMode: "fill" }),
            frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: 2000 }), clipped()]} />
        ) : null}
        <Spacer modifiers={[frame({ minWidth: 0, maxWidth: 2000, minHeight: 0, maxHeight: 2000 }), background({
          type: "linearGradient",
          colors: props.wide ? ["#10090EF5", "#110B12AE", "#1008106E"] : ["#12091045", "#120A117D", "#10090EFA"],
          startPoint: props.wide ? { x: 0, y: 1 } : { x: 0.5, y: 0 },
          endPoint: props.wide ? { x: 1, y: 0 } : { x: 0.5, y: 0.78 },
        })]} />
        {cover}
      </ZStack>
    );
  }

  function Agenda(props: DeadlineWidgetProps & { dark: boolean; maxRows: number }) {
    if (!props.items.length) return <EmptyState props={props} dark={props.dark} />;
    const hero = props.items[0];
    const withCover = props.maxRows > 2 && Boolean(hero.imageUri);
    const dark = withCover || props.dark;
    const p = palette(dark);
    const rows = withCover ? props.items.slice(1, 4) : props.items.slice(0, props.maxRows);
    return (
      <VStack alignment="leading" spacing={8}
        modifiers={[padding({ all: 13 }), background(p.bg), widgetURL(DEADLINES_LINK)]}>
        {withCover ? (
          <Link destination={hero.deepLink || DEADLINES_LINK}>
            <ZStack modifiers={[frame({ maxWidth: 2000, height: 130 }), cornerRadius(12), clipped()]}>
              <Cover {...props} dark wide inset />
            </ZStack>
          </Link>
        ) : <Header dark={dark} />}
        {rows.map((item, index) => (
          <AgendaRow key={`${item.deepLink}-${index}`} item={item} dark={dark} />
        ))}
        <Spacer minLength={0} />
        {props.items.length < props.maxRows || withCover ? (
          <Link destination={DEADLINES_LINK}>
            <HStack spacing={5}>
              <Text modifiers={[font({ size: 11, weight: "semibold" }), foregroundStyle(p.accent)]}>View deadlines</Text>
              <Image systemName="arrow.right" size={10} color={p.accent} />
            </HStack>
          </Link>
        ) : null}
      </VStack>
    );
  }

  const merged = props;
  const dark = environment.colorScheme === "dark";

  if (environment.widgetFamily === "accessoryRectangular") {
    const hero = merged.items[0];
    return (
      <ZStack modifiers={[widgetURL(hero?.deepLink || DEADLINES_LINK)]}>
        <AccessoryWidgetBackground />
        <VStack alignment="leading" spacing={2} modifiers={[padding({ horizontal: 8, vertical: 4 })]}>
          <Text modifiers={[font({ size: 12, weight: "bold" }), lineLimit(2), truncationMode("tail")]}>
            {hero ? hero.title : "No deadlines yet"}
          </Text>
          <Text modifiers={[font({ size: 11 }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>
            {hero ? hero.deadline : "Save opportunities"}
          </Text>
        </VStack>
      </ZStack>
    );
  }

  if (environment.widgetFamily === "systemSmall") {
    return <Cover {...merged} dark={dark} />;
  }

  if (environment.widgetFamily === "systemMedium") {
    return merged.items.length === 1 ? <Cover {...merged} dark={dark} wide /> : <Agenda {...merged} dark={dark} maxRows={2} />;
  }

  return <Agenda {...merged} dark={dark} maxRows={5} />;
}

const DeadlineWidget = createEdutuWidget<DeadlineWidgetProps>("DeadlineWidget", DeadlineWidgetLayout);

const cancelSeed = seedWidgetTimeline(DeadlineWidget, DEFAULT_PROPS);

export function updateDeadlineWidget(props: DeadlineWidgetProps) {
  cancelSeed();
  DeadlineWidget.updateSnapshot(timelineProps({ ...DEFAULT_PROPS, ...props }));
}

export function updateDeadlineWidgetTimeline(
  entries: Array<{ date: Date; props: DeadlineWidgetProps }>,
) {
  cancelSeed();
  if (!entries.length) {
    DeadlineWidget.updateSnapshot(DEFAULT_PROPS);
    return;
  }
  DeadlineWidget.updateTimeline(
    entries.map((entry) => ({
      date: entry.date,
      props: timelineProps({ ...DEFAULT_PROPS, ...entry.props }),
    })),
  );
}

export default DeadlineWidget;
