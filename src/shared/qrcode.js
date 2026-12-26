/** Byte-mode QR codes for local login payloads. Versions 1-10, error correction M. */

const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
;(() => {
  let value = 1
  for (let i = 0; i < 255; i++) {
    EXP[i] = value
    LOG[value] = i
    value <<= 1
    if (value & 0x100) value ^= 0x11d
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
})()

const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0

// Total codewords, ECC per block, and group sizes for ECC M.
const versions = [
  null,
  { size: 21, align: [], ecc: 10, groups: [[1, 16]] },
  { size: 25, align: [6, 18], ecc: 16, groups: [[1, 28]] },
  { size: 29, align: [6, 22], ecc: 26, groups: [[1, 44]] },
  { size: 33, align: [6, 26], ecc: 18, groups: [[2, 32]] },
  { size: 37, align: [6, 30], ecc: 24, groups: [[2, 43]] },
  { size: 41, align: [6, 34], ecc: 16, groups: [[4, 27]] },
  { size: 45, align: [6, 22, 38], ecc: 18, groups: [[4, 31]] },
  { size: 49, align: [6, 24, 42], ecc: 22, groups: [[2, 38], [2, 39]] },
  { size: 53, align: [6, 26, 46], ecc: 22, groups: [[3, 36], [2, 37]] },
  { size: 57, align: [6, 28, 50], ecc: 26, groups: [[4, 43], [1, 44]] }
]

function dataCapacity(version) {
  return versions[version].groups.reduce((sum, [count, data]) => sum + count * data, 0)
}

function generator(degree) {
  let poly = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0)
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= mul(poly[j], EXP[i])
    }
    poly = next
  }
  return poly
}

function remainder(data, degree) {
  const gen = generator(degree)
  const ecc = new Array(degree).fill(0)
  for (const value of data) {
    const factor = value ^ ecc[0]
    ecc.shift()
    ecc.push(0)
    if (!factor) continue
    for (let i = 0; i < degree; i++) ecc[i] ^= mul(gen[i + 1], factor)
  }
  return ecc
}

function bitsToBytes(bits) {
  const bytes = []
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0
    for (let j = 0; j < 8; j++) value = (value << 1) | (bits[i + j] || 0)
    bytes.push(value)
  }
  return bytes
}

function encodeData(text, version) {
  const bytes = Buffer.from(text, 'utf8')
  const bits = []
  const push = (value, width) => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1)
  }
  push(0b0100, 4)
  push(bytes.length, version < 10 ? 8 : 16)
  for (const value of bytes) push(value, 8)
  const capacity = dataCapacity(version) * 8
  if (bits.length > capacity) return null
  push(0, Math.min(4, capacity - bits.length))
  while (bits.length % 8) bits.push(0)
  const data = bitsToBytes(bits)
  for (let pad = 0; data.length < dataCapacity(version); pad++) data.push(pad % 2 ? 0x11 : 0xec)
  return data
}

function interleave(data, version) {
  const spec = versions[version]
  const blocks = []
  let offset = 0
  for (const [count, size] of spec.groups) {
    for (let i = 0; i < count; i++) {
      const block = data.slice(offset, offset + size)
      offset += size
      blocks.push({ data: block, ecc: remainder(block, spec.ecc) })
    }
  }
  const out = []
  const maxData = Math.max(...blocks.map(block => block.data.length))
  for (let i = 0; i < maxData; i++) for (const block of blocks) if (i < block.data.length) out.push(block.data[i])
  for (let i = 0; i < spec.ecc; i++) for (const block of blocks) out.push(block.ecc[i])
  return out
}

function blank(size) {
  return Array.from({ length: size }, () => Array(size).fill(null))
}

function placeFinder(grid, row, col) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = row + r, cc = col + c
      if (rr < 0 || cc < 0 || rr >= grid.length || cc >= grid.length) continue
      const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6
      const dark = inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
      grid[rr][cc] = dark ? 1 : 0
    }
  }
}

function placeAlign(grid, version) {
  const centers = versions[version].align
  for (const row of centers) {
    for (const col of centers) {
      if (grid[row][col] !== null) continue
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          grid[row + r][col + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0
        }
      }
    }
  }
}

function reserveFormat(grid) {
  const size = grid.length
  for (let i = 0; i < 9; i++) {
    if (grid[8][i] === null) grid[8][i] = 0
    if (grid[i][8] === null) grid[i][8] = 0
  }
  for (let i = 0; i < 8; i++) {
    if (grid[8][size - 1 - i] === null) grid[8][size - 1 - i] = 0
    if (grid[size - 1 - i][8] === null) grid[size - 1 - i][8] = 0
  }
  grid[size - 8][8] = 1
}

/** Codes from version 7 repeat their version number beside two finder patterns. */
function placeVersion(grid, version) {
  if (version < 7) return
  let bits = version << 12
  for (let i = 17; i >= 12; i--) if ((bits >> i) & 1) bits ^= 0x1f25 << (i - 12)
  bits |= version << 12
  for (let i = 0; i < 18; i++) {
    const far = grid.length - 11 + i % 3
    const near = Math.floor(i / 3)
    grid[far][near] = grid[near][far] = (bits >> i) & 1
  }
}

function placeTiming(grid) {
  for (let i = 8; i < grid.length - 8; i++) {
    if (grid[6][i] === null) grid[6][i] = i % 2 === 0 ? 1 : 0
    if (grid[i][6] === null) grid[i][6] = i % 2 === 0 ? 1 : 0
  }
}

function maskBit(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0
    case 1: return row % 2 === 0
    case 2: return col % 3 === 0
    case 3: return (row + col) % 3 === 0
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
    case 5: return (row * col) % 2 + (row * col) % 3 === 0
    case 6: return ((row * col) % 2 + (row * col) % 3) % 2 === 0
    default: return ((row + col) % 2 + (row * col) % 3) % 2 === 0
  }
}

function placeData(grid, reserved, codewords, mask) {
  const bits = []
  for (const value of codewords) for (let i = 7; i >= 0; i--) bits.push((value >> i) & 1)
  let index = 0
  let upward = true
  for (let col = grid.length - 1; col > 0; col -= 2) {
    if (col === 6) col--
    for (let i = 0; i < grid.length; i++) {
      const row = upward ? grid.length - 1 - i : i
      for (const offset of [0, 1]) {
        const c = col - offset
        if (reserved[row][c]) continue
        const bit = bits[index++] || 0
        grid[row][c] = maskBit(mask, row, c) ? bit ^ 1 : bit
      }
    }
    upward = !upward
  }
}

function formatBits(mask) {
  let data = (0b00 << 3) | mask
  let bits = data << 10
  for (let i = 14; i >= 10; i--) if ((bits >> i) & 1) bits ^= 0b10100110111 << (i - 10)
  return ((data << 10) | bits) ^ 0b101010000010010
}

function placeFormat(grid, mask) {
  const bits = formatBits(mask)
  const size = grid.length
  const positions = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ]
  for (let i = 0; i < 15; i++) {
    const dark = (bits >> i) & 1
    // Each position is a column and then a row, starting with the lowest bit.
    const [c, r] = positions[i]
    grid[r][c] = dark
    if (i < 8) grid[8][size - 1 - i] = dark
    else grid[size - 15 + i][8] = dark
  }
}

function penalty(grid) {
  const size = grid.length
  let score = 0
  const run = line => {
    let last = line[0], count = 1
    for (let i = 1; i < line.length; i++) {
      if (line[i] === last) count++
      else {
        if (count >= 5) score += count - 2
        last = line[i]
        count = 1
      }
    }
    if (count >= 5) score += count - 2
  }
  for (let i = 0; i < size; i++) {
    run(grid[i])
    run(grid.map(row => row[i]))
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const value = grid[r][c]
      if (value === grid[r][c + 1] && value === grid[r + 1][c] && value === grid[r + 1][c + 1]) score += 3
    }
  }
  const pattern = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]
  const finder = line => {
    for (let i = 0; i <= line.length - 11; i++) {
      if (pattern.every((bit, j) => line[i + j] === bit) || pattern.every((bit, j) => line[i + 10 - j] === bit)) score += 40
    }
  }
  for (let i = 0; i < size; i++) {
    finder(grid[i])
    finder(grid.map(row => row[i]))
  }
  let dark = 0
  for (const row of grid) for (const cell of row) dark += cell
  score += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10
  return score
}

function matrix(text) {
  if (typeof text !== 'string' || !text) throw new Error('QR payload required')
  let version = 1
  while (version <= 10 && !encodeData(text, version)) version++
  if (version > 10) throw new Error('QR payload is too long')
  const spec = versions[version]
  const reserved = blank(spec.size)
  placeFinder(reserved, 0, 0)
  placeFinder(reserved, 0, spec.size - 7)
  placeFinder(reserved, spec.size - 7, 0)
  placeAlign(reserved, version)
  placeTiming(reserved)
  placeVersion(reserved, version)
  reserveFormat(reserved)
  const reservedMask = reserved.map(row => row.map(cell => cell !== null))
  const codewords = interleave(encodeData(text, version), version)
  let best, bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const grid = reserved.map(row => row.slice())
    placeData(grid, reservedMask, codewords, mask)
    placeFormat(grid, mask)
    const score = penalty(grid)
    if (score < bestScore) {
      bestScore = score
      best = grid
    }
  }
  return best
}

function svg(text, size = 192) {
  const grid = matrix(text)
  const dim = grid.length
  const quiet = 4
  const scale = size / (dim + quiet * 2)
  let path = ''
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (grid[r][c]) path += `M${(c + quiet) * scale} ${(r + quiet) * scale}h${scale}v${scale}h${-scale}z`
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#111" d="${path}"/></svg>`
}

module.exports = { matrix, svg }
