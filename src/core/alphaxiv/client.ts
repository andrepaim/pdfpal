import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import type { Capabilities } from '../../shared/alphaxiv.js'

export const resource = 'https://api.alphaxiv.org/mcp/v1'
export class AlphaError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
export function invalid(): never {
  throw new AlphaError('FORMAT', 'alphaXiv returned an unfamiliar result. Try refreshing later.')
}
const formats = {
  get_for_you_feed: { limit: 'integer' },
  list_library: { include_papers: 'boolean' },
  discover_papers: { question: 'string', keywords: 'array', difficulty: 'number', prioritize: 'string' },
}
export type Method = keyof typeof formats
async function usingClient<T>(token: string, signal: AbortSignal, run: (client: Client) => Promise<T>) {
  const client = new Client({ name: 'pdfpal', version: '1.0' })
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    authProvider: { token: async () => token },
    requestInit: { redirect: 'error' },
    fetch: async (url, init) => {
      if (String(url) !== resource) throw new Error('Invalid resource')
      const response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
      })
      if (response.status === 429)
        throw new AlphaError('RATE_LIMIT', 'alphaXiv rate or quota limit reached. Try later.')
      return response
    },
  })
  try {
    await client.connect(transport, { timeout: 15000, signal })
    return await run(client)
  } catch (error) {
    if (error instanceof UnauthorizedError) throw new AlphaError('AUTH', 'Reconnect alphaXiv.')
    if (error instanceof AlphaError) throw error
    throw new AlphaError('NETWORK', 'Could not reach alphaXiv. Check your connection and try again.')
  } finally {
    await client.close().catch(() => {})
  }
}

export function capabilities(token: string, signal: AbortSignal): Promise<Capabilities> {
  return usingClient(token, signal, async (client) => {
    const { tools } = await client.listTools(undefined, { signal, timeout: 15000 })
    function compatible(name: Method) {
      const schema = tools.find((t) => t.name === name)?.inputSchema
      const fields = schema?.properties as Record<string, { type?: string }> | undefined
      return (
        !!schema &&
        Object.entries(formats[name]).every(([key, type]) => fields?.[key]?.type === type) &&
        (schema.required ?? []).every(
          (k) => Object.hasOwn(formats[name], k) && k !== 'prioritize' && k !== 'include_papers',
        )
      )
    }
    return {
      feed: compatible('get_for_you_feed'),
      saved: compatible('list_library'),
      similar: compatible('discover_papers'),
    }
  })
}
export function call(
  token: string,
  name: Method,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<unknown> {
  if (!Object.hasOwn(formats, name)) invalid()
  return usingClient(token, signal, async (client) => {
    const result = await client.callTool(
      { name, arguments: args },
      { signal, timeout: name === 'discover_papers' ? 90000 : 30000 },
    )
    const text = result.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n')
    if (result.isError) {
      if (/quota|limit|credits/i.test(text)) throw new AlphaError('QUOTA', 'alphaXiv quota reached. Try later.')
      throw new AlphaError('PROVIDER', 'alphaXiv could not complete that request.')
    }
    if (name === 'discover_papers') return text
    if (result.structuredContent) return result.structuredContent
    try {
      return JSON.parse(text)
    } catch {
      invalid()
    }
  })
}
