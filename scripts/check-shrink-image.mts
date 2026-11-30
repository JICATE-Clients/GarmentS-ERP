/**
 * check:shrink-image — the rules of lib/files/shrink-image.ts (2026-11-30).
 *
 * The canvas half runs only in a browser; what decides WHETHER a photo is
 * shrunk, to what size, under what name, and whether the result is kept is
 * pure, and is asserted here. Run: npx --yes tsx scripts/check-shrink-image.mts
 */
import { fitWithin, keepShrunk, renamedFor, shouldShrink, SHRINK_MIN_BYTES } from "../lib/files/shrink-image";

let bad = 0;
const ok = (name: string, cond: boolean) => {
  console.log(`${cond ? "ok  " : "FAIL"}  ${name}`);
  if (!cond) bad++;
};
const MB = 1024 * 1024;

ok("a 1.5 MB JPEG is shrunk", shouldShrink("image/jpeg", 1.5 * MB));
ok("a PNG screenshot over the floor is shrunk", shouldShrink("image/png", 2 * MB));
ok("a small photo is left alone", !shouldShrink("image/jpeg", SHRINK_MIN_BYTES));
ok("an animated GIF is left alone (it would lose its animation)", !shouldShrink("image/gif", 5 * MB));
ok("a PDF is left alone", !shouldShrink("application/pdf", 5 * MB));
ok("a video is left alone", !shouldShrink("video/mp4", 15 * MB));

let f = fitWithin(4000, 3000);
ok("a 4000×3000 landscape becomes 1600×1200", f.width === 1600 && f.height === 1200);
f = fitWithin(3024, 4032);
ok("a 3024×4032 portrait becomes 1200×1600", f.width === 1200 && f.height === 1600);
f = fitWithin(1200, 800);
ok("a picture already within 1600 is never enlarged", f.width === 1200 && f.height === 800);

ok("IMG_2041.JPG → IMG_2041.webp", renamedFor("IMG_2041.JPG", "image/webp") === "IMG_2041.webp");
ok("a name with dots keeps its stem", renamedFor("Fabric v2.final.png", "image/jpeg") === "Fabric v2.final.jpg");
ok("a nameless file gets a name", renamedFor("", "image/webp") === "Photo.webp");

ok("a clearly smaller WebP is kept", keepShrunk("image/jpeg", 1.5 * MB, "image/webp", 250 * 1024));
ok("a result that is barely smaller is dropped", !keepShrunk("image/jpeg", 1 * MB, "image/webp", 0.95 * MB));
ok("a PNG re-encoded as JPEG is dropped (transparency would turn black)", !keepShrunk("image/png", 2 * MB, "image/jpeg", 200 * 1024));
ok("a PNG re-encoded as WebP is kept (WebP keeps transparency)", keepShrunk("image/png", 2 * MB, "image/webp", 200 * 1024));
ok("a browser that answered PNG is not kept", !keepShrunk("image/jpeg", 2 * MB, "image/png", 200 * 1024));

console.log(bad ? `\ncheck:shrink-image — ${bad} failure(s)` : "\ncheck:shrink-image — all vectors hold");
process.exit(bad ? 1 : 0);
