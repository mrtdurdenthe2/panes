#!/usr/bin/env bun

import {
  BoxRenderable,
  CliRenderEvents,
  createCliRenderer,
  TextRenderable,
  type KeyEvent,
} from "@opentui/core"
import { KittyGraphics } from "./kitty-graphics.js"
import { PerlinGlyphShader } from "./perlin-shader.js"

const BLOCK_COUNT = 6
const TEXT = "█".repeat(BLOCK_COUNT)

function createGlyphMask(cellWidth: number, cellHeight: number): Uint32Array {
  return new Uint32Array(cellWidth * BLOCK_COUNT * cellHeight).fill(255)
}

const renderer = await createCliRenderer({
  exitOnCtrlC: true,
  targetFps: 30,
})
const kittySupported = Boolean(process.env.KITTY_WINDOW_ID) && !process.env.TMUX
const kitty = new KittyGraphics()
let shader: PerlinGlyphShader | null = null
let paused = false
let elapsed = 0
let needsFrame = true

const background = new BoxRenderable(renderer, {
  id: "background",
  width: "100%",
  height: "100%",
  backgroundColor: "#080b14",
})
const title = new TextRenderable(renderer, {
  id: "title",
  content: "PIXEL SHADER / TERMINAL GLYPHS",
  fg: "#6f7f9f",
  position: "absolute",
})
const description = new TextRenderable(renderer, {
  id: "description",
  content: kittySupported ? "WGSL Perlin noise clipped to six full-block cells" : "Run directly in Kitty to see the shader",
  fg: "#d5ddf0",
  position: "absolute",
})
const fallback = new TextRenderable(renderer, {
  id: "fallback",
  content: kittySupported ? "     " : TEXT,
  fg: "#46d9c5",
  position: "absolute",
})
const controls = new TextRenderable(renderer, {
  id: "controls",
  content: "space pause  r reset  q quit",
  fg: "#65718a",
  position: "absolute",
})

background.add(title)
background.add(description)
background.add(fallback)
background.add(controls)
renderer.root.add(background)

function layout(width: number, height: number): void {
  const imageColumn = Math.max(0, Math.floor((width - TEXT.length) / 2))
  const imageRow = Math.max(0, Math.floor(height / 2))
  title.x = Math.max(0, Math.floor((width - title.content.toString().length) / 2))
  title.y = Math.max(0, imageRow - 4)
  description.x = Math.max(0, Math.floor((width - description.content.toString().length) / 2))
  description.y = Math.max(0, imageRow - 2)
  fallback.x = imageColumn
  fallback.y = imageRow
  controls.x = Math.max(0, Math.floor((width - controls.content.toString().length) / 2))
  controls.y = Math.min(height - 1, imageRow + 3)
  needsFrame = true
}

function cellSize(): { width: number; height: number } {
  const resolution = renderer.resolution
  const fallbackWidth = Math.max(5, Number(process.env.CELL_PIXEL_WIDTH) || 10)
  const fallbackHeight = Math.max(7, Number(process.env.CELL_PIXEL_HEIGHT) || 20)
  if (!resolution || renderer.terminalWidth <= 0 || renderer.terminalHeight <= 0) {
    return { width: fallbackWidth, height: fallbackHeight }
  }

  return {
    width: Math.max(5, Math.round(resolution.width / renderer.terminalWidth)),
    height: Math.max(7, Math.round(resolution.height / renderer.terminalHeight)),
  }
}

renderer.on("resize", (width, height) => layout(width, height))
renderer.on(CliRenderEvents.DESTROY, () => {
  kitty.clear()
  shader?.destroy()
  shader = null
})
renderer.keyInput.on("keypress", (key: KeyEvent) => {
  if (key.name === "space") {
    paused = !paused
    controls.content = paused ? "space resume  r reset  q quit" : "space pause  r reset  q quit"
  } else if (key.name === "r") {
    elapsed = 0
    needsFrame = true
  } else if (key.name === "q") {
    renderer.destroy()
  }
})

renderer.setFrameCallback(async (deltaMs) => {
  if (!kittySupported || (paused && !needsFrame)) return
  if (!paused) elapsed += deltaMs / 1000

  const cell = cellSize()
  const pixelWidth = cell.width * TEXT.length
  if (!shader || shader.width !== pixelWidth || shader.height !== cell.height) {
    shader?.destroy()
    shader = await PerlinGlyphShader.create(pixelWidth, cell.height, createGlyphMask(cell.width, cell.height))
  }

  const pixels = await shader.render(elapsed)
  const column = Math.max(0, Math.floor((renderer.terminalWidth - TEXT.length) / 2)) + 1
  const row = Math.max(0, Math.floor(renderer.terminalHeight / 2)) + 1
  kitty.draw(pixels, shader.width, shader.height, column, row, TEXT.length)
  needsFrame = false
})

layout(renderer.terminalWidth, renderer.terminalHeight)
renderer.start()
