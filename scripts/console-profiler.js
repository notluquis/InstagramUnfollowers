// Paste into the Safari console AFTER the tool is running and the scan has finished.
// Then select accounts normally. Every click prints the two numbers that matter, plus
// running medians. Paste the last line back into the issue.
//
//   js     = click -> the app finished re-rendering (this is the blocking work)
//   paint  = click -> the frame showing it was painted (js + style/layout/paint)
//
// A double-rAF has a ~33ms floor at 60Hz, so "paint 33" means "as fast as the display".
(() => {
  const samples = [];
  const median = key => {
    const a = samples.map(s => s[key]).sort((x, y) => x - y);
    return a[a.length >> 1].toFixed(0);
  };
  const selected = () => document.querySelector("button.unfollow")?.textContent.match(/\d+/)?.[0] ?? "?";

  document.addEventListener("click", async e => {
    if (!(e.target instanceof HTMLInputElement) || !e.target.classList.contains("account-checkbox")) {
      return;
    }
    const t0 = performance.now();
    // Capture phase runs before the app's own handler, so t0 is genuinely pre-work.
    await new Promise(r => setTimeout(r, 0));
    const js = performance.now() - t0;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const paint = performance.now() - t0;
    samples.push({ js, paint });
    console.log(
      `#${samples.length} seleccionados=${selected()}  js ${js.toFixed(0)}ms  pintado ${paint.toFixed(0)}ms` +
      `   |  medianas js ${median("js")}ms  pintado ${median("paint")}ms`,
    );
  }, true);

  // Anything still running from Instagram itself competes for the same main thread.
  let longTasks = 0;
  try {
    new PerformanceObserver(list => { longTasks += list.getEntries().length; })
      .observe({ entryTypes: ["longtask"] });
    setInterval(() => longTasks && console.log(`(longtasks acumuladas: ${longTasks})`), 10000);
  } catch { /* Safari may not expose longtask */ }

  console.log("profiler activo — selecciona 30-40 cuentas y copia la última línea");
})();
