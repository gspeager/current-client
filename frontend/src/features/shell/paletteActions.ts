import type { WorkspaceAction } from './useWorkspaceActions'

// The palette's action groups, in the order they are listed.
export const PALETTE_SECTIONS = ['Sync', 'Views', 'Commit', 'Create', 'Release', 'Tools', 'Settings'] as const

type PaletteSection = (typeof PALETTE_SECTIONS)[number]

export interface PaletteAction extends WorkspaceAction {
  section: PaletteSection
}

export function matchesAction(action: WorkspaceAction, query: string): boolean {
  return [action.label, ...(action.keywords ?? [])].some((text) => text.toLowerCase().includes(query))
}
