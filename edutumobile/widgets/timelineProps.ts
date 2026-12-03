/** WidgetKit stores props in UserDefaults, whose property lists cannot contain null. */
export function timelineProps<T extends object>(props: T): T {
  return JSON.parse(JSON.stringify(props, (_key, value) => value ?? undefined)) as T;
}

/** Keep the last timeline when iOS launches the JS bundle for background work. */
export function seedWidgetTimeline<T extends object>(
  widget: { getTimeline(): Promise<unknown[]>; updateSnapshot(props: T): void },
  props: T,
): () => void {
  let replaced = false;
  void widget.getTimeline().then((entries) => {
    if (!replaced && entries.length === 0) widget.updateSnapshot(props);
  }).catch(() => undefined);
  return () => { replaced = true; };
}
