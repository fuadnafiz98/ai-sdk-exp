// Forwards /api/* to the Python agent backend, streaming the response body.
const AGENT_URL = process.env.AGENT_URL ?? "http://127.0.0.1:8787"

const PASS_HEADERS = [
  "content-type",
  "cache-control",
  "content-disposition",
  "x-vercel-ai-ui-message-stream",
  "x-accel-buffering",
  "content-security-policy",
  "x-content-type-options",
]

// Hosts this app is served on. A DNS-rebinding page arrives with its own
// host name, so anything else is refused.
const ALLOWED_HOSTS = (
  process.env.ALLOWED_HOSTS ?? "localhost,127.0.0.1,[::1]"
).split(",")

function foreignHost(request: Request) {
  const host = request.headers.get("host")
  if (!host) return true
  try {
    return !ALLOWED_HOSTS.includes(new URL(`http://${host}`).hostname)
  } catch {
    return true
  }
}

// Only this app's own pages may call the API (CSRF guard).
function crossSite(request: Request) {
  const site = request.headers.get("sec-fetch-site")
  if (site && site !== "same-origin" && site !== "none") return true
  const origin = request.headers.get("origin")
  return origin !== null && origin !== new URL(request.url).origin
}

async function proxy(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  if (foreignHost(request) || crossSite(request)) {
    return Response.json(
      { detail: "Cross-origin requests are not allowed" },
      { status: 403 }
    )
  }
  const { path } = await params
  const search = new URL(request.url).search
  const target = `${AGENT_URL}/api/${path.map(encodeURIComponent).join("/")}${search}`
  const hasBody = request.method !== "GET" && request.method !== "HEAD"

  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers: { "content-type": request.headers.get("content-type") ?? "" },
      body: hasBody ? await request.text() : undefined,
      signal: request.signal,
      cache: "no-store",
    })
  } catch {
    return Response.json(
      {
        detail: `The agent backend is not reachable at ${AGENT_URL}. Start it with \`npm run dev\` in apps/agent.`,
      },
      { status: 502 }
    )
  }

  const headers = new Headers()
  for (const name of PASS_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) {
      headers.set(name, value)
    }
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE }
