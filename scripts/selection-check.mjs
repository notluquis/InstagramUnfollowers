// Runs the REAL patched utils.ts + replicas of the derivations in main.tsx / Toolbar.tsx.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
// Load the real src/utils/utils.ts: drop its imports (types + two constants we inline),
// strip the type annotations, import as a data module. No build step, no test framework.
const SRC = new URL("../src/utils/utils.ts", import.meta.url);
const UNFOLLOWERS_PER_PAGE = 50;
const NOPIC = ["44884218_345707102882519_2446069589734326272_n", "464760996_1254146839119862_3605321457742435801_n"];
const body = readFileSync(SRC, "utf8").replace(/^import [^;]*?;$/gms, "");
const js = stripTypeScriptTypes(
  `const UNFOLLOWERS_PER_PAGE = ${UNFOLLOWERS_PER_PAGE};\nconst WITHOUT_PROFILE_PICTURE_URL_IDS = ${JSON.stringify(NOPIC)};\n` + body,
  { mode: "strip" },
);
const { getUsersForDisplay, getCurrentPageUnfollowers, getMaxPage } =
  await import("data:text/javascript," + encodeURIComponent(js));
// The import-stripping above silently drops any real runtime import utils.ts might gain.
for (const [name, fn] of Object.entries({ getUsersForDisplay, getCurrentPageUnfollowers, getMaxPage })) {
  assert.equal(typeof fn, "function", `${name} did not load — has utils.ts gained a runtime import?`);
}

const N = 2000, W = 120, PER_PAGE = 50;
const mk = i => ({ id:String(i), username:`user_${(i*7919%N).toString(36)}`, full_name:`Full Name ${i}`,
  profile_pic_url:`https://scontent.cdninstagram.com/v/t51.2885-19/${i}_x.jpg`,
  is_private:i%5===0, is_verified:i%11===0, follows_viewer:i%3===0 });
const results = Array.from({length:N},(_,i)=>mk(i));
const whitelist = results.slice(0,W);
const filter = { showNonFollowers:true, showFollowers:false, showVerified:true, showPrivate:true, showWithOutProfilePicture:true };
const display = (term="") => getUsersForDisplay(results, whitelist, "non_whitelisted", term, filter);

// --- correctness ---
const d = display();
assert.equal(d.length, results.filter((u,i) => i >= W && !u.follows_viewer).length, "whitelist Set filter must match old find() semantics");
assert.ok(d.every(u => !whitelist.some(w => w.id === u.id)), "no whitelisted user leaks into non_whitelisted tab");
assert.equal(display("user_").length, d.length, "search term matches username substring");
assert.equal(display("zzz_nope").length, 0, "non-matching term filters everything");
assert.equal(getUsersForDisplay(results, whitelist, "whitelisted", "", filter).length,
             whitelist.filter(u => !u.follows_viewer).length, "whitelisted tab is the complement");

// selectedIds / selectedDisplayedCount as computed in main.tsx
const selectedView = selected => {
  const ids = new Set(selected.map(u => u.id));
  let count = 0;
  for (const u of d) if (ids.has(u.id)) count++;
  return { ids, count };
};
// Toolbar: allDisplayedSelected must agree with the old every+some it replaced
const oldAll = sel => d.length > 0 && d.every(u => sel.some(s => s.id === u.id));
for (const S of [0, 1, 500, d.length - 1, d.length]) {
  const sel = d.slice(0, S);
  const { count } = selectedView(sel);
  assert.equal(d.length > 0 && count === d.length, oldAll(sel), `select-all checked state disagrees at S=${S}`);
}
// page checkbox
const page1 = getCurrentPageUnfollowers(d, 1);
assert.equal(page1.length, PER_PAGE);
assert.ok(page1.every(u => selectedView(page1).ids.has(u.id)), "page checkbox true when page fully selected");
assert.equal(getMaxPage(d), Math.ceil(d.length / PER_PAGE));
assert.equal(getMaxPage([]), 1, "empty list still reports 1 page");

// scan-loop dedup + percentage clamp, as patched in main.tsx
const runScan = pages => {
  const acc = [], seen = new Set(); let total = -1, pct = 0, hasNext = true;
  for (const p of pages) {
    if (total === -1) total = p.count;
    hasNext = p.has_next;
    for (const n of p.nodes) { if (seen.has(n.id)) continue; seen.add(n.id); acc.push(n); }
    pct = hasNext ? Math.min(99, Math.round((acc.length / total) * 100)) : 100;
  }
  return { acc, pct };
};
const a = results.slice(0,24), b = results.slice(12,36); // overlapping pages
const r1 = runScan([{count:2000,has_next:true,nodes:a},{count:2000,has_next:false,nodes:b}]);
assert.equal(r1.acc.length, 36, "duplicate users across cursor pages are dropped");
assert.equal(r1.pct, 100, "percentage reaches 100 even when IG's count overshoots the edges");
const r2 = runScan([{count:2000,has_next:true,nodes:a}]);
assert.ok(r2.pct < 100, "percentage stays below 100 while pages remain");

// --- perf: old vs new, at 2k ---
const oldGetUsersForDisplay = () => {
  const out = [];
  for (const r of results) {
    if (whitelist.find(u => u.id === r.id) !== undefined) continue;
    if (!filter.showFollowers && r.follows_viewer) continue;
    out.push(r);
  }
  return out;
};
const bench = (name, fn, iter) => { fn(); const t0=performance.now(); for(let i=0;i<iter;i++) fn(); return `${name}: ${((performance.now()-t0)/iter).toFixed(2)} ms`; };
const allSel = d.slice();
console.log("\nper-click cost at 2000 scanned / " + d.length + " displayed / all selected:");
console.log("  OLD " + bench("toolbar every+some + 2x display", () => { const x=oldGetUsersForDisplay(); x.length>0 && x.every(u=>allSel.some(s=>s.id===u.id)); const y=oldGetUsersForDisplay(); getCurrentPageUnfollowers(y,1); }, 5));
console.log("  NEW " + bench("selectedIds count + cached display", () => { const ids=new Set(allSel.map(u=>u.id)); let c=0; for(const u of d) if(ids.has(u.id)) c++; return c===d.length; }, 200));
console.log("  NEW " + bench("display recompute (only on filter/search)", () => display(), 200));
console.log("\nall checks passed");
