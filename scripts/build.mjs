// Bundles the app into a single self-contained IIFE for pasting into the console.
// Replaces webpack + ts-loader + css-loader + style-loader + sass-loader.
import * as esbuild from "esbuild";
import * as sass from "sass-embedded";
import { transform as lightningcss } from "lightningcss";
import path from "node:path";

const dev = process.argv.includes("--dev");

// styles.scss becomes a JS module that injects a <style> into the head, which is what
// style-loader did. The app clears document.body but never touches head, so it survives.
const scssPlugin = {
  name: "scss",
  setup(build) {
    build.onResolve({ filter: /\.scss$/ }, args => ({
      path: path.resolve(args.resolveDir, args.path),
      namespace: "scss",
    }));
    build.onLoad({ filter: /.*/, namespace: "scss" }, async args => {
      const { css, loadedUrls } = await sass.compileAsync(args.path, {
        loadPaths: ["src"],
        style: dev ? "expanded" : "compressed",
        silenceDeprecations: ["import"],
      });
      // Sass only compresses whitespace. lightningcss also merges rules, shortens values and
      // drops prefixes the target browsers no longer need. The CSS is ~40% of the bundle the
      // user pastes by hand, so this is worth a pass.
      const out = dev ? css : lightningcss({
        filename: "styles.css",
        code: Buffer.from(css),
        minify: true,
        targets: { safari: 17 << 16, chrome: 120 << 16, firefox: 121 << 16 },
      }).code.toString();
      return {
        contents: `const s=document.createElement("style");s.textContent=${JSON.stringify(out)};document.head.appendChild(s);`,
        loader: "js",
        watchFiles: loadedUrls.filter(u => u.protocol === "file:").map(u => u.pathname),
      };
    });
  },
};

const options = {
  entryPoints: ["src/main.tsx"],
  outfile: "dist/dist.js",
  bundle: true,
  format: "iife",
  // Instagram's own web app already requires a current browser; there is no reason to ship ES5.
  target: "es2020",
  minify: !dev,
  sourcemap: dev,
  legalComments: "none",
  plugins: [scssPlugin],
  metafile: true,
  logLevel: "info",
};

if (process.argv.includes("--serve")) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { hosts, port } = await ctx.serve({ servedir: ".", host: "127.0.0.1" });
  console.log(`\n  preview:  http://${hosts[0]}:${port}/preview.html?preview=scanning&count=2000`);
  console.log(`  landing:  http://${hosts[0]}:${port}/public/index.html\n`);
} else {
  const result = await esbuild.build(options);
  if (process.argv.includes("--meta")) {
    console.log(await esbuild.analyzeMetafile(result.metafile));
  }
}
