import { createServer } from 'node:http'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import open from 'open'
import { z } from 'zod'
import type { PdfpalConfig } from '../config.js'
import type { AlphaStatus, Capabilities } from '../../shared/alphaxiv.js'
import { AlphaError, capabilities, call, resource, type Method } from './client.js'

const issuer = 'https://api.alphaxiv.org/auth/oauth2/'
const secret = () => randomBytes(32).toString('base64url')
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.number().positive().default(3600),
})
const credentials = tokenSchema.omit({ expires_in: true }).extend({
  expires: z.number(),
  client_id: z.string().min(1),
  resolvePublicMetadata: z.boolean(),
  tools: z.object({ feed: z.boolean(), saved: z.boolean(), similar: z.boolean() }),
})
type Credentials = z.infer<typeof credentials>
interface Services {
  vault?: { read(): Promise<unknown>; write(value: Credentials): Promise<void>; clear(): Promise<void> }
  open?: (url: string) => Promise<unknown>
  request?: typeof fetch
  capabilities?: typeof capabilities
  call?: typeof call
}
const services = new WeakMap<PdfpalConfig, Services>()
export function bindAlpha(config: PdfpalConfig, value: Services) {
  services.set(config, value)
}
const none: Capabilities = { feed: false, saved: false, similar: false }
const reconnect = () => new AlphaError('AUTH', 'Reconnect alphaXiv to continue.')

export class AlphaAuth {
  readonly io: Services
  private current?: Credentials
  private state: AlphaStatus['state'] = 'disconnected'
  private notice?: string
  private controller = new AbortController()
  private attempt?: () => void
  private loading?: Promise<void>
  private refreshing?: Promise<string>
  private pending = Promise.resolve()
  generation = randomUUID()
  get signal() {
    return this.controller.signal
  }
  constructor(
    config: PdfpalConfig,
    private reset = () => {},
  ) {
    this.io = services.get(config) ?? {}
  }

  private invalidate() {
    this.generation = randomUUID()
    this.controller.abort()
    this.controller = new AbortController()
    this.attempt?.()
    this.attempt = undefined
    this.refreshing = undefined
    this.notice = undefined
    this.reset()
  }
  check(generation: string) {
    if (generation !== this.generation) throw new AlphaError('STALE', 'The connection changed. Refresh alphaXiv.')
  }
  private enqueue(task: () => Promise<void>) {
    const next = this.pending.then(task)
    this.pending = next.catch(() => {})
    return next
  }
  async status(): Promise<AlphaStatus> {
    await (this.loading ??= this.enqueue(async () => {
      try {
        const value = await this.io.vault?.read()
        if (value) {
          this.current = credentials.parse(value)
          this.state = 'connected'
        }
      } catch {
        this.state = 'locked'
        this.notice = 'Unlock your system credential store or clear the saved connection.'
      }
    }))
    return {
      generation: this.generation,
      state: this.state,
      persistent: !!this.io.vault,
      notice: this.notice,
      tools: this.current?.tools ?? none,
      resolvePublicMetadata: this.current?.resolvePublicMetadata ?? false,
    }
  }
  private async save(data: Credentials, generation: string) {
    return this.enqueue(async () => {
      this.check(generation)
      try {
        await this.io.vault?.write(data)
      } catch {
        throw new AlphaError('STORAGE', 'Unlock your system credential store and reconnect.')
      }
      this.check(generation)
      this.current = data
      this.state = 'connected'
    })
  }
  async preferences(enabled: boolean) {
    if (!this.current) throw reconnect()
    const { generation } = this
    if (this.refreshing) await this.refreshing
    this.check(generation)
    await this.save({ ...this.current, resolvePublicMetadata: enabled }, generation)
  }
  private async post(path: string, body: URLSearchParams | string, signal: AbortSignal) {
    const response = await (this.io.request ?? fetch)(issuer + path, {
      method: 'POST',
      redirect: 'error',
      body,
      headers: {
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded',
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    })
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) throw reconnect()
      throw new AlphaError('NETWORK', 'alphaXiv authorization is unavailable. Try again later.')
    }
    return response
  }
  private async exchange(fields: Record<string, string>, signal: AbortSignal) {
    const response = await this.post('token', new URLSearchParams({ ...fields, resource }), signal)
    const { access_token, refresh_token, expires_in } = tokenSchema.parse(await response.json())
    return { access_token, refresh_token, expires: Date.now() + expires_in * 1000 }
  }
  async connect() {
    await this.status()
    if (this.state !== 'disconnected')
      throw new AlphaError('BUSY', 'Cancel or disconnect the existing session first.')
    this.invalidate()
    this.state = 'connecting'
    const { generation, signal } = this
    const state = secret(),
      verifier = secret()
    const timeout = setTimeout(() => fail('Sign-in expired. Try again.'), 180000)
    const fail = (message: string) => {
      if (generation !== this.generation) return
      this.invalidate()
      this.state = 'disconnected'
      this.notice = message
    }
    let redirect_uri = '',
      client_id = '',
      used = false
    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.setHeader('Referrer-Policy', 'no-referrer')
      const u = URL.parse(req.url ?? '', redirect_uri)
      if (
        used ||
        !client_id ||
        req.method !== 'GET' ||
        !u ||
        u.origin + u.pathname !== redirect_uri ||
        req.headers.host !== u.host ||
        u.searchParams.get('state') !== state
      ) {
        res.writeHead(400).end('Invalid sign-in attempt.')
        return
      }
      used = true
      try {
        const code = u.searchParams.get('code')
        if (!code || u.searchParams.has('error')) throw reconnect()
        const token = await this.exchange(
          { client_id, redirect_uri, code, code_verifier: verifier, grant_type: 'authorization_code' },
          signal,
        )
        signal.throwIfAborted()
        const tools = await (this.io.capabilities ?? capabilities)(token.access_token, signal)
        await this.save({ ...token, client_id, tools, resolvePublicMetadata: false }, generation)
        clearTimeout(timeout)
        this.attempt = undefined
        res.end('Connected. You can close this window and return to PDFPal.')
      } catch (e) {
        res.writeHead(400).end('Sign-in failed. Return to PDFPal.')
        fail(
          e instanceof AlphaError && e.code === 'STORAGE'
            ? e.message
            : 'Sign-in was cancelled or failed. Try again.',
        )
      } finally {
        server.close()
      }
    })
    this.attempt = () => {
      clearTimeout(timeout)
      server.close()
      server.closeAllConnections()
    }
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      this.check(generation)
      const address = server.address()
      if (!address || typeof address === 'string') throw reconnect()
      redirect_uri = 'http://127.0.0.1:' + address.port + '/alphaxiv/callback'
      const response = await this.post(
        'register',
        JSON.stringify({
          client_name: 'PDFPal',
          redirect_uris: [redirect_uri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        }),
        signal,
      )
      client_id = z.object({ client_id: z.string().min(1) }).parse(await response.json()).client_id
      const params = new URLSearchParams({
        client_id,
        redirect_uri,
        state,
        response_type: 'code',
        resource,
        scope: 'email profile offline_access',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      })
      this.check(generation)
      await (this.io.open ?? open)(issuer + 'authorize?' + params)
    } catch {
      fail('Unable to start browser sign-in. Check alphaXiv and try again.')
    }
  }
  async cancel() {
    if (this.state === 'connecting') {
      this.invalidate()
      this.state = 'disconnected'
    }
  }
  async token(force = false) {
    const data = this.current
    if (!data || this.state !== 'connected') throw reconnect()
    if (!force && data.expires > Date.now() + 60000) return data.access_token
    if (this.refreshing) return this.refreshing
    const { generation, signal } = this
    this.refreshing = Promise.resolve()
      .then(async () => {
        if (!data.refresh_token) throw reconnect()
        const next = await this.exchange(
          { client_id: data.client_id, refresh_token: data.refresh_token, grant_type: 'refresh_token' },
          signal,
        )
        await this.save({ ...data, ...next, refresh_token: next.refresh_token ?? data.refresh_token }, generation)
        return next.access_token
      })
      .catch((e) => {
        if (generation === this.generation && e instanceof AlphaError && e.code === 'AUTH') {
          this.invalidate()
          this.state = 'reconnect'
        }
        throw e
      })
      .finally(() => {
        if (this.generation === generation) this.refreshing = undefined
      })
    return this.refreshing
  }
  async read(name: Method, args: Record<string, unknown>, signal: AbortSignal) {
    const tool = { get_for_you_feed: 'feed', list_library: 'saved', discover_papers: 'similar' }[
      name
    ] as keyof Capabilities
    if (!this.current?.tools[tool]) throw new AlphaError('UNAVAILABLE', 'This alphaXiv tool is unavailable.')
    const invoke = this.io.call ?? call
    const token = await this.token()
    signal.throwIfAborted()
    try {
      return await invoke(token, name, args, signal)
    } catch (e) {
      if (!(e instanceof AlphaError) || e.code !== 'AUTH' || signal.aborted) throw e
      const renewed = await this.token(this.current?.access_token === token)
      if (name === 'discover_papers')
        throw new AlphaError('RETRY', 'Session renewed. Submit again to run a new search.')
      return invoke(renewed, name, args, signal)
    }
  }
  async disconnect() {
    this.invalidate()
    const data = this.current
    this.current = undefined
    this.state = 'disconnected'
    const generation = this.generation
    try {
      await this.enqueue(async () => this.io.vault?.clear())
    } catch {
      this.state = 'locked'
      this.notice = 'Could not erase the saved connection. Retry disconnect.'
    }
    if (data) {
      try {
        for (const token of [data.refresh_token, data.access_token])
          if (token)
            await this.post(
              'revoke',
              new URLSearchParams({ client_id: data.client_id, token }),
              AbortSignal.timeout(5000),
            )
      } catch {
        if (this.generation === generation)
          this.notice = 'Revocation could not be confirmed. Remove PDFPal access in alphaXiv settings.'
      }
    }
  }
  close() {
    this.invalidate()
    this.current = undefined
    return this.pending
  }
}
