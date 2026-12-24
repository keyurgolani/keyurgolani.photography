# Fonts

`app/fonts.ts` loads the two WOFF2 files through `next/font/local`, so the
site serves them from its own origin. Both families are under the SIL Open
Font License 1.1, whose text sits beside each family's files.

| File | What it is | Source | Version |
| --- | --- | --- | --- |
| `newsreader/newsreader-latin-wght-400-500-normal.woff2` | Newsreader, latin subset, variable weight 400 to 500, optical size 16 pt, cut from the variable file | [`@fontsource-variable/newsreader`](https://www.npmjs.com/package/@fontsource-variable/newsreader) 5.3.0 | 1.003 |
| `newsreader/Newsreader-Regular.ttf` | Newsreader Regular, a static instance at weight 400 and optical size 16 pt, for the share image, since `ImageResponse` can't read WOFF2 | The [Newsreader project](https://github.com/productiontype/Newsreader)'s variable font, instanced to a static TTF. It matches no file published in that repository or in Google Fonts' `ofl/newsreader` | 1.003 |
| `inter/inter-latin-wght-400-700-normal.woff2` | Inter, latin subset, variable weight 400 to 700, cut from the variable file | [`@fontsource-variable/inter`](https://www.npmjs.com/package/@fontsource-variable/inter) 5.2.8 | Google Fonts v20, updated 2025-09-10 |

The two WOFF2 files hold only the weights the site uses, since every first
visit downloads both: 400 and 500 in each, and the sans up to 700 for the
curator's screens. Letters, spacing and metrics are the source's own.
To use another weight, or a newer version, cut them again from the packages'
`*-latin-wght-normal.woff2` with [fontTools](https://github.com/fonttools/fonttools)
(`pip install fonttools brotli`):

```bash
fonttools varLib.instancer newsreader-latin-wght-normal.woff2 wght=400:500 -o newsreader-latin-wght-400-500-normal.woff2
fonttools varLib.instancer inter-latin-wght-normal.woff2 wght=400:700 -o inter-latin-wght-400-700-normal.woff2
```

Changing the serif means replacing both Newsreader files, the TTF included.

Replacing the TTF also means changing `SHARE_FONT` in `app/opengraph-image.tsx`. The share image's URL hashes that file, not the font, and the image is cached as immutable.
