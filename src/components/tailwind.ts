import { compile, Polyfills } from 'tailwindcss'
import defaults from 'tailwindcss/theme.css?raw'
import theme from '../shared/theme.css?raw'
import palette from '../shared/palette.css?raw'
import { candidates, tailwindInput, tailwindOutput } from './tailwind-css'

// Not self.origin, which is "null" in the sandboxed preview: that is a page of ours too.
const ours = location.origin === new URL(import.meta.url).origin
// Every browser with @scope has what the polyfills stand in for; they would also land outside the scope.
const compiler = compile(tailwindInput([defaults, theme], palette, ours), { polyfills: Polyfills.None })

// One sheet for the page. Not a <style>: a host's router may replace what is in <head>.
const sheet = new CSSStyleSheet()
let current = ''

/** Adds the styles of the Tailwind classes named in `sources` to the page. */
export async function addClasses(sources: string[]) {
  // Tailwind keeps the classes of earlier calls, and puts them all in one order.
  const css = tailwindOutput((await compiler).build(sources.flatMap(candidates)))
  if (css !== current) sheet.replaceSync(css)
  current = css
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
}
