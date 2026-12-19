// The guide being followed: which one, its per-guide ticks, and the step to go to next.

import { createMemo, createSignal, untrack } from "solid-js";
import { currentStep, decodeGuide, guideKey, parseGuide, stepStatus, type Guide, type StepCtx } from "./guide.ts";

export type GuideDeps = {
  storage: { get: <T>(key: string, fallback: T) => T; set: (key: string, value: unknown) => void };
  location: { hash: string; search: string };
  fetchJson: (path: string) => Promise<unknown>;
  isFound: (id: string) => boolean;
  toggleFound: (id: string) => boolean;
  /** The current id of a location, following merges, or undefined once it is gone. */
  resolve: (id: string) => string | undefined;
  /** Whether a location's category is tracked as found. */
  trackable: (id: string) => boolean;
  focus: (id: string) => void;
  flyTo: (x: number, y: number) => void;
  /** Opens the panel on the Guides tab, for a step with no spot on the map. */
  showPanel: () => void;
};

/** inline is the #guide= code a link's own guide came in, kept so the address bar can keep it. */
type Followed = { guide: Guide; slug?: string; inline?: string };
const TICKS = "guide-ticks";

export function createGuideStore(deps: GuideDeps) {
  const [followed, setFollowed] = createSignal<Followed>();
  const [error, setError] = createSignal<"broken" | "missing">();
  // The step the Guides tab scrolls to and highlights. A fresh object each time, so the same step scrolls again.
  const [shown, setShown] = createSignal<{ i: number }>();
  // Corrupt storage (not a plain object of number arrays) counts as no ticks.
  const stored = deps.storage.get<unknown>(TICKS, {});
  let latest: Record<string, number[]> =
    typeof stored === "object" &&
    stored !== null &&
    !Array.isArray(stored) &&
    Object.values(stored).every((v) => Array.isArray(v) && v.every((n) => typeof n === "number"))
      ? (stored as Record<string, number[]>)
      : {};
  const [ticks, setTicks] = createSignal(latest);
  const key = createMemo(() => {
    const f = followed();
    return f ? guideKey(f.guide) : "";
  });

  // isFound reads state.found, so statuses follow found changes.
  const ctx = (): StepCtx => ({
    resolve: deps.resolve,
    trackable: deps.trackable,
    found: deps.isFound,
    ticked: new Set(ticks()[key()]),
  });
  const statuses = createMemo(() => {
    const f = followed();
    return f ? f.guide.steps.map((s, i) => stepStatus(s, i, ctx())) : [];
  });
  const current = createMemo(() => {
    const f = followed();
    return f ? currentStep(f.guide, ctx()) : -1;
  });

  function follow(guide: Guide, slug?: string, inline?: string) {
    setError(undefined);
    setShown(undefined);
    setFollowed({ guide, slug, inline });
  }

  function go(i: number) {
    const step = untrack(followed)?.guide.steps[i];
    if (!step || untrack(statuses)[i] === "removed") return;
    if ("id" in step) deps.focus(step.id);
    else if (step.x !== undefined && step.y !== undefined) deps.flyTo(step.x, step.y);
    else {
      setShown({ i });
      deps.showPanel();
    }
  }

  return {
    followed,
    error,
    shown,
    statuses,
    current,
    follow,
    stop: () => setFollowed(undefined),
    async load() {
      const { hash, search } = deps.location;
      const inline = /^#guide=(.+)$/.exec(hash)?.[1];
      if (inline !== undefined) {
        const g = await decodeGuide(inline);
        if (g) follow(g, undefined, inline);
        else setError("broken");
        return;
      }
      const slug = new URLSearchParams(search).get("guide");
      if (!slug) return;
      let g: Guide | undefined;
      try {
        g = /^[\w-]+$/.test(slug) ? parseGuide(await deps.fetchJson(`guides/${slug}.json`)) : undefined;
      } catch {
        g = undefined;
      }
      if (g) follow(g, slug);
      else setError("missing");
    },
    tick(i: number) {
      const f = untrack(followed);
      const step = f?.guide.steps[i];
      if (!f || !step || untrack(statuses)[i] === "removed") return;
      if ("id" in step) {
        const id = deps.resolve(step.id);
        if (id !== undefined && deps.trackable(id)) return void deps.toggleFound(id);
      }
      // Read from latest, not the signal: Solid batches writes, so a second tick in one batch would lose the first.
      const k = untrack(key);
      const set = new Set(latest[k]);
      if (!set.delete(i)) set.add(i);
      latest = { ...latest, [k]: [...set].sort((a, b) => a - b) };
      setTicks(latest);
      deps.storage.set(TICKS, latest);
    },
    /** Whether a location is a step of the guide being followed. */
    includes(id: string) {
      const now = deps.resolve(id);
      return !!untrack(followed)?.guide.steps.some((s) => "id" in s && deps.resolve(s.id) === now);
    },
    /** Goes to one step: its location's popup, a note's spot on the map, or a note without one in the Guides tab. */
    go,
    /**
     * Goes to the first step still to do. From a location's popup (fromId): when that location is the
     * current step, the next one to do after it, so the button never reopens the same popup.
     */
    next(fromId?: string) {
      const f = untrack(followed);
      const cur = untrack(current);
      const step = f?.guide.steps[cur];
      if (f && step && fromId !== undefined && "id" in step && deps.resolve(step.id) === deps.resolve(fromId)) {
        const after = untrack(statuses).findIndex((s, i) => i > cur && s === "todo");
        if (after >= 0) return go(after);
      }
      go(cur);
    },
  };
}
