// Draws ALL of Garment ERP's artwork: logo, wordmark, login picture, favicon, app icons.
// GarmentS is a demo, so nothing here comes from a real company's files.
// Run after changing the art:  node scripts/generate-pwa-icons.mjs
import sharp from "sharp";
import { writeFile } from "node:fs/promises";

const BLUE = "#037bb8"; // the app's --primary
const GREEN = "#85c227";
const TEE =
  "M400 290C430 356 594 356 624 290L770 356L856 520L738 584L700 520V752Q700 780 672 780H352Q324 780 324 752V520L286 584L168 520L254 356Z";

const svg = (w, h, body, view = `0 0 ${w} ${h}`) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${view}">${body}</svg>`);
const tee = (fill) => `<path d="${TEE}" fill="${fill}" stroke="${fill}" stroke-width="20" stroke-linejoin="round"/>`;
const glyph = `${tee("#fff")}<path d="M352 704H672" stroke="${GREEN}" stroke-width="30" stroke-linecap="round" stroke-dasharray="52 46"/>`;
const round = `<circle cx="512" cy="512" r="512" fill="${BLUE}"/>${glyph}`;
const square = `<rect width="1024" height="1024" fill="${BLUE}"/>`;

const draw = (body, size, view = "0 0 1024 1024") => sharp(svg(size, size, body, view)).png().toBuffer();
const save = async (file, data) => writeFile(`public/${file}`, await data);

await save("brand/garment-mark.png", draw(round, 1024));
await save(
  "brand/garment-wordmark.png",
  sharp(
    svg(
      431,
      184,
      `<svg x="161" width="109" height="109" viewBox="0 0 1024 1024">${round}</svg>
       <text x="215" y="170" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="54" font-weight="700" fill="${BLUE}">Garment <tspan fill="#558019">ERP</tspan></text>`,
    ),
  ).png().toBuffer(),
);

// Round icons for "any", a full-bleed field for launchers that crop (and iOS, which dislikes transparency).
for (const s of [72, 96, 128, 144, 152, 192, 384, 512]) await save(`icons/icon-${s}x${s}.png`, draw(round, s));
for (const s of [192, 512])
  await save(`icons/icon-maskable-${s}x${s}.png`, draw(`${square}<g transform="translate(51 51) scale(.9)">${glyph}</g>`, s));
await save("icons/apple-touch-icon-180x180.png", draw(square + glyph, 180));
// Android paints every non-transparent pixel of a badge white, so it is the bare shape.
for (const s of [72, 96]) await save(`icons/badge-${s}x${s}.png`, draw(tee("#fff"), s, "132 155 760 760"));

// favicon.ico: a 22-byte header around one 32px PNG.
const fav = await draw(round, 32);
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(1, 4);
head.set([32, 32], 6);
head.writeUInt16LE(1, 10);
head.writeUInt16LE(32, 12);
head.writeUInt32LE(fav.length, 14);
head.writeUInt32LE(22, 18);
await writeFile("app/favicon.ico", Buffer.concat([head, fav]));

// Login picture: two rails of T-shirts. It repeats edge to edge because the screen crops it differently per device.
const TINTS = ["#037bb8", "#f4f8ec", "#85c227", "#16415c", "#8fcdeb", "#f2b84b", "#558019", "#dfe9f0"];
const rail = (y, shift) =>
  `<rect x="0" y="${y}" width="1600" height="12" rx="6" fill="#5d6f7a"/>` +
  Array.from({ length: 8 }, (_, i) => {
    const x = i * 215 - 60;
    const fill = TINTS[(i + shift) % TINTS.length];
    return `<g transform="translate(${x} ${y - 62}) scale(.42)">
      <path d="M512 290V214q0-46 40-46t40 34" fill="none" stroke="#46555f" stroke-width="13" stroke-linecap="round"/>
      <path d="M392 306L512 236L632 306" fill="none" stroke="#b98b57" stroke-width="20" stroke-linejoin="round"/>
      <g transform="translate(14 18)" opacity=".13">${tee("#12303f")}</g>${tee(fill)}
      <path d="M406 300C438 382 586 382 618 300" fill="none" stroke="#12303f" stroke-opacity=".18" stroke-width="16"/>
      <path d="M344 744H680" stroke="#12303f" stroke-opacity=".2" stroke-width="6" stroke-dasharray="16 12"/></g>`;
  }).join("");
await save(
  "brand/login-hero.jpg",
  sharp(
    svg(
      1600,
      1200,
      `<defs><linearGradient id="w" x2="0" y2="1"><stop stop-color="#dceef6"/><stop offset="1" stop-color="#eaf4d9"/></linearGradient></defs>
       <rect width="1600" height="1200" fill="url(#w)"/>${rail(170, 0)}${rail(540, 3)}${rail(910, 6)}`,
    ),
  ).jpeg({ quality: 86 }).toBuffer(),
);
console.log("Garment ERP artwork written to public/ and app/favicon.ico");
