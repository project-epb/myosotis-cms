// The text going into and out of Tailwind for component pages (spec: 2026-12-26-component-tailwind).

/**
 * What may be a class name in TSX source; Tailwind ignores the rest. Three ways to cut, as brackets may hold quotes
 * (`before:content-['x']`) and classes may sit inside code (`cx({ hidden: closed })`, `['p-4','flex']`).
 */
export function candidates(source: string): string[] {
  return [...new Set([/[^\s"'`]+/g, /(?:[^\s"'`[\]]|\[[^\s[\]]*\])+/g, /[^\s"'`${}()[\],;:=<>]+/g].flatMap(cut => source.match(cut) ?? []))]
}

/** The elements components write into, but not the page bodies in there (runtime.tsx marks both). */
const SCOPE = '@scope ([data-myo-component], [data-myo-preview], [data-myo-filled]) to ([data-myo-body])'

/**
 * Tailwind's input. `themes` are sheets of `@theme`, later ones winning; `palette` holds the `--myo-*` variables, whose
 * values stand in where a site does not define them. `layered` is for myo's own pages: another site's styles are
 * rarely in a layer and would beat every layered one.
 */
export function tailwindInput(themes: string[], palette: string, layered: boolean) {
  const own = new Map([...palette.matchAll(/(--myo-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]))
  const theme = themes.join('\n')
    // Inline: values go into the rules. As variables on the scope they would shadow the site's own of the same name.
    .replace(/@theme\b/g, '@theme inline')
    .replace(/var\((--myo-[\w-]+)\)/g, (all, name) => own.has(name) ? `var(${name}, ${own.get(name)})` : all)
  const scoped = (css: string) => layered ? `@layer myo-component { ${SCOPE} { ${css} } }` : `${SCOPE} { ${css} }`
  // Two blocks: when no theme variable is left to declare, Tailwind removes all that encloses the theme.
  return `${scoped(theme)}
${scoped('@tailwind utilities;')}
@custom-variant dark {
  @media (prefers-color-scheme: dark) { &:not(:where([data-theme="light"] *)) { @slot; } }
  &:where([data-theme="dark"] *) { @slot; }
}`
}

/** Tailwind's output, made fit for the page. */
export function tailwindOutput(css: string) {
  return css
    // Theme variables a source names itself, as in `bg-[var(--color-red-500)]`.
    .replace(/:root, :host(?= \{)/g, ':scope')
    // Keyframes are global whatever the scope: in a layer, a site's own of the same name win.
    .replace(/^@keyframes [^]*?^\}$/gm, '@layer myo-component {\n$&\n}')
}
