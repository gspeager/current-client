import type { PictureFont } from './picture'

type Loaded = Promise<{ default: string }>

const font = (
  face: PictureFont['face'],
  weight: number,
  load: () => Loaded,
  subset?: { needs: RegExp; range: string },
) => ({
  face,
  weight,
  ...subset,
  load: async () => (await load()).default,
})

// The parts each font is split into, as the app bundles them, by the letters they hold.
const LATIN_EXT = { needs: /[Ā-ʺḀ-ỿ]/, range: 'U+0100-02BA,U+1E00-1EFF' }

// Loaded when a picture is saved, so they're no part of starting the app.
export const PICTURE_FONTS: PictureFont[] = [
  font('data', 400, () => import('@fontsource/fragment-mono/files/fragment-mono-latin-400-normal.woff2?inline')),
  font(
    'data',
    400,
    () => import('@fontsource/fragment-mono/files/fragment-mono-latin-ext-400-normal.woff2?inline'),
    LATIN_EXT,
  ),
  font('ui', 400, () => import('@fontsource/figtree/files/figtree-latin-400-normal.woff2?inline')),
  font('ui', 700, () => import('@fontsource/figtree/files/figtree-latin-700-normal.woff2?inline')),
  font('ui', 800, () => import('@fontsource/figtree/files/figtree-latin-800-normal.woff2?inline')),
  font('ui', 400, () => import('@fontsource/figtree/files/figtree-latin-ext-400-normal.woff2?inline'), LATIN_EXT),
  font('ui', 700, () => import('@fontsource/figtree/files/figtree-latin-ext-700-normal.woff2?inline'), LATIN_EXT),
  font('ui', 800, () => import('@fontsource/figtree/files/figtree-latin-ext-800-normal.woff2?inline'), LATIN_EXT),
]
