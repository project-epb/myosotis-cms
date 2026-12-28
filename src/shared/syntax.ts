import canvas from '../../docs/syntax/canvas.md?raw'
import css from '../../docs/syntax/css.md?raw'
import markdown from '../../docs/syntax/markdown.md?raw'
import slides from '../../docs/syntax/slides.md?raw'
import tsx from '../../docs/syntax/tsx.md?raw'
import type { ContentModel } from './model'

/** How to write a body, one reference per content model: a reader, person or agent, needs only the one they write. */
export const SYNTAX: Record<ContentModel, string> = { markdown, tsx, css, canvas, slides }
export const SYNTAX_TOPICS = ['markdown', 'tsx', 'css', 'canvas', 'slides'] as const satisfies ContentModel[]
