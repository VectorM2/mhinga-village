// Tailwind v4 wraps every rule in CSS cascade layers (@layer). Older mobile
// WebViews (Android System WebView < 99, iOS/WKWebView < 15.4) drop @layer
// blocks entirely, so wrapped apps like Twinr render raw HTML. The second
// plugin flattens the layers into plain CSS with equivalent specificity.
export default {
  plugins: {
    "@tailwindcss/postcss": {},
    "@csstools/postcss-cascade-layers": {},
  },
};
