/** Bastywin's own server (VPS). Everything the app downloads that is ours comes from here, never GitHub. */
export const BW_SERVER: string =
  (import.meta.env.VITE_BASTYWIN_SERVER as string | undefined)?.replace(/\/$/, '') ||
  'https://ai.bastyon.mobi'

/** The embedding model every knowledge pack is built with (same GGUF, same pooling). */
export const EMBED_MODEL_ID = 'bastywin-bge-m3'

/** How often the app refreshes specialists, catalog and banners while online. */
export const SYNC_INTERVAL_MS = 30 * 60 * 1000

/** Retrieval: chunks added to the prompt per question, and the minimum similarity. */
export const RAG_TOP_K = 6
export const RAG_MIN_SCORE = 0.35
