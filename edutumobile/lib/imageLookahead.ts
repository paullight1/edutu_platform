// Replace a stale scroll window immediately. Native reads already started may
// finish, but no more than two can run at the same time.
export function createImageLookahead(prefetch: (url: string) => Promise<boolean>) {
  let next: string[] = [];
  let enabled = false;
  const running = new Set<string>();
  const warmed = new Set<string>();
  function fill() {
    while (enabled && running.size < 2 && next.length) {
      const url = next.shift()!;
      if (running.has(url) || warmed.has(url)) continue;
      running.add(url);
      void prefetch(url).then(ok => {
        if (ok) {
          warmed.add(url);
          if (warmed.size > 64) warmed.delete(warmed.values().next().value!);
        }
      }).catch(() => {}).finally(() => { running.delete(url); fill(); });
    }
  }
  return {
    focus() { enabled = true; fill(); },
    blur() { enabled = false; next = []; },
    show(urls: string[]) { next = [...new Set(urls)].slice(0, 3); fill(); },
  };
}
