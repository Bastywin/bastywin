/** Library downloads run through the model download manager under this task-id prefix. */
export const PACK_TASK_PREFIX = 'bastywin-pack-'

/** The specialist page shows a library download's progress and result itself, so the generic model
 *  download toasts ("Validating model", "Download complete") leave these tasks alone. */
export const isPackDownload = (id?: string) => Boolean(id?.startsWith(PACK_TASK_PREFIX))
