#!/usr/bin/env node
/**
 * Isle's faces and bonus cards for the apps, from the user's paintings:
 *
 *   assets-build/isle/portraits/<face>.png   bot-meera, bot-kabir, bot-tara,
 *                                            guest-01 … guest-08 (square, head
 *                                            and shoulders)
 *   assets-build/isle/portraits/award-longest.png, award-army.png
 *                                            whole cards, 2:3, like the others
 *
 * Faces become 256 px square WebPs in isle/faces/, the bonus cards 400×600
 * JPEGs in isle/art/ (award_longest.jpg, award_army.jpg), for both apps. It
 * then writes which pictures are there, so the apps show a painting where
 * there is one and the seat's initial (or the drawn card) where there isn't:
 *
 *   packages/shared/src/isle/art-ready.ts   READY_FACES, READY_AWARDS
 *   apps/mobile/lib/isle-faces.ts           the phone's bundled modules
 *
 *   node scripts/build-isle-portraits.mjs
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'assets-build', 'isle', 'portraits');
const apps = [join(root, 'apps', 'mobile', 'assets', 'isle'), join(root, 'apps', 'web', 'public', 'isle')];

const FACES = ['bot-meera', 'bot-kabir', 'bot-tara', ...Array.from({ length: 8 }, (_, i) => `guest-0${i + 1}`)];
const AWARDS = { award_longest: 'award-longest', award_army: 'award-army' };

const files = existsSync(src) ? readdirSync(src).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)) : [];
const find = (name) => files.find((f) => f.replace(/\.[^.]+$/, '').toLowerCase() === name);

const faces = [];
for (const face of FACES) {
  const file = find(face);
  if (!file) {
    console.warn(`⚠ no painting for ${face} (the seat shows its initial)`);
    continue;
  }
  // A round portrait in its own painted frame (dark corners): just the picture inside the frame, as the
  // table draws its own ring in the seat's colour. Otherwise square, kept to the top, where a face sits.
  const meta = await sharp(join(src, file)).metadata();
  const { data: corner } = await sharp(join(src, file)).extract({ left: 2, top: 2, width: 4, height: 4 }).raw().toBuffer({ resolveWithObject: true });
  const framed = corner[0] + corner[1] + corner[2] < 60;
  const side = Math.min(meta.width, meta.height);
  const keep = Math.round(side * 0.86);
  const img = (
    framed
      ? sharp(join(src, file)).extract({ left: Math.round((meta.width - keep) / 2), top: Math.round((meta.height - keep) / 2), width: keep, height: keep }).resize(256, 256)
      : sharp(join(src, file)).resize(256, 256, { fit: 'cover', position: 'top' })
  ).webp({ quality: 84 });
  for (const a of apps) {
    mkdirSync(join(a, 'faces'), { recursive: true });
    await img.clone().toFile(join(a, 'faces', `${face}.webp`));
  }
  faces.push(face);
  console.log(`🙂 ${face}.webp ← ${file} ${(statSync(join(apps[0], 'faces', `${face}.webp`)).size / 1024).toFixed(0)} KB`);
}

const awards = [];
for (const [out, name] of Object.entries(AWARDS)) {
  const file = find(name);
  if (!file) {
    console.warn(`⚠ no painting for ${name} (the card is drawn instead)`);
    continue;
  }
  const img = sharp(join(src, file)).resize(400, 600, { fit: 'cover' }).jpeg({ quality: 84, mozjpeg: true });
  for (const a of apps) {
    mkdirSync(join(a, 'art'), { recursive: true });
    await img.clone().toFile(join(a, 'art', `${out}.jpg`));
  }
  awards.push(out);
  console.log(`🏅 ${out}.jpg ← ${file}`);
}

const list = (xs) => `[${xs.map((x) => `'${x}'`).join(', ')}]`;
writeFileSync(
  join(root, 'packages', 'shared', 'src', 'isle', 'art-ready.ts'),
  `// Written by scripts/build-isle-portraits.mjs: the paintings the apps have.\n` +
    `export const READY_FACES: readonly string[] = ${list(faces)};\n` +
    `export const READY_AWARDS: readonly string[] = ${list(awards)};\n`,
);
writeFileSync(
  join(root, 'apps', 'mobile', 'lib', 'isle-faces.ts'),
  `// Written by scripts/build-isle-portraits.mjs: the faces and bonus cards bundled with the app.\n` +
    `export const FACE_ART: Record<string, number> = {\n${faces.map((f) => `  '${f}': require('../assets/isle/faces/${f}.webp'),\n`).join('')}};\n\n` +
    `export const AWARD_ART: Record<string, number> = {\n${awards.map((f) => `  ${f}: require('../assets/isle/art/${f}.jpg'),\n`).join('')}};\n`,
);
console.log(`\n${faces.length} of ${FACES.length} faces, ${awards.length} of 2 bonus cards`);
