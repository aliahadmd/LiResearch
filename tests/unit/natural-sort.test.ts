import { describe, expect, it } from 'vitest'
import { compareNatural, naturalSortKey } from '@shared/natural-sort'

describe('naturalSortKey and compareNatural', () => {
  it('matches macOS Finder ordering for numbered lectures, decimals, and timestamps', () => {
    const input = [
      '12. Absolute value.pdf',
      '12. Absolute value.html',
      '11.3 Opposite of a number.html',
      '10. Opposite of a number.mp4',
      '9. Opposite of a number.html',
      '8.2 Identity numbers.html',
      '7. Identity numbers.mp4',
      '6. Identity numbers.html',
      '5.10 Number sets.html',
      '5.1 Number sets.html',
      '5. Number sets.html',
      '4. Number sets.mp4',
      '3. Number sets.html',
      '3. 2023-08-07_17-18-36-51de1291.png',
      '2. Absolute value.pdf',
      '2. Absolute value of an expression.pdf',
      '1. Introduction to numbers and negative numbers.mp4'
    ]

    const expected = [
      '1. Introduction to numbers and negative numbers.mp4',
      '2. Absolute value of an expression.pdf',
      '2. Absolute value.pdf',
      '3. 2023-08-07_17-18-36-51de1291.png',
      '3. Number sets.html',
      '4. Number sets.mp4',
      '5. Number sets.html',
      '5.1 Number sets.html',
      '5.10 Number sets.html',
      '6. Identity numbers.html',
      '7. Identity numbers.mp4',
      '8.2 Identity numbers.html',
      '9. Opposite of a number.html',
      '10. Opposite of a number.mp4',
      '11.3 Opposite of a number.html',
      '12. Absolute value.html',
      '12. Absolute value.pdf'
    ]

    const sortedByKey = [...input].sort((a, b) => {
      const ka = naturalSortKey(a)
      const kb = naturalSortKey(b)
      if (ka !== kb) return ka < kb ? -1 : 1
      return a.toLowerCase().localeCompare(b.toLowerCase())
    })
    expect(sortedByKey).toEqual(expected)

    const sortedByCompare = [...input].sort(compareNatural)
    expect(sortedByCompare).toEqual(expected)
  })

  it('handles arbitrarily long numbers, leading zeros, and mixed case deterministically', () => {
    const items = ['Chapter 100', 'chapter 2', 'Chapter 02', 'Chapter 10', 'Chapter 999999999999999999999', 'Chapter 1000000000000000000000']
    const sorted = [...items].sort((a, b) => {
      const ka = naturalSortKey(a)
      const kb = naturalSortKey(b)
      if (ka !== kb) return ka < kb ? -1 : 1
      return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0
    })
    expect(sorted).toEqual([
      'Chapter 02',
      'chapter 2',
      'Chapter 10',
      'Chapter 100',
      'Chapter 999999999999999999999',
      'Chapter 1000000000000000000000'
    ])
  })
})
