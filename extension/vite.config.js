import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const readJson = relative => JSON.parse(readFileSync(path(relative), "utf8"));
const notices = {
  "LICENSE.txt": "../LICENSE",
  "licenses/ha.mr.txt": "../vendor/ha.mr/LICENSE",
  "licenses/uqr.txt": "../node_modules/uqr/LICENSE",
  "licenses/DM-Sans-OFL.txt": "../public/fonts/DM-Sans-OFL.txt",
  "licenses/IBM-Plex-Mono-OFL.txt": "../public/fonts/IBM-Plex-Mono-OFL.txt",
  "licenses/Space-Grotesk-OFL.txt": "../public/fonts/Space-Grotesk-OFL.txt"
};

const withUnixLineEndings = text => text.replaceAll("\r\n", "\n");

function createManifest(firefox) {
  const { manifest_version, name, minimum_chrome_version, ...manifest } = readJson("manifest.json");
  // The extension shares its version with the site.
  const { version } = readJson("../package.json");
  if (!firefox) return { manifest_version, name, version, minimum_chrome_version, ...manifest };
  return {
    manifest_version, name, version, ...manifest,
    background: { scripts: [manifest.background.service_worker], type: "module" },
    permissions: manifest.permissions.filter(permission => permission !== "offscreen"),
    browser_specific_settings: {
      gecko: {
        // Firefox identifies the extension by this ID. Keep it for every update.
        id: "urlforge@uf.do",
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["none"] }
      }
    }
  };
}

// The default build is for Chrome. `--mode firefox` creates the Firefox one.
export default defineConfig(({ mode }) => {
  const firefox = mode === "firefox";
  return {
    root: path("."),
    base: "./",
    envDir: path(".."),
    envPrefix: ["VITE_", "PUBLIC_"],
    plugins: [{
      name: "extension-files",
      // Reviewers compare builds byte by byte, whatever system made them.
      transformIndexHtml: { order: "pre", handler: withUnixLineEndings },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "manifest.json", source: JSON.stringify(createManifest(firefox), null, 2) });
        for (const [fileName, source] of Object.entries(notices)) {
          this.emitFile({ type: "asset", fileName, source: withUnixLineEndings(readFileSync(path(source), "utf8")) });
        }
      }
    }],
    build: {
      target: firefox ? "firefox140" : "chrome116",
      outDir: firefox ? "dist-firefox" : "dist-chrome",
      emptyOutDir: true,
      modulePreload: false,
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        input: {
          popup: path("popup.html"),
          ...(!firefox && { offscreen: path("offscreen.html") }),
          background: path(firefox ? "background-firefox.js" : "background-chrome.js")
        },
        // The manifest refers to the background script by a fixed name.
        output: { entryFileNames: chunk => chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js" }
      }
    }
  };
});
