// throwaway: abstract demo images (mesh gradient + grain + a few shapes), JPEG 1200x750, deterministic per seed
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChromium } from '../../src/cli/browser.ts';

const out = join(import.meta.dirname, 'demo', 'images');
mkdirSync(out, { recursive: true });
const images: [string, string[], number][] = [
  ['workshop.jpg', ['#1f2a44', '#c8553d', '#f2d0a4'], 1],
  ['repairs.jpg', ['#283d3b', '#197278', '#edddd4'], 2],
  ['fitting.jpg', ['#3d405b', '#81b29a', '#f4f1de'], 3],
  ['city-bike.jpg', ['#22333b', '#eae0d5', '#c6ac8f'], 4],
  ['gravel-bike.jpg', ['#582f0e', '#a68a64', '#e9edc9'], 5],
  ['river-path.jpg', ['#023047', '#219ebc', '#ffb703'], 6],
];
const browser = await launchChromium();
const page = await browser.newPage();
for (const [name, colors, seed] of images) {
  const data = await page.evaluate(
    ({ colors, seed }) => {
      let s = seed * 9973;
      const rnd = () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
      };
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 750;
      const c = canvas.getContext('2d') as CanvasRenderingContext2D;
      c.fillStyle = colors[0] as string;
      c.fillRect(0, 0, 1200, 750);
      for (let i = 0; i < 7; i++) {
        const x = rnd() * 1200;
        const y = rnd() * 750;
        const r = 300 + rnd() * 700;
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `${colors[1 + (i % 2)]}cc`);
        g.addColorStop(1, `${colors[1 + (i % 2)]}00`);
        c.fillStyle = g;
        c.fillRect(0, 0, 1200, 750);
      }
      // two wheels and a frame line: a bicycle, abstractly
      c.strokeStyle = `${colors[2]}dd`;
      c.lineWidth = 14;
      const cx = 360 + rnd() * 100;
      const cy = 440 + rnd() * 60;
      for (const dx of [0, 400]) {
        c.beginPath();
        c.arc(cx + dx, cy, 150, 0, Math.PI * 2);
        c.stroke();
      }
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + 170, cy - 210);
      c.lineTo(cx + 350, cy - 210);
      c.lineTo(cx + 400, cy);
      c.moveTo(cx + 170, cy - 210);
      c.lineTo(cx + 210, cy);
      c.lineTo(cx, cy);
      c.moveTo(cx + 210, cy);
      c.lineTo(cx + 350, cy - 210);
      c.stroke();
      const pixels = c.getImageData(0, 0, 1200, 750);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const n = (rnd() - 0.5) * 12;
        pixels.data[i] = (pixels.data[i] as number) + n;
        pixels.data[i + 1] = (pixels.data[i + 1] as number) + n;
        pixels.data[i + 2] = (pixels.data[i + 2] as number) + n;
      }
      c.putImageData(pixels, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.68);
    },
    { colors, seed },
  );
  writeFileSync(join(out, name), Buffer.from(data.split(',')[1] as string, 'base64'));
}
await browser.close();
