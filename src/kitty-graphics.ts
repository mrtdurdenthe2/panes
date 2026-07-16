const ESC = "\x1b"
const IMAGE_IDS = [861031, 861032] as const
const CHUNK_SIZE = 4096

export interface KittyPlacement {
  x: number
  y: number
  width: number
  height: number
}

export class KittyGraphics {
  private frame = 0
  private activeImage: number | null = null

  draw(
    pixels: Uint8Array,
    imageWidth: number,
    imageHeight: number,
    blockPixelWidth: number,
    cellWidth: number,
    cellHeight: number,
    placements: KittyPlacement[],
  ): void {
    const imageId = IMAGE_IDS[this.frame % IMAGE_IDS.length]
    const payload = Buffer.from(pixels).toString("base64")
    let output = `${ESC}[s`

    for (let offset = 0; offset < payload.length; offset += CHUNK_SIZE) {
      const chunk = payload.slice(offset, offset + CHUNK_SIZE)
      const more = offset + CHUNK_SIZE < payload.length ? 1 : 0
      const controls =
        offset === 0 ? `a=t,f=32,s=${imageWidth},v=${imageHeight},i=${imageId},q=2,m=${more}` : `m=${more}`
      output += `${ESC}_G${controls};${chunk}${ESC}\\`
    }

    for (let index = 0; index < placements.length; index++) {
      const placement = placements[index]
      if (!placement) continue
      const pixelWidth = placement.width * cellWidth
      const pixelHeight = placement.height * cellHeight
      output += `${ESC}[${placement.y + 1};${placement.x + 1}H`
      output += `${ESC}_Ga=p,i=${imageId},p=${index + 1},x=${index * blockPixelWidth},y=0,w=${pixelWidth},h=${pixelHeight},c=${placement.width},r=${placement.height},z=10,C=1,q=2${ESC}\\`
    }

    if (this.activeImage !== null && this.activeImage !== imageId) {
      output += `${ESC}_Ga=d,d=I,i=${this.activeImage},q=2${ESC}\\`
    }

    output += `${ESC}[u`
    process.stdout.write(output)
    this.activeImage = imageId
    this.frame++
  }

  clear(): void {
    let output = ""
    for (const imageId of IMAGE_IDS) {
      output += `${ESC}_Ga=d,d=I,i=${imageId},q=2${ESC}\\`
    }
    process.stdout.write(output)
    this.activeImage = null
  }
}
