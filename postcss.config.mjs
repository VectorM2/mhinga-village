// Tailwind v4 targets Chrome 111+ / Safari 16.4+. Mobile app wrappers such as
// Twinr can run on much older WebViews, which silently drop the modern CSS and
// render the site unstyled or squashed. The plugins after Tailwind add
// fallbacks so the same build works everywhere:
//  - cascade-layers: flattens @layer (needs Chrome 99 / iOS 15.4)
//  - postcss-logical: padding-inline, margin-inline, inset… → physical (Chrome 87)
//  - legacy-webview: :where()/:is(), translate/rotate/scale, aspect-ratio
import { fileURLToPath } from "node:url";

const legacyWebview = fileURLToPath(new URL("./postcss/legacy-webview.mjs", import.meta.url));

export default {
  plugins: {
    "@tailwindcss/postcss": {},
    "@csstools/postcss-cascade-layers": {},
    "postcss-logical": {},
    [legacyWebview]: {},
  },
};
