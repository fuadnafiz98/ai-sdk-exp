// Parses a saved SSE response with the same schema and reducer useChat uses.
// Usage: node scripts/check-stream.mjs <file.sse>
import { readFileSync } from "node:fs"
import process from "node:process"
import {
  parseJsonEventStream,
  readUIMessageStream,
  uiMessageChunkSchema,
} from "ai"

const body = new Blob([readFileSync(process.argv[2])]).stream()
const chunks = parseJsonEventStream({
  stream: body,
  schema: uiMessageChunkSchema,
}).pipeThrough(
  new TransformStream({
    transform(result, controller) {
      if (!result.success) {
        throw result.error
      }
      controller.enqueue(result.value)
    },
  })
)

let last
for await (const message of readUIMessageStream({ stream: chunks })) {
  last = message
}
console.log(JSON.stringify(last, null, 1))
