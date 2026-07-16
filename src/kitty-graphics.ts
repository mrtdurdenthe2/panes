const ESC = "\x1b"
const IMAGE_IDS = [724031, 724032] as const
const CHUNK_SIZE = 4096

export class KittyGraphics {
  private frame = 0
  private activeImage: number | null = null

  draw(
    pixels: Uint8Array,
    width: number,
    height: number,
    column: number,
    row: number,
    columns: number,
  ): void {
    const imageId = IMAGE_IDS[this.frame % IMAGE_IDS.length]
    const payload = Buffer.from(pixels).toString("base64")
    let output = `${ESC}[s${ESC}[${row};${column}H`

    for (let offset = 0; offset < payload.length; offset += CHUNK_SIZE) {
      const chunk = payload.slice(offset, offset + CHUNK_SIZE)
      const more = offset + CHUNK_SIZE < payload.length ? 1 : 0
      const controls =
        offset === 0
          ? `a=T,f=32,s=${width},v=${height},i=${imageId},p=1,c=${columns},r=1,z=10,C=1,q=2,m=${more}`
          : `m=${more}`
      output += `${ESC}_G${controls};${chunk}${ESC}\\`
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
