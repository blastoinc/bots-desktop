const fs = require('node:fs')
const path = require('node:path')
const { deflateSync } = require('node:zlib')

function uint(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value >>> 0)
  return bytes
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  let crc = -1
  for (const byte of body) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return Buffer.concat([uint(data.length), body, uint(~crc)])
}

const cream = [255, 254, 250]
function sample(x, y) {
  const dx = Math.abs(x - 64)
  const inside = (w, h, cy, r) =>
    Math.max(0, dx - w + r) ** 2 + Math.max(0, Math.abs(y - cy) - h + r) ** 2 <= r ** 2
  if ((dx - 15) ** 2 + (y - 71) ** 2 <= 49) return [242, 154, 117]
  if (inside(34, 19, 71, 14)) return [40, 39, 37]
  if (inside(44, 30, 72, 21) || inside(4, 11, 37, 0) || inside(8, 8, 26, 8)) return cream
  if (inside(60, 60, 64, 30)) return [173, 72, 40]
}

function render(size, file) {
  const stride = size * 4 + 1
  const rows = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0]
      let hits = 0
      for (let n = 0; n < 16; n++) {
        const color = sample((x + (n % 4 + .5) / 4) * 128 / size,
          (y + (Math.floor(n / 4) + .5) / 4) * 128 / size)
        if (!color) continue
        hits++
        for (let c = 0; c < 3; c++) sum[c] += color[c]
      }
      if (hits) rows.set([...sum.map(v => Math.round(v / hits)), Math.round(255 * hits / 16)], y * stride + 1 + x * 4)
    }
  }
  const header = Buffer.concat([uint(size), uint(size), Buffer.from([8, 6, 0, 0, 0])])
  fs.writeFileSync(path.join(__dirname, '..', file), Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
  ]))
}
render(512, 'build/icon.png')
render(256, 'assets/icon-256.png')
render(32, 'assets/tray-icon.png')
