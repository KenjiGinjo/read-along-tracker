class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.targetRate = 16000
    this.pending = []
    this.pendingLength = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    const down = downsample(channel, sampleRate, this.targetRate)
    if (!down.length) return true
    this.pending.push(down)
    this.pendingLength += down.length
    if (this.pendingLength < this.targetRate / 10) return true
    const merged = new Float32Array(this.pendingLength)
    let offset = 0
    for (const chunk of this.pending) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    this.pending = []
    this.pendingLength = 0
    this.port.postMessage(merged, [merged.buffer])
    return true
  }
}

function downsample(buffer, inputRate, outputRate) {
  if (inputRate === outputRate) return new Float32Array(buffer)
  const ratio = inputRate / outputRate
  const length = Math.floor(buffer.length / ratio)
  const result = new Float32Array(length)
  let offset = 0
  for (let i = 0; i < length; i += 1) {
    const next = Math.min(buffer.length, Math.round((i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = offset; j < next; j += 1) {
      sum += buffer[j]
      count += 1
    }
    result[i] = count ? sum / count : 0
    offset = next
  }
  return result
}

registerProcessor('pcm-capture', PcmCapture)
