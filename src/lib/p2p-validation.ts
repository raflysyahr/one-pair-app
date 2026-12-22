export const MAX_MEDIA_BYTES = 200 * 1024 * 1024
export const MAX_UPDATE_BYTES = 16 * 1024 * 1024
export const MAX_STATE_VECTOR_BYTES = 1024 * 1024

export type IncomingMediaMetadata = {id: string; mime: string; name?: string}

export const toBinary = (value: unknown, maxBytes: number): Uint8Array | null => {
  let bytes: Uint8Array
  if (value instanceof Uint8Array) bytes = value
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value)
  else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  else return null
  return bytes.byteLength > 0 && bytes.byteLength <= maxBytes ? bytes : null
}

export const isMediaMetadata = (value: unknown): value is IncomingMediaMetadata => {
  if (!value || typeof value !== 'object') return false
  const metadata = value as Record<string, unknown>
  return (
    typeof metadata.id === 'string' &&
    /^[a-z0-9]{1,64}$/.test(metadata.id) &&
    typeof metadata.mime === 'string' &&
    metadata.mime.length > 0 &&
    metadata.mime.length <= 128 &&
    /^[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*$/.test(metadata.mime) &&
    (metadata.name === undefined || metadata.name === null ||
      (typeof metadata.name === 'string' && metadata.name.length <= 255))
  )
}
