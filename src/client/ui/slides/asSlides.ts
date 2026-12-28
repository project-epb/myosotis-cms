import { SYS, contentModelOf } from '@/shared/model'
import { refuseEdit } from '../../readOnly'
import type { Draft } from '../PageRoute'

/** Reads a Markdown page as slides, or slides as a page again. The body stays as it is. */
export function toggleSlides(draft: Draft) {
  if (refuseEdit()) return
  const props = draft.draft.props ?? draft.data!.slots.props ?? {}
  const { [SYS.contentModel]: _, ...rest } = props
  draft.update('props', contentModelOf(props) === 'slides' ? rest : { ...rest, [SYS.contentModel]: 'slides' })
  void draft.save()
}
