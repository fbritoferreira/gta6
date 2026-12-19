import { describe, expect, it } from "vitest";
import { createRoot, createSignal, flush } from "solid-js";
import { encodeGuide, guideKey, type Guide } from "./guide.ts";
import { createGuideStore, type GuideDeps } from "./guideState";

const guide: Guide = {
  v: 1,
  title: "T",
  author: "A",
  lang: "en",
  steps: [{ id: "a" }, { id: "b" }, { note: "n", x: 1, y: 2 }],
};

function setup(over: Partial<GuideDeps> = {}, disk: Record<string, unknown> = {}) {
  const [found, setFound] = createSignal(new Set<string>());
  const calls: string[] = [];
  const deps: GuideDeps = {
    storage: { get: (k, f) => (disk[k] as never) ?? f, set: (k, v) => void (disk[k] = v) },
    location: { hash: "", search: "" },
    fetchJson: () => Promise.resolve(undefined),
    isFound: (id) => found().has(id),
    toggleFound: (id) => {
      const next = new Set(found());
      if (!next.delete(id)) next.add(id);
      setFound(next);
      return next.has(id);
    },
    resolve: (id) => id,
    trackable: (id) => id === "a",
    focus: (id) => void calls.push(`focus ${id}`),
    flyTo: (x, y) => void calls.push(`fly ${x},${y}`),
    showPanel: () => void calls.push("panel"),
    ...over,
  };
  return { store: createRoot(() => createGuideStore(deps)), disk, calls, found };
}

describe("guide store", () => {
  it("ticking a non-trackable step persists under guide-ticks and survives re-creation", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.tick(1);
    flush();
    expect(a.disk["guide-ticks"]).toEqual({ [guideKey(guide)]: [1] });
    const b = setup({}, a.disk);
    b.store.follow(guide);
    flush();
    expect(b.store.statuses()).toEqual(["todo", "done", "todo"]);
  });

  it("ticking a trackable pin step changes found, not guide-ticks", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.tick(0);
    flush();
    expect(a.found().has("a")).toBe(true);
    expect(a.disk["guide-ticks"]).toBeUndefined();
    expect(a.store.statuses()[0]).toBe("done");
    expect(a.store.current()).toBe(1);
  });

  it("load() with #guide=garbage sets error broken and no guide", async () => {
    const a = setup({ location: { hash: "#guide=garbage", search: "" } });
    await a.store.load();
    expect(a.store.error()).toBe("broken");
    expect(a.store.followed()).toBeUndefined();
  });

  it("load() follows a valid #guide=", async () => {
    const a = setup({ location: { hash: `#guide=${await encodeGuide(guide)}`, search: "" } });
    await a.store.load();
    expect(a.store.followed()?.guide).toEqual(guide);
    expect(a.store.error()).toBeUndefined();
  });

  it("load() fetches ?guide=slug, and reports an unknown slug as missing", async () => {
    const paths: string[] = [];
    const fetchJson = (p: string) => (paths.push(p), Promise.resolve(p === "guides/ok.json" ? guide : undefined));
    const ok = setup({ location: { hash: "", search: "?guide=ok" }, fetchJson });
    await ok.store.load();
    expect(ok.store.followed()).toEqual({ guide, slug: "ok" });
    const bad = setup({ location: { hash: "", search: "?guide=nope" }, fetchJson });
    await bad.store.load();
    expect(bad.store.error()).toBe("missing");
    expect(paths).toEqual(["guides/ok.json", "guides/nope.json"]);
  });

  it("next() focuses a pin step, flies to a placed note, and does nothing when finished", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.next();
    expect(a.calls).toEqual(["focus a"]);
    a.store.tick(0);
    a.store.tick(1);
    flush();
    a.store.next();
    expect(a.calls).toEqual(["focus a", "fly 1,2"]);
    a.store.tick(2);
    flush();
    a.store.next();
    expect(a.calls).toHaveLength(2);
  });

  it("stop() clears the followed guide", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.stop();
    flush();
    expect(a.store.followed()).toBeUndefined();
  });

  it("two ticks in one batch both stick", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.tick(1);
    a.store.tick(2);
    flush();
    expect(a.store.statuses()).toEqual(["todo", "done", "done"]);
  });

  it("ticking a removed step does nothing", () => {
    const a = setup({ resolve: (id) => (id === "b" ? undefined : id) });
    a.store.follow(guide);
    flush();
    a.store.tick(1);
    flush();
    expect(a.disk["guide-ticks"]).toBeUndefined();
    expect(a.store.statuses()[1]).toBe("removed");
  });

  it("corrupt stored ticks read as none", () => {
    for (const bad of ["x", [1], { k: "no" }, { k: ["no"] }, null]) {
      const a = setup({}, { "guide-ticks": bad });
      a.store.follow(guide);
      flush();
      expect(a.store.statuses()).toEqual(["todo", "todo", "todo"]);
    }
  });

  it("next(id) from the current step's own location goes on to the next one to do", () => {
    const a = setup();
    a.store.follow(guide);
    flush();
    a.store.next("a");
    a.store.next("b");
    a.store.next();
    expect(a.calls).toEqual(["focus b", "focus a", "focus a"]);
  });

  it("next() and go() on a note with no spot open the Guides tab on that step and leave the map", () => {
    const a = setup();
    a.store.follow({ ...guide, steps: [{ note: "first" }, { id: "a" }, { note: "last" }] });
    flush();
    a.store.next();
    flush();
    expect(a.calls).toEqual(["panel"]);
    const first = a.store.shown();
    expect(first?.i).toBe(0);
    a.store.go(2);
    a.store.go(2);
    flush();
    expect(a.calls).toEqual(["panel", "panel", "panel"]);
    expect(a.store.shown()?.i).toBe(2);
    expect(a.store.shown()).not.toBe(first);
  });
});
