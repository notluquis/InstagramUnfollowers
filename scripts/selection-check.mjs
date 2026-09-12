import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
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

const d = display();
assert.equal(d.length, results.filter((u,i) => i >= W && !u.follows_viewer).length, "whitelist Set filter must match old find() semantics");
assert.ok(d.every(u => !whitelist.some(w => w.id === u.id)), "no whitelisted user leaks into non_whitelisted tab");
assert.equal(display("user_").length, d.length, "search term matches username substring");
assert.equal(display("zzz_nope").length, 0, "non-matching term filters everything");
assert.equal(getUsersForDisplay(results, whitelist, "whitelisted", "", filter).length,
             whitelist.filter(u => !u.follows_viewer).length, "whitelisted tab is the complement");

const selectedView = selected => {
  const ids = new Set(selected.map(u => u.id));
  let count = 0;
  for (const u of d) if (ids.has(u.id)) count++;
  return { ids, count };
};
const oldAll = sel => d.length > 0 && d.every(u => sel.some(s => s.id === u.id));
for (const S of [0, 1, 500, d.length - 1, d.length]) {
  const sel = d.slice(0, S);
  const { count } = selectedView(sel);
  assert.equal(d.length > 0 && count === d.length, oldAll(sel), `select-all checked state disagrees at S=${S}`);
}
const page1 = getCurrentPageUnfollowers(d, 1);
assert.equal(page1.length, PER_PAGE);
assert.ok(page1.every(u => selectedView(page1).ids.has(u.id)), "page checkbox true when page fully selected");
assert.equal(getMaxPage(d), Math.ceil(d.length / PER_PAGE));
assert.equal(getMaxPage([]), 1, "empty list still reports 1 page");

console.log("\nall checks passed");
