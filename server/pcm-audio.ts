export function validatePcm16(buffer: Buffer): void {
  if (buffer.length === 0 || buffer.length % Int16Array.BYTES_PER_ELEMENT !== 0) {
    throw new TypeError("Audio must be a non-empty 16-bit PCM buffer.");
  }
}
