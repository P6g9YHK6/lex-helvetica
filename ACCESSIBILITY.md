# Accessibility

Swiss law, federal and cantonal, belongs to everyone, so it should be readable by everyone:
with a screen reader, a keyboard only, a magnifier, high contrast or on a
small phone. The goal is [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA
everywhere, and AAA contrast in the high contrast theme.

## The website

[https://p6g9yhk6.github.io/lex-helvetica/](https://p6g9yhk6.github.io/lex-helvetica/)

- Five languages (de, fr, it, rm, en). The page language follows the browser
  and can be changed at any time; every page sets its `lang` so screen readers
  pronounce it right.
- Themes: automatic, light, dark and high contrast (black, white and yellow).
  The system settings for more contrast and forced colours are followed.
- Text size in four steps and a choice of serif or sans serif for law texts.
- Everything works with the keyboard: a skip link, visible focus, and page
  changes announced to screen readers like a normal page load.
- Charts have a text alternative: every value shows on hover and on keyboard
  focus, and each chart can be read as a table. Zooming works with the From/to
  lists and buttons as well as by dragging.
- Animations are switched off when the system asks for reduced motion.
- No cookies, no tracking, no account, and no requests to other services: even
  the fonts come from the site itself. Laws you visited work offline.

## The repositories

Every law is a plain Markdown file with real headings, so GitHub, screen
readers and any text editor can navigate it by article. No information is
carried by colour or images alone.

## Known limits

- Texts converted from scanned PDF files (mostly before 2000) can lose some
  structure: headings, tables or footnotes may come out as plain paragraphs.
- The Romansh interface has not yet been checked by a native speaker.
- Fedlex and the cantonal collections are the official sources; their own
  accessibility is outside this project.

## Report a problem

Something you cannot read, reach or use? Open an issue in
[lex-helvetica](https://github.com/P6g9YHK6/lex-helvetica/issues/new/choose) with the
**Accessibility** template: the page or file, what you were trying to do, and
the browser and assistive technology you use. Accessibility problems are fixed
before new features.
