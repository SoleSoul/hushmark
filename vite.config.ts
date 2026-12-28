import { defineConfig, type Plugin } from "vite";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

const KATEX_STYLESHEET_SUFFIX = "/katex/dist/katex.min.css";

function useModernKatexFonts(): Plugin {
  return {
    name: "hushmark:katex-woff2-only",
    enforce: "pre",
    transform(source, id) {
      const normalizedId = id.split("?", 1)[0].replaceAll("\\", "/");
      if (!normalizedId.endsWith(KATEX_STYLESHEET_SUFFIX)) {
        return null;
      }

      let removedFallbacks = 0;
      const code = source.replace(
        /,url\(fonts\/(KaTeX_[^)]+)\.woff\) format\("woff"\),url\(fonts\/\1\.ttf\) format\("truetype"\)/g,
        () => {
          removedFallbacks += 1;
          return "";
        },
      );

      if (
        removedFallbacks === 0 ||
        !code.includes('format("woff2")') ||
        code.includes('format("woff")') ||
        code.includes('format("truetype")')
      ) {
        this.error(
          "KaTeX font declarations changed; review the WOFF2-only stylesheet transform.",
        );
      }

      return { code, map: null };
    },
  };
}

export default defineConfig({
  clearScreen: false,
  plugins: [useModernKatexFonts()],
  build: {
    // Vite's default CSS target includes Chrome versions without :dir(), for
    // which it rewrites :dir(rtl) as a list of languages. Direction comes from
    // the text here, not from a lang attribute, so that would never match.
    cssTarget: ["chrome120", "safari16.4"],
    // The app's policy blocks data: fonts, so even small ones stay files.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
  },
  // Previews, including the browser tests, run under the released app's policy.
  preview: {
    headers: {
      "Content-Security-Policy": tauriConfig.app.security.csp,
    },
  },
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
