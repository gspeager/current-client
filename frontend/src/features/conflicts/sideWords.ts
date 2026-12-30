import { diffArrays } from 'diff'
import { diffLineWords } from '../diff/wordDiff'

export const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'))

// One side's lines, with what the other side doesn't have marked: words where a
// line has one to compare with, the whole line where it has none.
export function markedLines(text: string, other: string) {
  const marked: ReturnType<typeof diffLineWords>['left'][] = []
  const parts = diffArrays(linesOf(text), linesOf(other))
  parts.forEach((part, i) => {
    if (part.added) return
    if (!part.removed) {
      marked.push(...part.value.map((line) => [{ text: line, changed: false }]))
      return
    }
    const beside = [parts[i + 1], parts[i - 1]].find((p) => p?.added)?.value ?? []
    marked.push(
      ...part.value.map((line, n) =>
        n < beside.length ? diffLineWords(line, beside[n]).left : [{ text: line, changed: true }],
      ),
    )
  })
  return marked
}

// Spaces and tabs as marks, where they are all that differs.
export const spacesShown = (text: string) => text.replace(/ /g, '·').replace(/\t/g, '→\t')
