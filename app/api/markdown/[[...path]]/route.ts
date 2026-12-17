import { NodeHtmlMarkdown } from 'node-html-markdown'
import { parse } from 'node-html-parser'

// `Accept: text/markdown` gönderen AI agent'lara sayfanın Markdown sürümünü verir.
// İstek next.config rewrites (Accept başlığı koşullu) ile buraya gelir; sayfa aynı origin'den HTML olarak çekilip çevrilir.

const BLOCKED = /^\/(api|admin|studio|_next)(\/|$)/

const NOISE = [
  'script', 'style', 'noscript', 'svg', 'template', 'iframe', 'form', 'nav', 'dialog',
  '[role="dialog"]', '[hidden]', '[aria-hidden="true"]',
  '[id*="cookie"]', '[class*="cookie"]', '[id*="consent"]', '[class*="consent"]',
].join(',')

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const nhm = new NodeHtmlMarkdown({ keepDataImages: false, useLinkReferenceDefinitions: false })

const markdown = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/markdown; charset=utf-8', vary: 'Accept' },
  })

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params
  const pagePath = '/' + path.map(encodeURIComponent).join('/')
  const url = new URL(req.url)

  if (BLOCKED.test(pagePath)) return markdown('# 404\n', 404)

  const res = await fetch(new URL(pagePath + url.search, url.origin), {
    headers: { accept: 'text/html' },
  })
  const finalUrl = new URL(res.url || url.origin)
  if (!res.ok || finalUrl.origin !== url.origin || !res.headers.get('content-type')?.includes('text/html')) {
    return markdown(`# ${res.ok ? 404 : res.status}\n`, res.ok ? 404 : res.status)
  }

  const doc = parse(await res.text())
  const title = doc.querySelector('title')?.text.trim()
  const description = doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim()
  // Göreli canonical çözülür; yerel geliştirmede site URL env'i localhost olduğunda isteğin adresi kullanılır.
  const rawCanonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href')
  const canonicalUrl = rawCanonical ? new URL(rawCanonical, finalUrl) : finalUrl
  const canonical = /^(localhost|127\.0\.0\.1)$/.test(canonicalUrl.hostname) ? finalUrl.href : canonicalUrl.href

  // <main> yoksa body'deki site header/footer'ı da atılır; <main> içindeki <header> sayfa başlığını taşıyabilir.
  const main = doc.querySelector('main')
  const root = main ?? doc.querySelector('body') ?? doc
  root.querySelectorAll(main ? NOISE : `${NOISE},header,footer`).forEach((el) => el.remove())
  // Kayan bantlar aynı metni tekrar tekrar taşır; her öğe bir kez, tek satır olarak kalır.
  root.querySelectorAll('[role="marquee"],[class*="marquee"]').forEach((el) => {
    const items = [...new Set(el.querySelectorAll('*').filter((c) => !c.childNodes.some((n) => n.nodeType === 1)).map((c) => c.text.trim()))]
    el.set_content(`<p>${escape(items.filter((t) => /[\p{L}\p{N}]/u.test(t)).join(' · '))}</p>`)
  })
  // Başlıktaki satır kırılımı (<br> ya da CSS ile blok yapılmış span) Markdown'da kelimeleri birleştirmesin.
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    h.querySelectorAll('br').forEach((el) => el.replaceWith(' '))
    h.childNodes.forEach((n) => n.nodeType === 1 && (n as typeof h).insertAdjacentHTML('afterend', ' '))
  })

  const body = nhm.translate(root.innerHTML).replace(/\n{3,}/g, '\n\n').trim()

  const front = [
    '---',
    title && `title: ${JSON.stringify(title)}`,
    description && `description: ${JSON.stringify(description)}`,
    `url: ${canonical}`,
    '---',
  ]
    .filter(Boolean)
    .join('\n')

  return new Response(`${front}\n\n${body}\n`, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      vary: 'Accept',
      'cache-control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      link: `<${canonical}>; rel="canonical"`,
    },
  })
}
