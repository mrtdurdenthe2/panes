import { createWebGPUDevice, setupGlobals } from "bun-webgpu"

export const MAX_BLOCK_WIDTH = 10
export const MAX_BLOCK_HEIGHT = 6
export const BLOCK_COUNT = 10

const SHADER = /* wgsl */ `
struct Params {
  cell_width: u32,
  cell_height: u32,
  time: f32,
  padding: f32,
}

@group(0) @binding(0) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(1) var<uniform> params: Params;

fn gradient(cell: vec2f) -> vec2f {
  let angle = fract(sin(dot(cell, vec2f(127.1, 311.7))) * 43758.5453) * 6.2831853;
  return vec2f(cos(angle), sin(angle));
}

fn perlin(point: vec2f) -> f32 {
  let cell = floor(point);
  let local = fract(point);
  let fade = local * local * local * (local * (local * 6.0 - 15.0) + 10.0);
  let bottom_left = dot(gradient(cell), local);
  let bottom_right = dot(gradient(cell + vec2f(1.0, 0.0)), local - vec2f(1.0, 0.0));
  let top_left = dot(gradient(cell + vec2f(0.0, 1.0)), local - vec2f(0.0, 1.0));
  let top_right = dot(gradient(cell + vec2f(1.0, 1.0)), local - vec2f(1.0, 1.0));
  return mix(mix(bottom_left, bottom_right, fade.x), mix(top_left, top_right, fade.x), fade.y);
}

fn fbm(point: vec2f) -> f32 {
  var value = 0.0;
  var amplitude = 0.55;
  var frequency = 1.0;
  for (var octave = 0; octave < 4; octave++) {
    value += perlin(point * frequency) * amplitude;
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return value * 0.5 + 0.5;
}

fn palette_start(block: u32) -> vec3f {
  switch block {
    case 0u: { return vec3f(0.31, 0.76, 0.95); }
    case 1u: { return vec3f(0.34, 0.96, 0.29); }
    case 2u: { return vec3f(0.86, 0.30, 0.91); }
    case 3u: { return vec3f(0.92, 0.93, 1.00); }
    case 4u: { return vec3f(0.32, 1.00, 0.72); }
    case 5u: { return vec3f(1.00, 0.36, 0.72); }
    case 6u: { return vec3f(0.30, 0.92, 1.00); }
    case 7u: { return vec3f(0.76, 1.00, 0.22); }
    case 8u: { return vec3f(0.82, 0.72, 1.00); }
    default: { return vec3f(0.38, 0.82, 1.00); }
  }
}

fn palette_end(block: u32) -> vec3f {
  switch block {
    case 0u: { return vec3f(0.07, 0.43, 0.98); }
    case 1u: { return vec3f(0.70, 1.00, 0.00); }
    case 2u: { return vec3f(0.37, 0.06, 0.96); }
    case 3u: { return vec3f(0.35, 0.38, 1.00); }
    case 4u: { return vec3f(0.05, 0.64, 0.95); }
    case 5u: { return vec3f(1.00, 0.18, 0.34); }
    case 6u: { return vec3f(0.12, 0.30, 1.00); }
    case 7u: { return vec3f(0.05, 0.76, 0.55); }
    case 8u: { return vec3f(0.42, 0.28, 1.00); }
    default: { return vec3f(0.55, 0.20, 1.00); }
  }
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  let block_pixel_width = params.cell_width * ${MAX_BLOCK_WIDTH}u;
  let image_width = block_pixel_width * ${BLOCK_COUNT}u;
  let image_height = params.cell_height * ${MAX_BLOCK_HEIGHT}u;
  let index = invocation.x;
  if (index >= image_width * image_height) {
    return;
  }

  let x = index % image_width;
  let y = index / image_width;
  let block = x / block_pixel_width;
  let local_x = x % block_pixel_width;
  let uv = vec2f(f32(local_x), f32(y)) / f32(params.cell_height);
  let offset = vec2f(f32(block) * 8.73, f32(block) * 3.17);
  let drift = vec2f(params.time * 0.65, -params.time * 0.42);
  let warp = vec2f(
    fbm(uv * 0.42 + offset + drift),
    fbm(uv * 0.42 + offset + vec2f(19.4, 7.2) - drift * 0.7),
  );
  let noise = clamp(fbm(uv * 0.72 + offset + drift + warp * 1.25), 0.0, 1.0);
  let color_noise = clamp(fbm(uv * 0.48 + offset * 1.7 - drift * 0.45), 0.0, 1.0);
  let palette_mix = smoothstep(0.34, 0.66, color_noise * 0.65 + noise * 0.35);
  let palette_color = mix(palette_start(block), palette_end(block), palette_mix);
  let peak = max(palette_color.r, max(palette_color.g, palette_color.b));
  let bright_color = palette_color / max(peak, 0.001) * 0.95;
  let saturation = 0.34 + smoothstep(0.34, 0.66, noise) * 0.64;
  let color = mix(vec3f(0.82), bright_color, saturation);
  let red = u32(color.r * 255.0);
  let green = u32(color.g * 255.0);
  let blue = u32(color.b * 255.0);
  pixels[index] = red | (green << 8u) | (blue << 16u) | (255u << 24u);
}
`

setupGlobals()

export class PerlinBlocks {
  readonly blockPixelWidth: number
  readonly blockPixelHeight: number
  readonly imageWidth: number
  readonly imageHeight: number

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    private readonly bindGroup: GPUBindGroup,
    private readonly paramsBuffer: GPUBuffer,
    private readonly outputBuffer: GPUBuffer,
    private readonly readbackBuffer: GPUBuffer,
    readonly cellWidth: number,
    readonly cellHeight: number,
  ) {
    this.blockPixelWidth = cellWidth * MAX_BLOCK_WIDTH
    this.blockPixelHeight = cellHeight * MAX_BLOCK_HEIGHT
    this.imageWidth = this.blockPixelWidth * BLOCK_COUNT
    this.imageHeight = this.blockPixelHeight
  }

  static async create(cellWidth: number, cellHeight: number): Promise<PerlinBlocks> {
    const device = await createWebGPUDevice()
    const byteLength = cellWidth * MAX_BLOCK_WIDTH * BLOCK_COUNT * cellHeight * MAX_BLOCK_HEIGHT * 4
    const outputBuffer = device.createBuffer({
      label: "Perlin block pixels",
      size: byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    })
    const readbackBuffer = device.createBuffer({
      label: "Perlin block readback",
      size: byteLength,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const paramsBuffer = device.createBuffer({
      label: "Perlin block parameters",
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    const module = device.createShaderModule({ label: "Multicolor Perlin block shader", code: SHADER })
    const pipeline = device.createComputePipeline({
      label: "Multicolor Perlin block pipeline",
      layout: "auto",
      compute: { module, entryPoint: "main" },
    })
    const bindGroup = device.createBindGroup({
      label: "Multicolor Perlin block bindings",
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: outputBuffer } },
        { binding: 1, resource: { buffer: paramsBuffer } },
      ],
    })

    return new PerlinBlocks(device, pipeline, bindGroup, paramsBuffer, outputBuffer, readbackBuffer, cellWidth, cellHeight)
  }

  async render(time: number): Promise<Uint8Array> {
    const params = new ArrayBuffer(16)
    const view = new DataView(params)
    view.setUint32(0, this.cellWidth, true)
    view.setUint32(4, this.cellHeight, true)
    view.setFloat32(8, time, true)
    this.device.queue.writeBuffer(this.paramsBuffer, 0, params)

    const encoder = this.device.createCommandEncoder({ label: "Multicolor Perlin block frame" })
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bindGroup)
    pass.dispatchWorkgroups(Math.ceil((this.imageWidth * this.imageHeight) / 64))
    pass.end()
    encoder.copyBufferToBuffer(this.outputBuffer, 0, this.readbackBuffer, 0, this.outputBuffer.size)
    this.device.queue.submit([encoder.finish()])

    await this.readbackBuffer.mapAsync(GPUMapMode.READ)
    const pixels = new Uint8Array(this.readbackBuffer.getMappedRange()).slice()
    this.readbackBuffer.unmap()
    return pixels
  }

  destroy(): void {
    this.paramsBuffer.destroy()
    this.outputBuffer.destroy()
    this.readbackBuffer.destroy()
    this.device.destroy()
  }
}
