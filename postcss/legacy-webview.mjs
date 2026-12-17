/**
 * PostCSS plugin: fallbacks for old Android System WebView / iOS WKWebView
 * (roughly Chrome 69–103, Safari 12–15), which are what app wrappers such as
 * Twinr often run on. Tailwind v4 assumes Chrome 111+ / Safari 16.4+.
 *
 * Runs after @tailwindcss/postcss and the cascade-layers flattening.
 *  1. :where() / :is()  → expanded into plain selectors (Chrome < 88 drops them)
 *  2. Rules with several selectors are split, so one selector an old engine
 *     doesn't understand (e.g. :popover-open) can't throw away the whole rule.
 *  3. translate / rotate / scale properties (Chrome < 104) → transform fallback
 *  4. aspect-ratio (Chrome < 88, Safari < 15) → padding-box fallback
 * Modern browsers ignore every fallback (they're inside @supports not (...)).
 */
import selectorParser from "postcss-selector-parser";

const MAX_VARIANTS = 64;

const isMatchesPseudo = (n) => n.type === "pseudo" && (n.value === ":where" || n.value === ":is") && n.nodes.length > 0;
const str = (nodes) => nodes.map((n) => n.toString()).join("");

/**
 * Rewrite one :where()/:is() (the first, innermost-first) in a selector.
 * Returns a list of selectors, or null if it can't be rewritten safely.
 */
function rewriteOnce(selector) {
  let ast;
  try {
    ast = selectorParser().astSync(selector);
  } catch {
    return null;
  }
  if (ast.nodes.length !== 1) return null;
  const top = ast.first;

  // Find an innermost :where/:is directly in the top-level selector.
  const idx = top.nodes.findIndex((n) => isMatchesPseudo(n) && !n.nodes.some((s) => s.nodes.some(isMatchesPseudo)));
  if (idx === -1) {
    // Only nested ones left: rewrite inside the first top-level :where/:is argument.
    const outer = top.nodes.find(isMatchesPseudo);
    if (!outer) return null;
    const args = outer.nodes.map((s) => s.toString().trim());
    const expandedArgs = args.flatMap((a) => expandSelector(a));
    if (expandedArgs.some((a) => /:(where|is)\(/.test(a))) return null;
    return [selector.replace(outer.toString(), `${outer.value}(${expandedArgs.join(",")})`)];
  }

  const target = top.nodes[idx];
  // Compound = nodes between combinators around the target.
  let start = idx;
  while (start > 0 && top.nodes[start - 1].type !== "combinator") start--;
  let end = idx;
  while (end < top.nodes.length - 1 && top.nodes[end + 1].type !== "combinator") end++;
  const before = top.nodes.slice(0, start);
  const compoundRest = top.nodes.slice(start, end + 1).filter((n) => n !== target);
  const after = top.nodes.slice(end + 1);

  const results = [];
  for (const arg of target.nodes) {
    const argNodes = arg.nodes.filter((n, i, a) => !(n.type === "combinator" && n.value.trim() === "" && (i === 0 || i === a.length - 1)));
    const hasCombinator = argNodes.some((n) => n.type === "combinator");
    if (!hasCombinator) {
      // Simple compound: merge into the surrounding compound. Type/universal first.
      const merged = [...argNodes, ...compoundRest];
      const tags = merged.filter((n) => n.type === "tag");
      if (tags.length > 1) return null;
      const others = merged.filter((n) => n.type !== "tag" && n.type !== "universal");
      const compound = [...tags, ...others];
      results.push(str(before) + (compound.length ? str(compound) : "*") + str(after));
    } else if (compoundRest.length === 0) {
      // The pseudo is the whole compound: splice the complex selector in.
      results.push(str(before) + str(argNodes) + str(after));
    } else {
      // X:is(B <comb> C)  ==  B <comb> C·X  — the rest of the compound joins the
      // argument's last compound (covers group-*/peer-* and space-y/divide-y).
      if (before.length) return null;
      let lastStart = argNodes.length - 1;
      while (lastStart > 0 && argNodes[lastStart - 1].type !== "combinator") lastStart--;
      const lastCompound = argNodes.slice(lastStart).filter((n) => n.type !== "universal");
      const restTags = compoundRest.filter((n) => n.type === "tag");
      if (restTags.length && lastCompound.some((n) => n.type === "tag")) return null;
      const merged = [...restTags, ...lastCompound, ...compoundRest.filter((n) => n.type !== "tag" && n.type !== "universal")];
      results.push(str(argNodes.slice(0, lastStart)) + (merged.length ? str(merged) : "*") + str(after));
    }
  }
  return results.map((r) => r.trim());
}

/** Expand every :where()/:is() in a selector into a list of plain selectors. */
function expandSelector(selector) {
  let out = [selector];
  for (let guard = 0; guard < 8 && out.some((s) => /:(where|is)\(/.test(s)); guard++) {
    const next = [];
    for (const sel of out) {
      if (!/:(where|is)\(/.test(sel)) {
        next.push(sel);
        continue;
      }
      const r = rewriteOnce(sel);
      if (!r) return [selector]; // leave untouched: modern engines still get it
      next.push(...r);
    }
    if (next.length > MAX_VARIANTS) return [selector];
    out = next;
  }
  return out.some((s) => /:(where|is)\(/.test(s)) ? [selector] : out;
}

function fallbackTransform(prop, value) {
  const parts = value.trim().split(/\s+(?![^(]*\))/);
  if (prop === "translate") {
    const [x, y = "0"] = parts;
    const fx = x.startsWith("var(") ? x.replace(/\)$/, ", 0px)") : x;
    const fy = y.startsWith("var(") ? y.replace(/\)$/, ", 0px)") : y;
    return `translate(${fx}, ${fy})`;
  }
  if (prop === "rotate") return parts.length === 1 && !parts[0].startsWith("var(") ? `rotate(${parts[0]})` : null;
  if (prop === "scale") {
    // Only plain numbers: percentages inside scale() also need a modern engine.
    if (parts.every((p) => /^-?[\d.]+$/.test(p))) return `scale(${parts.join(", ")})`;
    return null;
  }
  return null;
}

const plugin = () => ({
  postcssPlugin: "legacy-webview",
  OnceExit(root, { postcss }) {
    const transformFallbacks = postcss.atRule({ name: "supports", params: "not (translate: 0)" });
    const aspectFallbacks = postcss.atRule({ name: "supports", params: "not (aspect-ratio: 1 / 1)" });

    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes/.test(rule.parent.name)) return;

      // 1 + 2: expand :where/:is and split selector lists.
      const expanded = rule.selectors.flatMap(expandSelector);
      const unique = [...new Set(expanded)];
      if (unique.length > 1) {
        for (const sel of unique.slice(1)) rule.cloneBefore({ selector: sel });
        rule.selector = unique[0];
      } else if (unique[0] !== rule.selector) {
        rule.selector = unique[0];
      }
    });

    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes|supports/.test(rule.parent.name)) return;
      const inMedia = rule.parent?.type === "atrule" && rule.parent.name === "media" ? rule.parent : null;

      // dvh/svh/lvh (Chrome < 108): put a vh version first; old engines keep it.
      rule.each((d) => {
        if (d.type === "decl" && /\d(d|s|l)vh\b/.test(d.value)) {
          d.cloneBefore({ value: d.value.replace(/(\d)(d|s|l)vh\b/g, "$1vh") });
        }
      });

      // 3: individual transform properties.
      const transforms = [];
      rule.each((d) => {
        if (d.type !== "decl" || !["translate", "rotate", "scale"].includes(d.prop)) return;
        const t = fallbackTransform(d.prop, d.value);
        if (t) transforms.push(t);
      });
      if (transforms.length) {
        const r = postcss.rule({ selector: rule.selector });
        r.append({ prop: "transform", value: transforms.join(" ") });
        if (inMedia) {
          const m = inMedia.clone({ nodes: [] });
          m.append(r);
          transformFallbacks.append(m);
        } else transformFallbacks.append(r);
      }

      // 4: aspect-ratio via a padding-top spacer (children are absolutely
      // positioned, e.g. next/image "fill").
      rule.each((d) => {
        if (d.type !== "decl" || d.prop !== "aspect-ratio") return;
        const v = d.value.trim();
        const add = (nodes) => {
          if (inMedia) {
            const m = inMedia.clone({ nodes: [] });
            m.append(nodes);
            aspectFallbacks.append(m);
          } else aspectFallbacks.append(nodes);
        };
        const base = rule.selector.split(",").map((s) => s.trim());
        if (v === "auto") {
          add(postcss.rule({ selectors: base.map((s) => `${s}::before`), nodes: [postcss.decl({ prop: "display", value: "none" })] }));
          return;
        }
        const [w, h = "1"] = v.split("/").map((s) => s.trim());
        if (!/^[\d.]+$/.test(w) || !/^[\d.]+$/.test(h)) return;
        const pct = ((Number(h) / Number(w)) * 100).toFixed(4);
        add([
          postcss.rule({ selectors: base.map((s) => `${s}::before`), nodes: [
            postcss.decl({ prop: "content", value: '""' }),
            postcss.decl({ prop: "display", value: "block" }),
            postcss.decl({ prop: "float", value: "left" }),
            postcss.decl({ prop: "padding-top", value: `${pct}%` }),
          ] }),
          postcss.rule({ selectors: base.map((s) => `${s}::after`), nodes: [
            postcss.decl({ prop: "content", value: '""' }),
            postcss.decl({ prop: "display", value: "block" }),
            postcss.decl({ prop: "clear", value: "both" }),
          ] }),
        ]);
      });
    });

    if (transformFallbacks.nodes?.length) root.append(transformFallbacks);
    if (aspectFallbacks.nodes?.length) root.append(aspectFallbacks);
  },
});
plugin.postcss = true;

export default plugin;
