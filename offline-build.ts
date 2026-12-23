import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/** Files of public/ shown where a photo is missing. */
const PUBLIC_FILES = ["stocky-logo.png", "placeholder.svg"];

const PLACEHOLDER = "const BUILD = { version: 'dev', files: [] };";

/** Files of a build the app needs to open and work without internet. */
export function offlineFiles(names: string[]): string[] {
  return names.filter(name => /\.(js|mjs|css|woff2)$/.test(name)).map(name => `/${name}`).sort();
}

/** sw.js with the list of this build's files in place of the empty one. */
export function withBuildFiles(source: string, files: string[], extra = ""): string {
  if (!source.includes(PLACEHOLDER)) throw new Error("public/sw.js: BUILD placeholder not found");
  const version = createHash("sha256").update(files.join("\n") + extra).digest("hex").slice(0, 12);
  return source.replace(PLACEHOLDER, `const BUILD = ${JSON.stringify({ version, files })};`);
}

/** Tells the service worker which files to keep on the device (see public/sw.js). */
export function offlineBuild(): Plugin {
  let names: string[] = [];
  let outDir = "";
  return {
    name: "stocky-offline-build",
    apply: "build",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    writeBundle(_options, bundle) { names = Object.keys(bundle); },
    closeBundle() {
      if (!names.length) return; // the build failed: keep its own error
      const file = path.join(outDir, "sw.js");
      // Their names carry no hash: their content decides the version.
      const extra = PUBLIC_FILES.map(name => createHash("sha256").update(fs.readFileSync(path.join(outDir, name))).digest("hex")).join();
      const files = [...offlineFiles(names), ...PUBLIC_FILES.map(name => `/${name}`)];
      fs.writeFileSync(file, withBuildFiles(fs.readFileSync(file, "utf8"), files, extra));
    },
  };
}
