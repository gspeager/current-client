import { fromMatch, matchRanges } from './matchRanges'

const plain = { ignoreCase: false, wholeWord: false, regexp: false }

describe('matchRanges', () => {
  it('finds every occurrence of fixed text, treating special characters literally', () => {
    expect(matchRanges('a.b a.b axb', 'a.b', plain)).toEqual([
      [0, 3],
      [4, 7],
    ])
  })

  it('honours case, whole words and regular expressions', () => {
    expect(matchRanges('Foo foo', 'foo', { ...plain, ignoreCase: true })).toEqual([
      [0, 3],
      [4, 7],
    ])
    expect(matchRanges('food foo', 'foo', { ...plain, wholeWord: true })).toEqual([[5, 8]])
    expect(matchRanges('func Foo()', 'F.o\\(', { ...plain, regexp: true })).toEqual([[5, 9]])
  })

  it('highlights nothing for an empty pattern or one JavaScript cannot read', () => {
    expect(matchRanges('anything', '', plain)).toEqual([])
    expect(matchRanges('a(b', '(', { ...plain, regexp: true })).toEqual([])
  })
})

describe('fromMatch', () => {
  it('starts a long line shortly before its first match and leaves a short one whole', () => {
    const line = `${'x'.repeat(200)} timeout here`
    expect(fromMatch(line, 'timeout', plain)).toBe(`…${'x'.repeat(39)} timeout here`)
    expect(fromMatch('const timeout = 5', 'timeout', plain)).toBe('const timeout = 5')
    expect(fromMatch(line, 'absent', plain)).toBe(line)
  })
})
