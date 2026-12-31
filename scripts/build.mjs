import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle the MCP server into a single self-contained ESM file
await esbuild.build({
  entryPoints: [path.join(root, "src", "server.ts")],
  outfile: path.join(distDir, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: false,
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});

// 2. Bundle the MCP App UI into memory and inline JS + CSS into dist/app.html
const uiResult = await esbuild.build({
  entryPoints: [path.join(root, "src", "ui", "app.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "esm",
  target: "es2022",
  minify: true,
});

const jsBundle = uiResult.outputFiles[0].text;
const cssRaw = fs.readFileSync(
  path.join(root, "src", "ui", "styles.css"),
  "utf8",
);
const template = fs.readFileSync(
  path.join(root, "src", "ui", "template.html"),
  "utf8",
);

// Prevent accidental </script> termination inside bundled strings
const safeJs = jsBundle.replace(/<\/script/gi, "<\\/script");
const html = template
  .replace("/*__INLINE_CSS__*/", () => cssRaw)
  .replace("/*__INLINE_JS__*/", () => safeJs);

fs.writeFileSync(path.join(distDir, "app.html"), html, "utf8");

const serverSize = fs.statSync(path.join(distDir, "server.mjs")).size;
const htmlSize = fs.statSync(path.join(distDir, "app.html")).size;
console.log(
  `Built dist/server.mjs (${(serverSize / 1024).toFixed(1)} KB) and dist/app.html (${(htmlSize / 1024).toFixed(1)} KB)`,
);
