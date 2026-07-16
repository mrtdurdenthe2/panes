import { createWebGPUDevice, setupGlobals } from "bun-webgpu"

const SHADER = /* wgsl */ `
struct Params {
  width: u32,
  height: u32,
  time: f32,
  padding: f32,
}

@group(0) @binding(0) var<storage, read> glyph_mask: array<u32>;
@group(0) @binding(1) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(2) var<uniform> params: Params;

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

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  let index = invocation.x;
  let pixel_count = params.width * params.height;
  if (index >= pixel_count) {
    return;
  }

  let x = index % params.width;
  let y = index / params.width;
  let aspect = f32(params.width) / f32(params.height);
  var uv = vec2f(f32(x) / f32(params.width), f32(y) / f32(params.height));
  uv.x *= aspect;

  let drift = vec2f(params.time * 0.32, -params.time * 0.21);
  let noise = clamp(fbm(uv * 3.2 + drift), 0.0, 1.0);
  let pulse = 0.5 + 0.5 * sin(noise * 8.0 + params.time * 1.8);
  let deep = vec3f(0.08, 0.35, 0.95);
  let bright = vec3f(0.25 + pulse * 0.35, 0.95, 0.78);
  let color = mix(deep, bright, smoothstep(0.18, 0.82, noise));
  let alpha = glyph_mask[index] & 255u;

  let red = u32(clamp(color.r, 0.0, 1.0) * 255.0);
  let green = u32(clamp(color.g, 0.0, 1.0) * 255.0);
  let blue = u32(clamp(color.b, 0.0, 1.0) * 255.0);
  pixels[index] = red | (green << 8u) | (blue << 16u) | (alpha << 24u);
}
`

setupGlobals()

export class PerlinGlyphShader {
  private constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    private readonly bindGroup: GPUBindGroup,
    private readonly paramsBuffer: GPUBuffer,
    private readonly maskBuffer: GPUBuffer,
    private readonly outputBuffer: GPUBuffer,
    private readonly readbackBuffer: GPUBuffer,
    readonly width: number,
    readonly height: number,
  ) {}

  static async create(width: number, height: number, mask: Uint32Array): Promise<PerlinGlyphShader> {
    const device = await createWebGPUDevice()
    const byteLength = width * height * 4
    const maskBuffer = device.createBuffer({
      label: "Glyph mask",
      size: byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    const outputBuffer = device.createBuffer({
      label: "Shader RGBA output",
      size: byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    })
    const readbackBuffer = device.createBuffer({
      label: "Shader readback",
      size: byteLength,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const paramsBuffer = device.createBuffer({
      label: "Shader parameters",
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    device.queue.writeBuffer(maskBuffer, 0, mask.buffer as ArrayBuffer, mask.byteOffset, mask.byteLength)

    const module = device.createShaderModule({ label: "Perlin glyph shader", code: SHADER })
    const pipeline = device.createComputePipeline({
      label: "Perlin glyph pipeline",
      layout: "auto",
      compute: { module, entryPoint: "main" },
    })
    const bindGroup = device.createBindGroup({
      label: "Perlin glyph bindings",
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: maskBuffer } },
        { binding: 1, resource: { buffer: outputBuffer } },
        { binding: 2, resource: { buffer: paramsBuffer } },
      ],
    })

    return new PerlinGlyphShader(
      device,
      pipeline,
      bindGroup,
      paramsBuffer,
      maskBuffer,
      outputBuffer,
      readbackBuffer,
      width,
      height,
    )
  }

  async render(time: number): Promise<Uint8Array> {
    const params = new ArrayBuffer(16)
    const view = new DataView(params)
    view.setUint32(0, this.width, true)
    view.setUint32(4, this.height, true)
    view.setFloat32(8, time, true)
    this.device.queue.writeBuffer(this.paramsBuffer, 0, params)

    const encoder = this.device.createCommandEncoder({ label: "Perlin glyph frame" })
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bindGroup)
    pass.dispatchWorkgroups(Math.ceil((this.width * this.height) / 64))
    pass.end()
    encoder.copyBufferToBuffer(this.outputBuffer, 0, this.readbackBuffer, 0, this.outputBuffer.size)
    this.device.queue.submit([encoder.finish()])

    await this.readbackBuffer.mapAsync(GPUMapMode.READ)
    const pixels = new Uint8Array(this.readbackBuffer.getMappedRange()).slice()
    this.readbackBuffer.unmap()
    return pixels
  }

  destroy(): void {
    this.maskBuffer.destroy()
    this.outputBuffer.destroy()
    this.readbackBuffer.destroy()
    this.paramsBuffer.destroy()
    this.device.destroy()
  }
}
