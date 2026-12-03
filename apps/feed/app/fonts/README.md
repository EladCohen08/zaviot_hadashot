# Self-hosted fonts

Frank Ruhl Libre (headlines) and Heebo (UI), both variable (`wght` axis), SIL Open Font License (see the `*-OFL.txt` files).
Served through `next/font/local`, so `next build` never fetches Google Fonts.

Made from the variable TTFs in github.com/google/fonts (`ofl/frankruhllibre`, `ofl/heebo`), subset to Hebrew + Latin
in one woff2 each:

```sh
U="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+0590-05FF,U+2000-206F,U+20AA,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+25CC,U+FB1D-FB4F,U+FEFF,U+FFFD"
uv tool run --from 'fonttools[woff]' pyftsubset 'Heebo[wght].ttf' --unicodes="$U" --layout-features='*' --flavor=woff2 --output-file=Heebo-hebrew-latin.woff2
```
