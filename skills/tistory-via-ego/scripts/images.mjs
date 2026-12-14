import { hash } from './draft.mjs'
import { requireThat as check } from './common.mjs'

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
      '사진 경로 확인 필요',
    )
    if ([...u.searchParams.keys()].some((k) => k.toLowerCase() === 'credential')) {
      for (const k of [...u.searchParams.keys()])
        if (/^(credential|signature|expires|allow_ip|allow_referer)$/i.test(k))
          u.searchParams.delete(k)
    }
    const id = hash(u.href)
    const n = counts.get(id) || 0
    counts.set(id, n + 1)
    return {
      key: id + '-' + n,
      alt:
        alt === null || typeof alt !== 'string' || (alt !== '' && !alt.trim()) ? null : hash(alt),
    }
  })
}
export function confirmImages(want, got) {
  return (
    want.length === got.length &&
    want.every((item, i) => item.alt !== null && item.key === got[i].key && item.alt === got[i].alt)
  )
}
export function validateAlt(alt) {
  check(
    typeof alt === 'string' && (alt === '' || alt.trim()) && !/[\r\n\0]/.test(alt),
    '사진 설명은 한 줄 문자열, 장식 사진은 빈 문자열을 지정하세요',
  )
}

// The index is in DOM order, including photos already in a grid or slide.
export async function setImageAlt(p, site, ticket, index, value, single = false) {
  validateAlt(value)
  check(Number.isInteger(index) && index >= 0, '사진 번호 확인')
  const data = await p.evaluate(
    ({ index, value, single }) => {
      const d = document.querySelector('#editor-tistory_ifr')?.contentDocument
      if (!d?.body) return null
      const all = [...d.querySelectorAll('img')]
      const img = (single ? [...d.querySelectorAll('figure[data-ke-type=image] img')] : all)[index]
      if (!img || !img.isConnected) return null
      const target = img.closest('figure') || img
      img.setAttribute('alt', value)
      target.dispatchEvent(new Event('input', { bubbles: true }))
      return {
        index: all.indexOf(img),
        rows: all.map((el) => [el.getAttribute('src'), el.getAttribute('alt')]),
      }
    },
    { index, value, single },
  )
  check(data, '편집기에서 해당 사진을 찾을 수 없습니다')
  const record = imageKeys(site, data.rows)[data.index]
  check(record.alt === hash(value), '사진 설명 입력 불일치')
  ticket.requested[record.key] = record.alt
  return { index: data.index, decorative: value === '', applied: true }
}
