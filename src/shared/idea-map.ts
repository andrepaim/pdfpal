/** Idea map: where a paper's main ideas came from and what they led to. Types only, shared by the server and the reader. */
export const ORIGIN_RELATIONS = ['adopts', 'adapts', 'combines', 'replaces', 'argues against', 'related'] as const
export const NEXT_RELATIONS = ['extends', 'changes', 'applies elsewhere', 'combines', 'challenges'] as const
export type OriginRelation = typeof ORIGIN_RELATIONS[number]
export type NextRelation = typeof NEXT_RELATIONS[number]

/**
 * Why a link is weak: the quoted sentence only mentions the idea, or it does not name the other paper
 * (for an origin, the cited work; for a later paper, the paper being read).
 */
export type WeakReason = 'mention' | 'unnamed'
/** Always text pdfpal holds, never text an assistant wrote. `page` is a page of the paper being read. */
export interface IdeaQuote { text: string; page?: number }

export interface IdeaPaperLinks {
  /** This paper in the reader's library, if it is there. */
  library?: { project_id: string; source_id: string } | null
  /** Where the paper can be added from. */
  url?: string | null
}
export interface IdeaOrigin extends IdeaPaperLinks {
  title: string; authors: string; year: number | null
  idea: string; relation: OriginRelation; how: string; weak: WeakReason | null; quotes: IdeaQuote[]
}
export interface IdeaNext extends IdeaPaperLinks {
  title: string; name: string; authors: string; year: number | null; arxiv: string | null; doi: string | null
  change: string; relation: NextRelation; how: string; weak: WeakReason | null; quotes: IdeaQuote[]
}
export interface Idea { name: string; here: string; quotes: IdeaQuote[]; origins: IdeaOrigin[]; next: IdeaNext[] }
export interface IdeaMap {
  year: number | null
  /** What other papers call this one, such as its method's name. */
  names: string[]
  /** Only the first part of a long document was read. */
  truncated: boolean
  ideas: Idea[]
  later: { state: 'pending' | 'ready' | 'unavailable'; message: string | null; checked: number; total: number }
}
export interface IdeaMapRecord {
  source_id: string
  status: 'none' | 'running' | 'complete' | 'failed'
  /** What a running job is doing: reading the paper, or looking for later papers. */
  stage: 'origins' | 'next' | null
  error: string | null
  map: IdeaMap | null
  updated_at: string | null
}
