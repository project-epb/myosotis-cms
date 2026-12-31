// The one place that says which colour a part of source has, by what the part is: TSX, CSS, canvases and the directives
// in Markdown all look it up here. A new kind of source names its parts with these tags; it gets no colours of its own.
// The colours are those of a theme, in styles.css.
import { HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'

export const codeStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: tags.comment, color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.color], color: 'var(--code-number)' },
  { tag: [tags.variableName, tags.propertyName], color: 'var(--code-variable)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: [tags.typeName, tags.className], color: 'var(--code-type)' },
  { tag: tags.tagName, color: 'var(--code-tag)' },
  { tag: tags.attributeName, color: 'var(--code-attribute)' },
  { tag: [tags.operator, tags.regexp], color: 'var(--code-operator)' },
  { tag: tags.punctuation, color: 'var(--code-text)' },
])
