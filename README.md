# OpenTUI Shader-Filled Glyphs

A small proof of concept that fills six adjacent `█` characters with a real WGSL Perlin-noise shader.

The rendering pipeline is:

```text
6 full-block masks -> WebGPU compute shader -> transparent RGBA -> Kitty graphics placement
                                      OpenTUI -> layout, labels, and keyboard input
```

The output image is exactly six terminal cells wide and one cell high. Each full-block mask occupies one complete monospace cell, and the noise field flows continuously across all six blocks.

## Run

Requires Bun 1.3 or newer.

```sh
bun install
bun start
```

Run it directly in Kitty, not through tmux. Press `Space` to pause, `R` to reset, and `Q` or `Ctrl+C` to quit.

OpenTUI normally discovers the terminal's pixel resolution. If that query is unavailable, override the `10x20` fallback cell size with `CELL_PIXEL_WIDTH` and `CELL_PIXEL_HEIGHT`.
