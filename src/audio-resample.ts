export function resampleToMono(
  channels: Float32Array[],
  sourceRate: number,
  targetRate = 16000,
): Float32Array {
  if (!channels.length || !channels[0].length || sourceRate <= 0 || targetRate <= 0) {
    throw new TypeError("Audio channels and sample rates must be valid.");
  }
  const sourceLength = Math.min(...channels.map(channel => channel.length));
  const mono = new Float32Array(sourceLength);
  for (const channel of channels) {
    for (let index = 0; index < sourceLength; index++) mono[index] += channel[index] / channels.length;
  }
  if (sourceRate === targetRate) return mono;

  const targetLength = Math.round(sourceLength * targetRate / sourceRate);
  const result = new Float32Array(targetLength);
  for (let index = 0; index < targetLength; index++) {
    const position = index * sourceRate / targetRate;
    const left = Math.floor(position);
    const right = Math.min(left + 1, sourceLength - 1);
    const fraction = position - left;
    result[index] = mono[left] * (1 - fraction) + mono[right] * fraction;
  }
  return result;
}

export function floatToPcm16(samples: Float32Array): ArrayBuffer {
  const bytes = new ArrayBuffer(samples.length * Int16Array.BYTES_PER_ELEMENT);
  const view = new DataView(bytes);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(index * Int16Array.BYTES_PER_ELEMENT, sample < 0 ? sample * 32768 : sample * 32767, true);
  }
  return bytes;
}
