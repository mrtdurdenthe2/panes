# OpenTUI ASCII Concept

A centered ASCII wordmark rendered over static, clamped Perlin ASCII noise on pure black. Ten multicolor fBm blocks, ranging from `6x3` to `10x6` cells, are randomly placed around the wordmark and composited at pixel resolution with the Kitty graphics protocol.

![OpenTUI shader composition](showcase.png)

## Run

Requires Bun 1.3 or newer.

```sh
bun install
bun start
```

Press `Ctrl+C` to quit.

Run directly in Kitty rather than through tmux. If terminal pixel-size detection is unavailable, set `CELL_PIXEL_WIDTH` and `CELL_PIXEL_HEIGHT`.
