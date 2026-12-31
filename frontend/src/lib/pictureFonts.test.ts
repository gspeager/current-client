import { PICTURE_FONTS } from './pictureFonts'

it('embeds the letters of names like Łukasz Dvořák in every weight a picture uses', () => {
  const weights = (name?: string) =>
    PICTURE_FONTS.filter(({ needs }) => (name ? needs?.test(name) : !needs)).map(({ face, weight }) => [face, weight])
  expect(weights('Łukasz Dvořák')).toEqual(weights())
})
