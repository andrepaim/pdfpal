import type { FastifyInstance } from 'fastify'
import type { Database } from 'better-sqlite3'
import type { PdfpalConfig } from '../core/config.js'
import type { SourceService } from '../core/sources.js'
import { Discovery } from '../core/alphaxiv/discovery.js'
import { AlphaError } from '../core/alphaxiv/client.js'
import type { z } from 'zod'
import { alphaInput } from '../shared/alphaxiv.js'

export function registerAlphaRoutes(
  app: FastifyInstance,
  config: PdfpalConfig,
  db: Database,
  sources: SourceService,
  changed: () => void,
) {
  if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) return
  const discovery = new Discovery(config, db, sources, changed)
  const { auth } = discovery
  app.addHook('preClose', async () => auth.close())
  app.get('/api/alphaxiv/status', async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    return auth.status()
  })
  function route<T extends { generation: string }>(
    path: keyof typeof alphaInput,
    schema: z.ZodType<T>,
    run: (input: T, signal: AbortSignal) => Promise<unknown> | unknown,
    connection = false,
  ) {
    app.post('/api/alphaxiv/' + path, { bodyLimit: 65536 }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const result = schema.safeParse(request.body)
      if (!result.success)
        return reply.code(400).send({ code: 'INVALID', detail: 'Check your alphaXiv selection and try again.' })
      const input = result.data
      const stop = new AbortController()
      reply.raw.once('close', () => stop.abort())
      try {
        const status = await auth.status()
        auth.check(input.generation)
        if (!connection && status.state !== 'connected') throw new AlphaError('AUTH', 'Connect alphaXiv first.')
        const output = await run(input, AbortSignal.any([auth.signal, stop.signal]))
        if (!connection) auth.check(input.generation)
        return output ?? auth.status()
      } catch (error) {
        if (error instanceof AlphaError) return reply.code(409).send({ code: error.code, detail: error.message })
        return reply
          .code(502)
          .send({ code: 'FAILED', detail: 'Could not complete this request. Check your connection and retry.' })
      }
    })
  }
  route('connect', alphaInput.connect, () => auth.connect(), true)
  route('disconnect', alphaInput.disconnect, () => auth.disconnect(), true)
  route('cancel-connect', alphaInput['cancel-connect'], () => auth.cancel(), true)
  route('preferences', alphaInput.preferences, (data) => auth.preferences(data.resolvePublicMetadata))
  route('resolve', alphaInput.resolve, (data, signal) => discovery.resolve(data, signal))
  route('import', alphaInput.import, (data) => discovery.import(data))
  route('import-status', alphaInput['import-status'], (data) => discovery.status(data))
  route('feed', alphaInput.feed, (data, signal) => discovery.list(data, signal))
  route('folders', alphaInput.folders, (data, signal) => discovery.list(data, signal))
  route('saved', alphaInput.saved, (data, signal) => discovery.list(data, signal))
  route('similar', alphaInput.similar, (data, signal) => discovery.list(data, signal))
}
