import { createContext, useContext } from 'react'

export type Density = 'comfortable' | 'compact'

export const DensityContext = createContext<Density>('comfortable')

export const useDensity = () => useContext(DensityContext)

// Virtualized lists position rows themselves, so these must match the row styles.
export const commitRowHeight = (density: Density) => (density === 'compact' ? 24 : 32)
export const fileRowHeight = (density: Density) => (density === 'compact' ? 26 : 30)
