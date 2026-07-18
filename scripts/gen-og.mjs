// one-off: web/og.svg → web/og.png (1200x630) 변환
// 실행: npm install -D sharp (scripts/ 또는 repo root) 후 node scripts/gen-og.mjs
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const svgPath = path.join(__dirname, '..', 'web', 'og.svg');
const pngPath = path.join(__dirname, '..', 'web', 'og.png');

const svg = readFileSync(svgPath);
await sharp(svg, { density: 144 }).resize(1200, 630).png().toFile(pngPath);
console.log('✅ og.png 생성 완료:', pngPath);
