// core/identity's default colors, in the order of the --person tokens they are in the
// dark theme. A color someone chose is none of these, and stays as it is in both themes.
export const PERSON_COLORS = ['#6fb3a5', '#c48fb3', '#89aad8', '#d9a26a', '#a99bdc', '#b4bd72', '#70b3cc']

// core/identity's BadgeInk, which every chosen color is checked for contrast against.
const CHOSEN_INK = '#0a0e16'

export function personColors(color: string): { fill: string; ink: string } {
  const person = PERSON_COLORS.indexOf(color.toLowerCase()) + 1
  return person ? { fill: `var(--person-${person})`, ink: 'var(--on-person)' } : { fill: color, ink: CHOSEN_INK }
}
