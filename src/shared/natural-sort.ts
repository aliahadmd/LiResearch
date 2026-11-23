const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})

const MAX_ENCODED_DIGIT_LENGTH = 9999

/**
 * Produces a deterministic, binary-sortable key that orders strings in
 * macOS Finder-style natural numeric order inside SQLite B-tree indexes
 * (e.g., `1. Intro`, `2. Notes`, `5.1 Topic`, `10. Summary`, `11.3 Quiz`).
 *
 * Each contiguous ASCII digit run is replaced with `'0' + length4 + stripped`,
 * where `'0'` anchors numbers at ASCII 0x30 (after spaces and punctuation like
 * `.` and `-`, before letters), `length4` orders shorter integers before longer
 * integers, and `stripped` removes leading zeros for primary numeric value.
 * Ties (such as `02` vs `2` or differing letter case) are broken deterministically
 * via `name COLLATE NOCASE, relative_path COLLATE NOCASE` in SQLite.
 */
export function naturalSortKey(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\d+/g, (digits) => {
      const stripped = digits.replace(/^0+/, '') || '0'
      const lengthToken = String(Math.min(stripped.length, MAX_ENCODED_DIGIT_LENGTH)).padStart(4, '0')
      return `0${lengthToken}${stripped}`
    })
}

/**
 * Compares two names using natural numeric, case-insensitive ordering
 * matching macOS Finder, with deterministic tie-breaking.
 */
export function compareNatural(left: string, right: string): number {
  const natural = NATURAL_COLLATOR.compare(left, right)
  if (natural !== 0) return natural
  if (left === right) return 0
  return left < right ? -1 : 1
}
