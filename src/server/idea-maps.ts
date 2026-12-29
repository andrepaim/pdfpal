import type { FastifyInstance } from 'fastify'
import { startIdeaMapInput, type IdeaMapService } from '../core/idea-maps.js'

type Params = { projectId: string; sourceId: string }

export function registerIdeaMapRoutes(app: FastifyInstance, maps: IdeaMapService) {
  const base = '/api/projects/:projectId/sources/:sourceId/ideas', options = { bodyLimit: 10_000 }
  app.get<{ Params: Params }>(base, async request => maps.get(request.params.projectId, request.params.sourceId))
  app.post<{ Params: Params }>(base, options, async (request, reply) =>
    reply.status(202).send(maps.start(request.params.projectId, request.params.sourceId, startIdeaMapInput.parse(request.body ?? {}))))
  app.post<{ Params: Params }>(`${base}/cancel`, options, async request => maps.cancel(request.params.projectId, request.params.sourceId))
}
