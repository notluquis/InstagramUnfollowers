import * as esbuild from "esbuild";
import * as sass from "sass-embedded";
import { transform as lightningcss } from "lightningcss";
import path from "node:path";

const dev = process.argv.includes("--dev");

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
  target: "es2020",
  minify: !dev,
  sourcemap: dev,
  legalComments: "none",
  plugins: [scssPlugin],
  logLevel: "info",
};

if (process.argv.includes("--serve")) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { hosts, port } = await ctx.serve({ servedir: ".", host: "127.0.0.1" });
  console.log(`  landing:  http://${hosts[0]}:${port}/public/index.html\n`);
} else {
  await esbuild.build(options);
}
