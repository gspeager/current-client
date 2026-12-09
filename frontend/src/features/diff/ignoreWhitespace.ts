import { createContext, useContext, useState } from 'react'

// Settings' default for every diff; each diff keeps its own choice from there.
export const IgnoreWhitespaceContext = createContext(false)

export function useIgnoreWhitespace() {
  return useState(useContext(IgnoreWhitespaceContext))
}
