/** Bastywin's own server (VPS). Everything the app downloads that is ours comes from here, never GitHub. */
export const BW_SERVER: string =
  (import.meta.env.VITE_BASTYWIN_SERVER as string | undefined)?.replace(/\/$/, '') ||
  'https://ai.bastyon.mobi'

/** The embedding model every knowledge pack is built with (same GGUF, same pooling). */
export const EMBED_MODEL_ID = 'bastywin-bge-m3'

/** How often the app refreshes specialists, catalog and banners while online. */
export const SYNC_INTERVAL_MS = 30 * 60 * 1000

/**
 * Retrieval: candidates fetched, passages actually added (owner 12-21: fewer and sharper, since every passage is
 * read by the model before it answers: 6 passages cost ~2 minutes on a laptop), the minimum similarity, and how
 * far below the best passage a weaker one may score and still be added.
 */
export const RAG_CANDIDATES = 8
export const RAG_TOP_K = 3
export const RAG_MIN_SCORE = 0.35
export const RAG_MAX_GAP = 0.1
