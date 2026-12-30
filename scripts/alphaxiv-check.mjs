// AX-01. Manual contract check. No PDFPal runtime, database, assistants or persisted credentials.
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const endpoint = 'https://api.alphaxiv.org/mcp/v1'
const issuer = 'https://api.alphaxiv.org/auth'
const metadata = 'https://api.alphaxiv.org/.well-known/oauth-protected-resource/mcp/v1'
const authorization = 'https://api.alphaxiv.org/.well-known/oauth-authorization-server/auth'
const expected = {
  get_for_you_feed: { limit: 'integer' },
  list_library: { include_papers: 'boolean', paper_ids_or_urls: 'array' },
  discover_papers: { question: 'string', keywords: 'array', difficulty: 'number', prioritize: 'string',
    published_after: 'string', published_before: 'string' },
}

// Only report known field names and types, including on unexpected or hostile responses.
function schemaSummary(tool, fields) {
  if (!tool) return { available: false }
  const { properties = {}, required = [] } = tool.inputSchema
  const parameters = {}
  for (const [field, type] of Object.entries(fields)) {
    const actual = properties[field]?.type
    parameters[field] = actual === type || (actual === 'integer' && type === 'number') ? actual
      : properties[field] ? 'unexpected' : 'missing'
  }
  return { available: true, parameters, required: required.filter(field => Object.hasOwn(fields, field)),
    unknownRequired: required.filter(field => !Object.hasOwn(fields, field)).length,
    outputSchema: Boolean(tool.outputSchema) }
}

const knownFields = ['folders', 'folder_id', 'parent_id', 'name', 'type', 'sharing_status', 'paper_count',
  'papers_truncated', 'papers', 'universal_paper_id', 'id', 'paper_id', 'title', 'publication_date',
  'is_private', 'private', 'is_public', 'is_upload', 'is_uploaded', 'is_user_uploaded', 'visibility',
  'source', 'source_type', 'paper_type', 'version', 'version_id', 'arxiv_id', 'canonical_id', 'data', 'result']
function shape(value, depth = 0) {
  if (value === null) return 'null'
  if (depth > 4) return 'nested'
  if (Array.isArray(value)) return { count: value.length, ...(value.length ? { first: shape(value[0], depth + 1) } : {}) }
  if (typeof value !== 'object') return typeof value
  const keys = knownFields.filter(field => Object.hasOwn(value, field))
  return { fields: Object.fromEntries(keys.map(key => [key, shape(value[key], depth + 1)])),
    unknownFields: Object.keys(value).length - keys.length }
}

function summarize(result, label) {
  const text = result.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
  if (result.isError) return { status: /quota|usage limit/i.test(text) ? 'quota' : 'tool-error' }
  let payload = result.structuredContent
  let format = 'structured'
  if (payload === undefined) {
    try { payload = JSON.parse(text); format = 'json-text' }
    catch {
      if (label === 'topic' && text.trim()) {
        const ids = [...text.matchAll(/\[ID=([^\]\s]+)\]/g)].map(match => match[1])
        const links = [...text.matchAll(/https:\/\/(?:www\.)?alphaxiv\.org\/abs\/([\w.\/-]+)/g)].map(match => match[1])
        const match = ids.length > 0 && ids.length === links.length && ids.every((id, i) => id === links[i])
        return { status: match ? 'received' : 'review-text', format: 'text',
          idMarkers: ids.length, distinctIds: new Set(ids).size, linksMatchOrder: match }
      }
      return { status: text.trim() ? 'review-text' : 'empty', format: 'text',
        idMarkers: (text.match(/\[ID=/g) ?? []).length, truncationMarker: /truncated/i.test(text) }
    }
  }
  const summary = { status: 'received', format, shape: shape(payload) }
  if (label === 'feed' && (!Array.isArray(payload?.papers) ||
      !payload.papers.every(p => typeof p?.universal_paper_id === 'string' && p.universal_paper_id))) {
    summary.status = 'unexpected-feed'
  }
  if (label === 'folders' || label === 'bookmarks') {
    const folders = payload?.folders
    if (!Array.isArray(folders) || !folders.every(folder => typeof folder?.folder_id === 'string' &&
        typeof folder.name === 'string' && Number.isInteger(folder.paper_count) && folder.paper_count >= 0)) {
      return { ...summary, status: 'unexpected-folders' }
    }
    if (label === 'bookmarks') {
      if (!folders.every(folder => Array.isArray(folder.papers) && typeof folder.papers_truncated === 'boolean')) {
        return { ...summary, status: 'unexpected-bookmarks' }
      }
      const papers = folders.flatMap(folder => folder.papers)
      const ids = papers.map(p => p?.universal_paper_id ?? p?.paper_id ?? p?.id).filter(id => typeof id === 'string')
      summary.returnedEntries = papers.length
      summary.publicEntries = papers.filter(p => p?.type === 'public').length
      summary.truncatedFolders = folders.filter(folder => folder.papers_truncated).length
      summary.repeatedIds = ids.length - new Set(ids).size
      summary.paperShape = papers.length ? shape(papers[0]) : null
    }
  }
  return summary
}

function failure(error) {
  if (error instanceof UnauthorizedError || error?.status === 401 || error?.status === 403) return 'authorization-required'
  if (error?.status === 429) return 'rate-limited'
  return 'request-failed'
}

export async function checkAlphaXiv({ key, discover = false, request = fetch }) {
  if (!key?.trim() || /\s/.test(key)) throw Error('Invalid key')
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider: { token: async () => key }, requestInit: { redirect: 'error' }, fetch: request,
  })
  const client = new Client({ name: 'pdfpal-contract-check', version: '0.1' })
  const report = { status: 'checking', schemas: {}, samples: {} }
  try {
    await client.connect(transport, { timeout: 15_000 })
    report.protocol = client.getNegotiatedProtocolVersion() === '2025-11-25' ? '2025-11-25' : 'other'
    // SDK 2 aggregates all tools/list pages when no cursor is supplied.
    const { tools } = await client.listTools(undefined, { timeout: 15_000 })
    report.toolCount = tools.length
    report.similarityNameDetected = tools.some(tool => /similar|neighbor/i.test(tool.name))
    for (const [name, fields] of Object.entries(expected)) {
      report.schemas[name] = schemaSummary(tools.find(tool => tool.name === name), fields)
    }
    const checks = [
      ['feed', 'get_for_you_feed', { limit: 3 }],
      ['folders', 'list_library', {}],
      ['bookmarks', 'list_library', { include_papers: true }],
    ]
    if (discover) checks.push(['topic', 'discover_papers', {
      question: 'Which papers study relative position representations in self-attention?',
      keywords: ['relative position representations', 'self-attention'], difficulty: 3,
    }])
    for (const [label, name, args] of checks) {
      const schema = report.schemas[name]
      if (!schema.available || schema.unknownRequired || schema.required.some(k => !Object.hasOwn(args, k)) ||
          Object.keys(args).some(k => ['missing', 'unexpected'].includes(schema.parameters[k]))) {
        report.samples[label] = { status: 'skipped-schema' }
        continue
      }
      try {
        const result = await client.callTool({ name, arguments: args }, { timeout: label === 'topic' ? 90_000 : 30_000 })
        report.samples[label] = summarize(result, label)
      } catch (error) {
        report.samples[label] = { status: failure(error) }
        if (['authorization-required', 'rate-limited'].includes(failure(error))) break
      }
    }
    report.status = Object.values(report.samples).every(item => ['received', 'review-text'].includes(item.status))
      ? 'sampled' : 'partial'
  } catch (error) {
    report.status = failure(error)
  } finally { await client.close() }
  return report
}

// Verify public discovery metadata independently of any account.
export async function checkPublic(request = fetch) {
  const get = async url => {
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw Error('Metadata unavailable')
    return response.json()
  }
  const resource = await get(metadata)
  const server = await get(authorization)
  return {
    resourceMatches: resource.resource === endpoint && resource.authorization_servers?.includes(issuer) === true,
    issuerMatches: server.issuer === issuer,
    registrationAdvertised: Boolean(server.registration_endpoint),
    authorizationCode: server.grant_types_supported?.includes('authorization_code') === true,
    pkceS256: server.code_challenge_methods_supported?.includes('S256') === true,
    refresh: server.grant_types_supported?.includes('refresh_token') === true,
    revocation: Boolean(server.revocation_endpoint),
  }
}

async function hiddenKey() {
  if (!process.stdin.isTTY) throw Error('Interactive terminal required')
  process.stderr.write('Temporary alphaXiv API key (hidden): ')
  const reader = createInterface({ input: process.stdin, terminal: true, historySize: 0 })
  try {
    return await new Promise(resolve => {
      reader.once('line', value => resolve(value.trim()))
      reader.once('SIGINT', () => resolve(''))
      reader.once('close', () => resolve(''))
    })
  } finally { reader.close(); process.stderr.write('\n') }
}

async function main() {
  const flags = process.argv.slice(2)
  if (flags.length > 1 || (flags.length && !['--public', '--discover'].includes(flags[0]))) {
    console.error('Usage: npm run check:alphaxiv [-- --public | -- --discover]')
    process.exitCode = 2
    return
  }
  const discover = flags.includes('--discover')
  if (discover) console.error('Includes one topic search that may use alphaXiv assistant quota.')
  const report = flags.includes('--public') ? await checkPublic() : await checkAlphaXiv({ key: await hiddenKey(), discover })
  console.log(JSON.stringify(report, null, 2))
  if (report.status ? report.status !== 'sampled' : !Object.values(report).every(Boolean)) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Check stopped. Use an interactive terminal, a valid key and an available network.')
    process.exitCode = 1
  })
}
