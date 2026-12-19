import { describe, expect, it } from "vitest";
import { buildGuideIndex, buildGuidePage } from "./export-guides";
import { PREFIX, pageLang } from "./page-lang";
import type { Guide } from "../src/guide";

const site = "https://example.github.io/gta6";
const guide: Guide = {
  v: 1,
  title: "Fast <b>run</b> & more",
  author: 'Ann "A" <i>',
  intro: "Intro <script>alert(1)</script>",
  lang: "pt",
  license: "CC-BY-4.0",
  steps: [{ id: "L13", tip: "Tip <img src=x>" }, { id: "L99" }, { note: "Note <u>here</u>", x: 1, y: 2 }],
};
const items = new Map([
  ["L13", { name: "Albany <Hotel>", hasPage: true }],
  ["L99", { name: "Hidden", hasPage: false }],
]);
const en = pageLang("en");
const page = buildGuidePage("fast-run", guide, items, site, en);

describe("buildGuidePage", () => {
  it("escapes HTML in title, intro, tips and notes", () => {
    for (const raw of ["<b>run</b>", "<script>", "<img src=x>", "<u>here</u>", '"A" <i>', "<Hotel>"]) {
      expect(page).not.toContain(raw);
    }
    expect(page).toContain("Fast &lt;b&gt;run&lt;/b&gt; &amp; more");
    expect(page).toContain("Note &lt;u&gt;here&lt;/u&gt;");
  });

  it("marks guide text with its own language", () => {
    expect(page).toContain('<h1 lang="pt" dir="auto">');
  });

  it("links /l/<id>/ only when the page exists", () => {
    expect(page).toContain('href="../../l/L13/"');
    expect(page).not.toContain("/L99/");
    expect(page).toContain("Hidden");
  });

  it("uses the language prefix and lists hreflang for every language", () => {
    const pt = buildGuidePage("fast-run", guide, items, site, pageLang("pt"));
    expect(pt).toContain(`<link rel="canonical" href="${site}/pt-pt/g/fast-run/">`);
    expect(pt).toContain("lang=pt&amp;guide=fast-run");
    expect(page).toContain('href="../../?guide=fast-run"');
    for (const p of Object.values(PREFIX)) expect(pt).toContain(`href="${site}/${p}g/fast-run/"`);
    expect(pt).toContain('hreflang="x-default"');
    expect(buildGuidePage("a", guide, items, site, pageLang("ar"))).toContain('dir="rtl"');
  });
});

describe("buildGuideIndex", () => {
  it("lists every guide sorted by title", () => {
    const g = (title: string): Guide => ({ ...guide, title });
    const html = buildGuideIndex(
      [
        { slug: "b", guide: g("Zeta") },
        { slug: "a", guide: g("Alpha") },
      ],
      site,
      en,
    );
    expect(html.indexOf("Alpha")).toBeGreaterThan(0);
    expect(html.indexOf("Alpha")).toBeLessThan(html.indexOf("Zeta"));
    expect(html).toContain('href="../g/a/"');
    expect(html).toContain(`${site}/guides/`);
  });
});
