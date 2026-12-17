/*
 * Flex "gap" polyfill for old Android WebViews (Chrome < 84) and iOS < 14.5.
 * Those engines understand `gap` on grids but ignore it on flexbox, so items
 * touch each other. When that's detected, this adds the gap as margins on the
 * flex children. Modern browsers exit immediately. Plain ES5 on purpose.
 */
(function () {
  "use strict";
  var doc = document;

  function hasFlexGap() {
    var d = doc.createElement("div");
    d.style.display = "flex";
    d.style.flexDirection = "column";
    d.style.rowGap = "1px";
    d.style.position = "absolute";
    d.appendChild(doc.createElement("div"));
    d.appendChild(doc.createElement("div"));
    doc.body.appendChild(d);
    var ok = d.scrollHeight === 1;
    doc.body.removeChild(d);
    return ok;
  }

  function run() {
    if (hasFlexGap()) return;
    doc.documentElement.className += " no-flex-gap";

    var MARK = "data-fgp";
    var touched = [];

    function clear() {
      for (var i = 0; i < touched.length; i++) {
        var el = touched[i];
        var props = (el.getAttribute(MARK) || "").split(",");
        for (var j = 0; j < props.length; j++) if (props[j]) el.style[props[j]] = "";
        el.removeAttribute(MARK);
      }
      touched = [];
    }

    function set(el, prop, px) {
      el.style[prop] = px + "px";
      var cur = el.getAttribute(MARK);
      el.setAttribute(MARK, cur ? cur + "," + prop : prop);
      touched.push(el);
    }

    function apply() {
      clear();
      var all = doc.body.getElementsByTagName("*");
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        var cs = window.getComputedStyle(el);
        if (cs.display !== "flex" && cs.display !== "inline-flex") continue;
        var rg = parseFloat(cs.rowGap) || 0;
        var cg = parseFloat(cs.columnGap) || 0;
        if (!rg && !cg) continue;

        // Flex items: element children and non-empty text runs ("Label <span>5</span>").
        var kids = [];
        for (var c = el.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) {
            if (/\S/.test(c.nodeValue)) kids.push(c);
            continue;
          }
          if (c.nodeType !== 1) continue;
          var kcs = window.getComputedStyle(c);
          if (kcs.display === "none" || kcs.position === "absolute" || kcs.position === "fixed") continue;
          kids.push(c);
        }
        if (kids.length < 2) continue;

        var dir = cs.flexDirection;
        var wrap = cs.flexWrap !== "nowrap";
        var column = dir.indexOf("column") === 0;
        var reverse = dir.indexOf("reverse") > -1;
        var mainProp = column ? (reverse ? "marginTop" : "marginBottom") : reverse ? "marginLeft" : "marginRight";
        var mainGap = column ? rg : cg;

        // Opposite side, for when the gap has to go on the item after a text run.
        var leadProp = column ? (reverse ? "marginBottom" : "marginTop") : reverse ? "marginRight" : "marginLeft";

        for (var k = 0; k < kids.length; k++) {
          var kid = kids[k];
          if (kid.nodeType === 3) {
            // Text can't take a margin: give it to the next element instead.
            var nxt = kids[k + 1];
            if (nxt && nxt.nodeType === 1 && mainGap && !parseFloat(window.getComputedStyle(nxt)[leadProp])) set(nxt, leadProp, mainGap);
            continue;
          }
          // Don't fight a margin the design already sets (e.g. ml-auto).
          if (k < kids.length - 1 && mainGap && !parseFloat(window.getComputedStyle(kid)[mainProp])) set(kid, mainProp, mainGap);
          if (wrap && !column && rg && !parseFloat(window.getComputedStyle(kid).marginBottom)) set(kid, "marginBottom", rg);
        }
      }
    }

    var queued = false;
    function schedule() {
      if (queued) return;
      queued = true;
      (window.requestAnimationFrame || setTimeout)(function () {
        queued = false;
        apply();
      });
    }

    apply();
    // Re-run after React hydrates, when content changes (filters) and on resize.
    if (window.MutationObserver) {
      new MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }
    window.addEventListener("resize", schedule);
    window.addEventListener("load", schedule);
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", run);
  else run();
})();
