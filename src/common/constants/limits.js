// Request bodies are at most 64 KB (API, section 10): anything larger gets
// 413 TOO_LARGE before it's read
export const MAX_PAYLOAD_BYTES = 64 * 1024
