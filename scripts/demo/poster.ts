// An abstract cover for an invented title: two colours drawn from its name, so that no real artwork is ever used.
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

const WIDTH = 154;
const HEIGHT = 231;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function poster(name: string): Buffer {
  const seed = createHash('sha256').update(name).digest();
  const top = [40 + (seed[0]! % 150), 40 + (seed[1]! % 150), 60 + (seed[2]! % 150)];
  const bottom = top.map((c) => Math.round(c * 0.25));
  const disc = { x: 30 + (seed[3]! % 94), y: 50 + (seed[4]! % 90), r: 24 + (seed[5]! % 30) };
  const rows = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const inDisc = (x - disc.x) ** 2 + (y - disc.y) ** 2 < disc.r ** 2;
      const at = y * (1 + WIDTH * 3) + 1 + x * 3;
      for (let c = 0; c < 3; c += 1) {
        const shade = top[c]! + ((bottom[c]! - top[c]!) * y) / HEIGHT;
        rows[at + c] = Math.round(inDisc ? shade + (255 - shade) * 0.35 : shade);
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
