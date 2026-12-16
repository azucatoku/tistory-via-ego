import { hash, requireThat as check } from './common.mjs'

// Tistory signs the path as well as the query. The editor and the preview serve one upload
// under the same two leading segments and a different tail, so only those identify it.
const UPLOAD = /^\/dna\/([^/]+\/[^/]+)\//
const uploadId = (u) => u.hostname.endsWith('.kakaocdn.net') && UPLOAD.exec(u.pathname)?.[1]
function identity(u) {
  if (uploadId(u)) return 'upload:' + uploadId(u)
  if ([...u.searchParams.keys()].some((k) => k.toLowerCase() === 'credential')) {
    for (const k of [...u.searchParams.keys()])
      if (/^(credential|signature|expires|allow_ip|allow_referer)$/i.test(k))
        u.searchParams.delete(k)
  }
  return u.href
}

// Never persist image URLs, signatures or alt text in the verification ticket.
export function imageKeys(site, rows) {
  const counts = new Map()
  return rows.map(([src, alt]) => {
    check(
      typeof src === 'string' && src.trim() && !src.includes('undefined'),
      '사진 주소 확인 필요',
    )
    const u = new URL(src, site)
    check(
      ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password,
      '사진 경로 확인 필요. 업로드가 끝나지 않았을 수 있습니다',
    )
    const id = hash(identity(u))
    const n = counts.get(id) || 0
    counts.set(id, n + 1)
    return {
      key: id + '-' + n,
      alt:
        alt === null || typeof alt !== 'string' || (alt !== '' && !alt.trim()) ? null : hash(alt),
      ...(uploadId(u) && { uploaded: true }),
    }
  })
}
// Tistory drops an empty description from an uploaded photo. Accept that one loss, and only
// where the author asked for a decorative photo.
export const decorative = (item) => !!item.uploaded && item.alt === hash('')
export const sameImage = (want, got) =>
  want.alt !== null &&
  want.key === got?.key &&
  (want.alt === got.alt || (decorative(want) && got.alt === null))
export function confirmImages(want, got) {
  return want.length === got.length && want.every((item, i) => sameImage(item, got[i]))
}
export function validateImageLink(link) {
  if (link === undefined) return
  const url = typeof link === 'string' && URL.canParse(link) && new URL(link)
  check(
    url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
      !/[\s<>"\\\u0000-\u001f]/.test(link) && /^https?:\/\//i.test(link),
    '사진 링크에는 http 또는 https 주소를 쓰세요',
  )
}
export function validateAlt(alt) {
  check(
    typeof alt === 'string' && (alt === '' || alt.trim()) && !/[\r\n\0]/.test(alt),
    '사진 설명은 한 줄 문자열, 장식 사진은 빈 문자열을 지정하세요',
  )
  // Tistory escapes these twice in an uploaded photo, so readers would hear "&quot;".
  check(
    !/["&<>]/.test(alt),
    '올린 사진의 설명에는 " & < > 를 쓸 수 없습니다. 티스토리가 &quot; 같은 글자로 바꿉니다. 따옴표는 “ ”를 쓰세요',
  )
}

// The index is in DOM order, including photos already in a grid or slide.
export async function setImageAlt(p, site, ticket, index, value, single = false) {
  validateAlt(value)
  check(Number.isInteger(index) && index >= 0, '사진 번호 확인')
  const visit = (write) =>
    p.evaluate(
      ({ index, value, single, write }) => {
        const d = document.querySelector('#editor-tistory_ifr')?.contentDocument
        if (!d?.body) return null
        const all = [...d.querySelectorAll('img')]
        const img = (single ? [...d.querySelectorAll('figure[data-ke-type=image] img')] : all)[
          index
        ]
        if (!img || !img.isConnected) return null
        if (write) {
          img.setAttribute('alt', value)
          const target = img.closest('figure') || img
          target.dispatchEvent(new Event('input', { bubbles: true }))
        }
        return {
          index: all.indexOf(img),
          rows: all.map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
        }
      },
      { index, value, single, write },
    )
  // Identify every photo before changing one. A failed check must leave the draft as it was.
  const before = await visit(false)
  check(before, '편집기에서 해당 사진을 찾을 수 없습니다')
  const { key } = imageKeys(site, before.rows)[before.index]
  const data = await visit(true)
  check(data, '편집기에서 해당 사진을 찾을 수 없습니다')
  const record = imageKeys(site, data.rows)[data.index]
  check(record.key === key && record.alt === hash(value), '사진 설명 입력 불일치')
  ticket.requested[record.key] = record.alt
  return { index: data.index, decorative: value === '', applied: true }
}
