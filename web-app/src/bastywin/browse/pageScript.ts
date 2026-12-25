/**
 * The JavaScript the browsing agent runs inside a site (owner 12-24: "you have to be inside navigating those
 * websites"). One self-contained function, evaluated in the page by the site window (Tauri: bw_site_eval; tests:
 * jsdom or a real Chromium over CDP), so the same code reads pages in the app and in the tests.
 *
 * Commands:
 * - probe: is the page settled (load state, quiet time since the last DOM change, resources loaded, text size)
 * - snapshot: what a person sees: title, visible text, links, form fields with labels and options, buttons, and
 *   whether the page is a human check (CAPTCHA, "verify you are human", Cloudflare)
 * - act: type into a field, choose an option, click, press Enter, submit, scroll, go back, click by text
 * - count: how many elements match a selector (a recipe waiting for its results)
 *
 * Elements get small numbers in a snapshot; actions name them by that number. Nothing here hides the browser or
 * gets around a check: a human check is reported, and the person passes it themselves.
 *
 * The function must not use anything outside itself: it is turned into text with toString().
 */

export type PageCmd = 'probe' | 'snapshot' | 'act' | 'count'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function bwPage(cmd: PageCmd, arg?: any): string {
  const w = window as any
  const now = Date.now()
  const st = w.__bwAgent || (w.__bwAgent = { els: [] as Element[], lastMut: now, muts: 0, obs: null as any })
  if (!st.obs && typeof MutationObserver !== 'undefined' && document.documentElement) {
    st.obs = new MutationObserver(() => {
      st.lastMut = Date.now()
      st.muts++
    })
    st.obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true })
  }
  const body = document.body
  // a layout engine (real browser): sizes exist. jsdom has none, so visibility is not judged there.
  const layout = !!(body && body.getBoundingClientRect && body.getBoundingClientRect().height > 0)
  const clean = (s: any) => String(s == null ? '' : s).replace(/[​-‏⁠﻿]/g, '').replace(/\s+/g, ' ').trim()
  // (12-25, it9 ru-tickets-watch: "9:40Внуково - 18:00Казань") a time in one cell and a place in the next, with no
  // space between the cells, read as one word: a clock time is never part of a word
  const apart = (s: string) =>
    s.replace(/((?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d)(?=\p{L})/gu, '$1 ').replace(/(?<=\p{L})((?:[01]?\d|2[0-3]):[0-5]\d(?![\d:]))/gu, ' $1')
  const textOf = (el: any): string => apart(clean(el ? (layout && typeof el.innerText === 'string' ? el.innerText : el.textContent) : ''))
  const visible = (el: any): boolean => {
    if (!el || !el.isConnected) return false
    if (!layout) {
      // no layout (tests): hidden only by the attributes a person cannot see past
      for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
        if (e.hidden || e.getAttribute('aria-hidden') === 'true' || /display:\s*none/.test(e.getAttribute('style') || '')) return false
      }
      return true
    }
    const r = el.getClientRects()
    if (!r.length) return false
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.02
  }
  const idOf = (el: Element): number => {
    let i = st.els.indexOf(el)
    if (i < 0) {
      st.els.push(el)
      i = st.els.length - 1
    }
    return i
  }
  const abs = (href: string): string => {
    try {
      return new URL(href, location.href).href
    } catch {
      return ''
    }
  }
  const labelOf = (el: any): string => {
    const parts: string[] = []
    const aria = el.getAttribute('aria-label')
    if (aria) parts.push(aria)
    const lb = el.getAttribute('aria-labelledby')
    if (lb) for (const id of lb.split(/\s+/)) parts.push(textOf(document.getElementById(id)))
    if (el.id) {
      const l = document.querySelector('label[for="' + (w.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]')
      if (l) parts.push(textOf(l))
    }
    const wrap = el.closest && el.closest('label')
    if (wrap) parts.push(textOf(wrap))
    if (el.placeholder) parts.push(el.placeholder)
    if (el.title) parts.push(el.title)
    return clean(parts.filter(Boolean).join(' · ')).slice(0, 120)
  }

  // ---- human checks: reported, never solved
  const botcheck = (): { kind: string; why: string } | null => {
    const title = clean(document.title).toLowerCase()
    const text = textOf(body).slice(0, 4000).toLowerCase()
    const marker = document.querySelector(
      'iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"], #challenge-form, #challenge-running, .cf-challenge, ' +
        '.g-recaptcha, .h-captcha, [data-sitekey], #px-captcha, .smart-captcha, .CheckboxCaptcha, .AdvancedCaptcha, ' +
        'form[action*="captcha"], #captcha, .captcha'
    )
    if (marker && visible(marker)) return { kind: 'captcha', why: 'the page shows a CAPTCHA' }
    // (it4 ru-atelier: 2gis.ru answered every window with the DDoS-Guard page, logged as opened ~20 times)
    if (/just a moment|attention required|checking your browser|один момент|проверка браузера|ddos-guard|ddos guard/.test(title)) {
      return { kind: 'cloudflare', why: `"${clean(document.title)}"` }
    }
    const short = text.length < 3000
    const said = text.match(
      /verify (that )?you are (a )?human|are you a (human|robot)|unusual traffic|press (&|and) hold|confirm you are not a robot|подтвердите, что вы не робот|вы не робот|я не робот|вы, а не робот|подозрительн\w* трафик|доступ (к сайту )?ограничен/
    )
    if (said && short) return { kind: 'captcha', why: `"${said[0]}"` }
    if (short && /^(403|access denied|forbidden|доступ запрещ)/.test(title)) return { kind: 'denied', why: `"${clean(document.title)}"` }
    return null
  }

  if (cmd === 'probe') {
    let res = 0
    try {
      res = performance.getEntriesByType('resource').length
    } catch {
      res = 0
    }
    return JSON.stringify({
      ready: document.readyState,
      quietMs: now - st.lastMut,
      muts: st.muts,
      res,
      textLen: textOf(body).length,
      url: location.href,
      title: clean(document.title),
    })
  }

  if (cmd === 'count') {
    let n = 0
    try {
      n = Array.from(document.querySelectorAll(String(arg))).filter(visible).length
    } catch {
      n = -1
    }
    return JSON.stringify({ n })
  }

  if (cmd === 'snapshot') {
    const maxText = (arg && arg.maxText) || 20000
    const maxLinks = (arg && arg.maxLinks) || 300
    const links: any[] = []
    const seenLink = new Set<string>()
    for (const a of Array.from(document.querySelectorAll('a[href]'))) {
      const href = abs(a.getAttribute('href') || '')
      if (!/^https?:/.test(href) || !visible(a)) continue
      let text = textOf(a)
      if (!text) text = clean(a.getAttribute('aria-label') || a.getAttribute('title') || (a.querySelector('img') && a.querySelector('img')!.getAttribute('alt')) || '')
      const key = href + '|' + text
      if (seenLink.has(key)) continue
      seenLink.add(key)
      // (12-25, rixtrema-42 it11 en-bike-week) a listing card's link wraps the whole card - "1/ | 9 | <title> |
      // <description> | £45 | Manchester" on Gumtree: its heading goes first and the card keeps 280 characters, so the
      // title and the words of the description a row may be named by survive the cut (ownLinks reads up to 280)
      const head = a.querySelector('h1, h2, h3, h4, [data-q$="title"], [itemprop="name"]')
      const title = head ? textOf(head) : ''
      if (title && text.length > 140) text = title + ' | ' + text.replace(title, '').replace(/^[\s|]+/, '')
      links.push({ id: idOf(a), text: text.slice(0, title ? 280 : 140), href })
      if (links.length >= maxLinks) break
    }
    const fields: any[] = []
    for (const el of Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="combobox"], [role="searchbox"]')) as any[]) {
      const type = (el.getAttribute('type') || (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : el.tagName === 'INPUT' ? 'text' : 'editable')).toLowerCase()
      if (/^(hidden|submit|button|image|reset|file)$/.test(type) || el.disabled || !visible(el)) continue
      const f: any = { id: idOf(el), tag: el.tagName.toLowerCase(), type, name: el.getAttribute('name') || '', label: labelOf(el), value: clean(el.value != null ? el.value : el.textContent).slice(0, 120) }
      if (el.tagName === 'SELECT') f.options = Array.from(el.options).slice(0, 60).map((o: any) => ({ value: o.value, text: clean(o.textContent) }))
      if (type === 'checkbox' || type === 'radio') f.checked = !!el.checked
      if (el.form) f.form = idOf(el.form)
      fields.push(f)
      if (fields.length >= 80) break
    }
    const buttons: any[] = []
    for (const el of Array.from(document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')) as any[]) {
      if (el.disabled || !visible(el)) continue
      const text = clean(textOf(el) || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '')
      if (!text) continue
      buttons.push({ id: idOf(el), text: text.slice(0, 80), submit: el.type === 'submit' || el.getAttribute('type') === 'submit', form: el.form ? idOf(el.form) : undefined })
      if (buttons.length >= 120) break
    }
    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .filter(visible)
      .slice(0, 30)
      .map((h) => textOf(h).slice(0, 140))
      .filter(Boolean)
    const text = textOf(body)
    return JSON.stringify({
      url: location.href,
      title: clean(document.title),
      lang: document.documentElement.getAttribute('lang') || '',
      text: text.slice(0, maxText),
      truncated: text.length > maxText,
      headings,
      links,
      fields,
      buttons,
      botcheck: botcheck(),
    })
  }

  if (cmd === 'act') {
    const a = arg || {}
    const el: any = typeof a.id === 'number' ? st.els[a.id] : null
    const fire = (t: any, type: string) => t.dispatchEvent(new Event(type, { bubbles: true }))
    const key = (t: any, k: string) => {
      for (const type of ['keydown', 'keypress', 'keyup']) t.dispatchEvent(new KeyboardEvent(type, { key: k, code: k, keyCode: k === 'Enter' ? 13 : 0, bubbles: true }))
    }
    const setValue = (t: any, v: string) => {
      const proto = t.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : t.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      const desc = Object.getOwnPropertyDescriptor(proto, 'value')
      // React and similar keep their own copy of the value: the native setter makes them see the change
      if (desc && desc.set) desc.set.call(t, v)
      else t.value = v
    }
    const byText = (want: string): any => {
      const low = clean(want).toLowerCase()
      const all = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]')) as any[]
      return all.find((e) => visible(e) && clean(textOf(e) || e.value).toLowerCase() === low) || all.find((e) => visible(e) && clean(textOf(e) || e.value).toLowerCase().includes(low))
    }
    try {
      if (a.kind === 'scroll') {
        window.scrollBy(0, a.toEnd ? document.body.scrollHeight : Math.round((window.innerHeight || 800) * 0.9))
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'back') {
        history.back()
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'clickText') {
        const t = byText(String(a.text || ''))
        if (!t) return JSON.stringify({ ok: false, error: 'no button or link says "' + a.text + '"' })
        if (t.scrollIntoView) t.scrollIntoView({ block: 'center' })
        t.click()
        return JSON.stringify({ ok: true, clicked: clean(textOf(t) || t.value).slice(0, 80) })
      }
      if (!el || !el.isConnected) return JSON.stringify({ ok: false, error: 'element ' + a.id + ' is gone (take a new snapshot)' })
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center' })
      if (a.kind === 'click') {
        if (el.focus) el.focus()
        el.click()
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'type') {
        if (el.focus) el.focus()
        if (el.isContentEditable) el.textContent = String(a.value)
        else setValue(el, String(a.value))
        fire(el, 'input')
        fire(el, 'change')
        if (a.enter) {
          key(el, 'Enter')
          if (el.form) {
            if (el.form.requestSubmit) el.form.requestSubmit()
            else el.form.submit()
          }
        }
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'select') {
        const want = clean(a.value).toLowerCase()
        const opts = Array.from(el.options || []) as any[]
        const o = opts.find((x) => x.value.toLowerCase() === want || clean(x.textContent).toLowerCase() === want) || opts.find((x) => clean(x.textContent).toLowerCase().includes(want))
        if (!o) return JSON.stringify({ ok: false, error: 'no option "' + a.value + '"' })
        setValue(el, o.value)
        fire(el, 'input')
        fire(el, 'change')
        return JSON.stringify({ ok: true, chose: clean(o.textContent) })
      }
      if (a.kind === 'check') {
        if (!!el.checked !== !!a.value) el.click()
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'enter') {
        key(el, 'Enter')
        return JSON.stringify({ ok: true })
      }
      if (a.kind === 'submit') {
        const form = el.tagName === 'FORM' ? el : el.form
        if (!form) return JSON.stringify({ ok: false, error: 'not in a form' })
        if (form.requestSubmit) form.requestSubmit()
        else form.submit()
        return JSON.stringify({ ok: true })
      }
      return JSON.stringify({ ok: false, error: 'unknown action ' + a.kind })
    } catch (e: any) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e) })
    }
  }
  return JSON.stringify({ error: 'unknown command ' + cmd })
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * The text evaluated in the page: the function and its call, wrapped so a thrown error comes back as JSON (Windows
 * drops exceptions of evaluated scripts). `__name` is defined for builds that keep function names.
 */
export function pageCall(cmd: PageCmd, arg?: unknown): string {
  return `(function(){var __name=function(f){return f};try{return (${bwPage.toString()})(${JSON.stringify(cmd)},${JSON.stringify(arg ?? null)})}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}})()`
}

/**
 * Runs a recipe's extractor (a self-contained function of the document and the page address) in the page; its
 * result comes back as JSON text.
 */
export function extractCall(fn: (doc: Document, url: string, arg?: unknown) => unknown, arg?: unknown): string {
  return `(function(){var __name=function(f){return f};try{return JSON.stringify((${fn.toString()})(document,location.href,${JSON.stringify(arg ?? null)}))}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}})()`
}

/**
 * The value of an evaluation as the engine returns it: the script returns a JSON string, which the engine may hand
 * back once more JSON-encoded (Tauri does: the result of the evaluation is serialized).
 */
export function decodeResult<T>(raw: unknown): T {
  let v: unknown = raw
  for (let i = 0; i < 3 && typeof v === 'string'; i++) {
    try {
      v = JSON.parse(v)
    } catch {
      break
    }
  }
  return v as T
}
