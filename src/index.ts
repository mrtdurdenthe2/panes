#!/usr/bin/env bun

import { CliRenderEvents, createCliRenderer, FrameBufferRenderable, RGBA } from "@opentui/core"
import { KittyGraphics, type KittyPlacement } from "./kitty-graphics.js"
import { BLOCK_COUNT, PerlinBlocks } from "./perlin-blocks.js"

const ART = (await Bun.file(new URL("./wordmark.txt", import.meta.url)).text()).trimEnd().split("\n")
const ART_WIDTH = Math.max(...ART.map((line) => line.length))
const ART_HEIGHT = ART.length
const NOISE_CHARACTERS = ".,:;*#"
const NOISE_SEED = Math.floor(Math.random() * 0x7fffffff)
const BACKGROUND_COLOR = RGBA.fromInts(0, 0, 0, 255)
const NOISE_COLOR = RGBA.fromInts(42, 42, 42, 255)
const TEXT_COLOR = RGBA.fromInts(220, 220, 220, 255)
const BLOCK_SIZES = [
  { width: 6, height: 3 },
  { width: 7, height: 4 },
  { width: 8, height: 5 },
  { width: 9, height: 4 },
  { width: 10, height: 6 },
  { width: 6, height: 5 },
  { width: 8, height: 3 },
  { width: 10, height: 4 },
  { width: 7, height: 6 },
  { width: 9, height: 3 },
] as const

function createLetterInteriorMask(): boolean[] {
  const mask = new Array<boolean>(ART_WIDTH * ART_HEIGHT).fill(false)
  const occupiedColumns = new Array<boolean>(ART_WIDTH).fill(false)

  for (let x = 0; x < ART_WIDTH; x++) {
    occupiedColumns[x] = ART.some((line) => (line[x] ?? " ") !== " ")
  }

  for (let start = 0; start < ART_WIDTH; start++) {
    if (!occupiedColumns[start]) continue

    let end = start
    while (end + 1 < ART_WIDTH && occupiedColumns[end + 1]) end++

    let top = ART_HEIGHT
    let bottom = -1
    for (let y = 0; y < ART_HEIGHT; y++) {
      for (let x = start; x <= end; x++) {
        if ((ART[y]?.[x] ?? " ") !== " ") {
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
        }
      }
    }

    for (let y = top; y <= bottom; y++) {
      for (let x = start; x <= end; x++) {
        if ((ART[y]?.[x] ?? " ") === " ") mask[y * ART_WIDTH + x] = true
      }
    }

    start = end
  }

  return mask
}

const LETTER_INTERIOR_MASK = createLetterInteriorMask()

function overlaps(a: KittyPlacement, b: KittyPlacement, padding = 0): boolean {
  return !(
    a.x + a.width + padding <= b.x ||
    b.x + b.width + padding <= a.x ||
    a.y + a.height + padding <= b.y ||
    b.y + b.height + padding <= a.y
  )
}

function placeBlocks(width: number, height: number): KittyPlacement[] {
  const positions: KittyPlacement[] = []
  if (width < 6 || height < 3) return positions

  const art = {
    x: Math.max(0, Math.floor((width - ART_WIDTH) / 2)),
    y: Math.max(0, Math.floor((height - ART_HEIGHT) / 2)),
  }
  const canPlace = (candidate: KittyPlacement): boolean => {
    const hitsArtwork = !(
      candidate.x + candidate.width + 1 <= art.x ||
      art.x + ART_WIDTH + 1 <= candidate.x ||
      candidate.y + candidate.height + 1 <= art.y ||
      art.y + ART_HEIGHT + 1 <= candidate.y
    )
    return !hitsArtwork && !positions.some((position) => overlaps(candidate, position, 1))
  }

  const sizes = [...BLOCK_SIZES].sort(() => Math.random() - 0.5)
  for (const size of sizes) {
    const blockWidth = Math.min(size.width, width)
    const blockHeight = Math.min(size.height, height)
    for (let attempt = 0; attempt < 500; attempt++) {
      const candidate = {
        x: Math.floor(Math.random() * (width - blockWidth + 1)),
        y: Math.floor(Math.random() * (height - blockHeight + 1)),
        width: blockWidth,
        height: blockHeight,
      }
      if (canPlace(candidate)) {
        positions.push(candidate)
        break
      }
    }
  }

  for (let y = 0; y <= height - 3 && positions.length < BLOCK_COUNT; y++) {
    for (let x = 0; x <= width - 6 && positions.length < BLOCK_COUNT; x++) {
      const candidate = { x, y, width: 6, height: 3 }
      if (canPlace(candidate)) positions.push(candidate)
    }
  }

  return positions
}

const renderer = await createCliRenderer({
  exitOnCtrlC: true,
  targetFps: 24,
})
const scene = new FrameBufferRenderable(renderer, {
  id: "scene",
  width: renderer.terminalWidth,
  height: renderer.terminalHeight,
})
renderer.root.add(scene)

let shader: PerlinBlocks | null = null
const kitty = new KittyGraphics()
const kittySupported = Boolean(process.env.KITTY_WINDOW_ID) && !process.env.TMUX
let elapsed = 0
let backgroundNoise: string[] = []
let blockPositions = placeBlocks(renderer.terminalWidth, renderer.terminalHeight)
let pendingShaderFrame: {
  pixels: Uint8Array
  imageWidth: number
  imageHeight: number
  blockPixelWidth: number
  cellWidth: number
  cellHeight: number
} | null = null

function fade(value: number): number {
  return value * value * value * (value * (value * 6 - 15) + 10)
}

function gradientAt(x: number, y: number): readonly [number, number] {
  let hash = Math.imul(x + NOISE_SEED, 374761393) ^ Math.imul(y - NOISE_SEED, 668265263)
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
  const angle = ((hash >>> 0) / 0x100000000) * Math.PI * 2
  return [Math.cos(angle), Math.sin(angle)]
}

function perlin(x: number, y: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const dx = x - x0
  const dy = y - y0
  const [g00x, g00y] = gradientAt(x0, y0)
  const [g10x, g10y] = gradientAt(x0 + 1, y0)
  const [g01x, g01y] = gradientAt(x0, y0 + 1)
  const [g11x, g11y] = gradientAt(x0 + 1, y0 + 1)
  const bottomLeft = g00x * dx + g00y * dy
  const bottomRight = g10x * (dx - 1) + g10y * dy
  const topLeft = g01x * dx + g01y * (dy - 1)
  const topRight = g11x * (dx - 1) + g11y * (dy - 1)
  const u = fade(dx)
  const v = fade(dy)
  const bottom = bottomLeft + (bottomRight - bottomLeft) * u
  const top = topLeft + (topRight - topLeft) * u
  return bottom + (top - bottom) * v
}

function generateBackgroundNoise(width: number, height: number): void {
  const noise = new Array<string>(width * height)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = Math.max(0, Math.min(1, perlin(x * 0.09, y * 0.18) * 0.8 + 0.5))
      if (value <= 0.52) {
        noise[y * width + x] = " "
        continue
      }

      const clamped = Math.min(1, (value - 0.52) / 0.22)
      const index = Math.floor(clamped * (NOISE_CHARACTERS.length - 1))
      noise[y * width + x] = NOISE_CHARACTERS[index] ?? "."
    }
  }
  backgroundNoise = noise
}

function renderScene(): void {
  const buffer = scene.frameBuffer
  if (backgroundNoise.length !== buffer.width * buffer.height) {
    generateBackgroundNoise(buffer.width, buffer.height)
  }
  buffer.fillRect(0, 0, buffer.width, buffer.height, BACKGROUND_COLOR)
  for (let y = 0; y < buffer.height; y++) {
    for (let x = 0; x < buffer.width; x++) {
      buffer.setCell(x, y, backgroundNoise[y * buffer.width + x] ?? " ", NOISE_COLOR, BACKGROUND_COLOR)
    }
  }

  const artX = Math.max(0, Math.floor((buffer.width - ART_WIDTH) / 2))
  const artY = Math.max(0, Math.floor((buffer.height - ART_HEIGHT) / 2))

  for (let y = 0; y < ART.length; y++) {
    const line = ART[y] ?? ""
    for (let x = 0; x < line.length; x++) {
      const targetX = artX + x
      const targetY = artY + y
      const character = line[x] ?? " "
      if (character !== " " && targetX < buffer.width && targetY < buffer.height) {
        buffer.setCell(targetX, targetY, character, TEXT_COLOR, BACKGROUND_COLOR)
      } else if (LETTER_INTERIOR_MASK[y * ART_WIDTH + x] && targetX < buffer.width && targetY < buffer.height) {
        buffer.setCell(targetX, targetY, " ", TEXT_COLOR, BACKGROUND_COLOR)
      }
    }
  }

  renderer.requestRender()
}

renderer.on("resize", (width, height) => {
  if (kittySupported) kitty.clear()
  pendingShaderFrame = null
  shader?.destroy()
  shader = null
  scene.frameBuffer.resize(width, height)
  generateBackgroundNoise(width, height)
  blockPositions = placeBlocks(width, height)
  renderScene()
})
renderer.on(CliRenderEvents.DESTROY, () => {
  if (kittySupported) kitty.clear()
  pendingShaderFrame = null
  shader?.destroy()
  shader = null
})
renderer.on(CliRenderEvents.FRAME, () => {
  if (!pendingShaderFrame) return
  const frame = pendingShaderFrame
  pendingShaderFrame = null
  kitty.draw(
    frame.pixels,
    frame.imageWidth,
    frame.imageHeight,
    frame.blockPixelWidth,
    frame.cellWidth,
    frame.cellHeight,
    blockPositions,
  )
})

renderer.setFrameCallback(async (deltaMs) => {
  if (!kittySupported || blockPositions.length === 0) return
  elapsed += deltaMs / 1000
  const resolution = renderer.resolution
  const cellWidth = resolution
    ? Math.max(1, Math.round(resolution.width / renderer.terminalWidth))
    : Math.max(1, Number(process.env.CELL_PIXEL_WIDTH) || 10)
  const cellHeight = resolution
    ? Math.max(1, Math.round(resolution.height / renderer.terminalHeight))
    : Math.max(1, Number(process.env.CELL_PIXEL_HEIGHT) || 20)

  if (!shader || shader.cellWidth !== cellWidth || shader.cellHeight !== cellHeight) {
    shader?.destroy()
    shader = await PerlinBlocks.create(cellWidth, cellHeight)
  }

  pendingShaderFrame = {
    pixels: await shader.render(elapsed),
    imageWidth: shader.imageWidth,
    imageHeight: shader.imageHeight,
    blockPixelWidth: shader.blockPixelWidth,
    cellWidth: shader.cellWidth,
    cellHeight: shader.cellHeight,
  }
})

renderScene()
renderer.start()
