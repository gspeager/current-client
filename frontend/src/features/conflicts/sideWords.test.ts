import { markedLines } from './sideWords'

const marks = (text: string, other: string) =>
  markedLines(text, other).map((spans) => spans.filter((span) => span.changed).map((span) => span.text))

describe('markedLines', () => {
  it('marks the words that differ on each side, and nothing of what both have', () => {
    const ours = 'same\nconst total = sum(items)\n'
    const theirs = 'same\nconst total = add(items)\n'
    expect(marks(ours, theirs)).toEqual([[], ['sum']])
    expect(marks(theirs, ours)).toEqual([[], ['add']])
  })

  it('marks the whole of a line the other side has nothing beside', () => {
    expect(marks('a\nb\nc\n', 'a\nc\n')).toEqual([[], ['b'], []])
  })
})
