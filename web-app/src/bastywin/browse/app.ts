import { toast } from 'sonner'
import type { UIMessageChunk } from 'ai'
import type { BrowseDeps, HumanCheck } from './engine'
import { readIntent, kindOf, homeCountry, type BrowseIntent, type Lang, type Llm } from './intent'
import { runBrowse } from './agent'
import { localStore, RouteMemory } from './routes'
import { tauriEngine } from './tauriEngine'
import { stepLine, Trace } from './trace'

/**
 * The browsing agent inside the chat: a flight, tutor (and, next, shopping) request is answered by visiting the
 * sites in hidden site windows. While it works, each step appears live in the answer's "working" panel; the
 * answer then lists concrete offers with links, and "What I did" sits under it, collapsed.
 */

/**
 * Asks once per site: open it directly from the person's own address (it does not open over Tor)? No answer in two
 * minutes (or the notice closed) is not an answer: the site counts as blocked this time and is asked about again.
 */
function askDirect(lang: Lang) {
  return (site: string, why: string) =>
    new Promise<boolean | undefined>((resolve) => {
      let done = false
      const finish = (v: boolean | undefined) => {
        if (done) return
        done = true
        clearTimeout(timer)
        toast.dismiss(`bw-direct-${site}`)
        resolve(v)
      }
      const timer = setTimeout(() => finish(undefined), 120_000)
      toast(lang === 'ru' ? `${site} не открывается через Tor` : `${site} does not open over Tor`, {
        id: `bw-direct-${site}`,
        description:
          lang === 'ru'
            ? `Открыть ${site} напрямую с вашего адреса? Сайт увидит ваш IP. Ответ запомню для этого сайта. (${why.slice(0, 80)})`
            : `Open ${site} directly from your own address? The site will see your IP. I will remember this for the site. (${why.slice(0, 80)})`,
        duration: Infinity,
        action: { label: lang === 'ru' ? 'Открыть напрямую' : 'Open directly', onClick: () => finish(true) },
        cancel: { label: lang === 'ru' ? 'Нет' : 'No', onClick: () => finish(false) },
        onDismiss: () => finish(undefined),
      })
    })
}

/** A site asks "are you human": the window comes to the front and the person passes it (or skips the site). */
function askHuman(lang: Lang): HumanCheck {
  return async (site, why, ctl) =>
    new Promise<boolean>((resolve) => {
      let done = false
      const t0 = Date.now()
      const finish = (v: boolean) => {
        if (done) return
        done = true
        clearInterval(poll)
        toast.dismiss(`bw-human-${site}`)
        void ctl.hide().catch(() => undefined)
        resolve(v)
      }
      // the person passes it in the window; we only look whether the check is gone (at most 3 minutes)
      const poll = setInterval(async () => {
        if (Date.now() - t0 > 180_000) return finish(false)
        if (await ctl.cleared().catch(() => false)) finish(true)
      }, 2000)
      void ctl.show().catch(() => finish(false))
      toast(lang === 'ru' ? `${site} просит подтвердить, что вы человек` : `${site} asks to confirm you are human`, {
        id: `bw-human-${site}`,
        description:
          lang === 'ru'
            ? 'Окно сайта открыто: пройдите проверку сами, я продолжу. Обходить такие проверки я не буду.'
            : 'The site window is open: pass the check yourself and I will continue. I never get around such checks.',
        duration: Infinity,
        action: { label: lang === 'ru' ? 'Готово' : 'Done', onClick: () => void ctl.cleared().then((ok) => finish(ok)) },
        cancel: { label: lang === 'ru' ? 'Пропустить сайт' : 'Skip this site', onClick: () => finish(false) },
      })
      void why
    })
}

let routes: RouteMemory | undefined
const routesFor = (lang: Lang) =>
  (routes ??= new RouteMemory(localStore, askDirect(lang), (site, why) => {
    // a background task met a site that refuses Tor: it is reported as blocked now, and the person is asked
    // (without waiting); the answer counts from the next run
    void askDirect(lang)(site, why).then((yes) => yes !== undefined && routes?.setChoice(site, yes ? 'direct' : 'no'))
  }, 'auto'))

export function appDeps(trace: Trace, lang: Lang, signal?: AbortSignal, interactive = true): BrowseDeps & { trace: Trace } {
  return {
    engine: tauriEngine(),
    routes: routesFor(lang),
    trace,
    interactive,
    human: askHuman(lang),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    signal,
  }
}

/**
 * The chat's answer stream for a browsing request, or undefined when the message is not one (the chat model
 * answers it as usual). Each step goes into the reasoning panel as it happens; the final text is the answer.
 */
/**
 * A purchase over days becomes a task: its first check starts now, then one a day at this time; each run visits
 * every shop and reports the lowest price and its change (watch) or only the new listings (keep looking).
 */
async function startShopTask(intent: Extract<BrowseIntent, { kind: 'buy' }>, from: { threadId?: string; model?: string }): Promise<string> {
  const { addTask } = await import('../agents/leads/runtime')
  const now = new Date()
  const at = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const q = intent.query
  const run = await addTask(
    {
      text: q.text,
      hours: 0.5,
      stopAt: 0,
      daily: { at, days: intent.days!, sessionHours: 0.5 },
      watch: intent.mode === 'watch' || undefined,
      alertBelow: q.maxPrice,
      shops: { product: q.product, country: q.country, city: q.city, maxPrice: q.maxPrice, keep: intent.mode === 'keep' },
    },
    from
  )
  const ru = intent.lang === 'ru'
  const what = intent.mode === 'watch' ? (ru ? 'слежу за ценой' : 'watching the price of') : ru ? 'ищу' : 'looking for'
  const report = intent.mode === 'watch' ? (ru ? 'самую низкую цену со ссылкой и как она изменилась' : 'the lowest price with its link and how it changed') : ru ? 'только новые объявления' : 'only the new listings'
  const line = ru
    ? `Задача: ${what} «${q.product}», ${intent.days} дн. Первая проверка — сейчас, дальше каждый день в ${at}: захожу на каждый сайт из списка (${q.country}) и сообщаю ${report}.`
    : `Task: ${what} "${q.product}" for ${intent.days} days. First check now, then every day at ${at}: I visit every shop on the list (${q.country}) and report ${report}.`
  return `${line}\n\n\`\`\`bastywin-leads\n${run.id}\n\`\`\``
}

export async function browseReply(
  text: string,
  llm: Llm | undefined,
  signal: AbortSignal | undefined,
  done: () => void,
  from: { threadId?: string; model?: string } = {}
): Promise<ReadableStream<UIMessageChunk> | string | undefined> {
  if (!kindOf(text)) return undefined
  const intent = await readIntent(text, new Date(), llm, homeCountry())
  if (!intent) return undefined
  if (intent.kind === 'buy' && intent.days) return startShopTask(intent, from)
  const trace = new Trace()
  const rid = `bw-r-${Date.now().toString(36)}`
  const tid = `bw-t-${Date.now().toString(36)}`
  return new ReadableStream<UIMessageChunk>({
    start: async (c) => {
      let open = true
      const push = (x: UIMessageChunk) => open && c.enqueue(x)
      push({ type: 'start' } as UIMessageChunk)
      push({ type: 'start-step' } as UIMessageChunk)
      push({ type: 'reasoning-start', id: rid } as UIMessageChunk)
      const off = trace.onStep((s) => push({ type: 'reasoning-delta', id: rid, delta: `${stepLine(s, intent.lang)}\n` } as UIMessageChunk))
      let answer: string
      try {
        answer = (await runBrowse(intent, appDeps(trace, intent.lang, signal), llm)).text
      } catch (e) {
        answer = intent.lang === 'ru' ? `Не получилось проверить сайты: ${String((e as Error)?.message ?? e).slice(0, 200)}` : `Could not check the sites: ${String((e as Error)?.message ?? e).slice(0, 200)}`
      } finally {
        off()
        void tauriEngine().closeAll()
      }
      push({ type: 'reasoning-end', id: rid } as UIMessageChunk)
      push({ type: 'text-start', id: tid } as UIMessageChunk)
      push({ type: 'text-delta', id: tid, delta: answer } as UIMessageChunk)
      push({ type: 'text-end', id: tid } as UIMessageChunk)
      push({ type: 'finish-step' } as UIMessageChunk)
      push({ type: 'finish', finishReason: 'stop' } as UIMessageChunk)
      open = false
      c.close()
      done()
    },
    cancel: () => {
      void tauriEngine().closeAll()
      done()
    },
  })
}
