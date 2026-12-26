import { sql } from 'drizzle-orm'

/**
 * On a query of `page`: the live page is exactly as it was created, with nothing in it and nothing about it
 * (spec: 2026-12-26-discard-blank-pages). Only what D1 knows: its room may still hold unsaved words.
 *
 * Edits within the merge window go into the creating revision, so a title written and cleared again leaves one
 * revision that looks empty; its `updated_at` is the only trace.
 *
 * An id can only have been written down after the page was created, so the search for it reads just the pages
 * updated since. page_link and relation are asked as well: they also cover pages in the trash and other workspaces.
 */
export const isBlank = sql`(
  "page".deleted_at is null and "page".title = ''
  and exists (select 1 from revision r where r.id = "page".latest_rev_id and r.updated_at = r.created_at)
  and not exists (select 1 from revision r where r.page_id = "page".id and r.id != "page".latest_rev_id)
  and not exists (
    select 1 from slot s join content c on c.sha1 = s.content_sha1
    where s.rev_id = "page".latest_rev_id and ((s.role = 'main' and c.body != '') or (s.role = 'schema' and json_array_length(c.body, '$.properties') > 0))
  )
  and not exists (
    select 1 from prop_value v where v.page_id = "page".id and v.property_id not in ('sys.title', 'sys.contentModel')
      and (v.property_id like 'sys.%' or (select r.source from revision r where r.id = "page".latest_rev_id) != 'web')
  )
  and not exists (select 1 from page k where k.parent_id = "page".id)
  and not exists (select 1 from page_link l where l.to_page = "page".id)
  and not exists (select 1 from relation l where l.to_page = "page".id)
  and not exists (
    select 1 from page p join slot s on s.rev_id = p.latest_rev_id join content c on c.sha1 = s.content_sha1
    where p.workspace_id = "page".workspace_id and p.updated_at >= "page".created_at and p.deleted_at is null and p.id != "page".id
      and (instr(c.body, "page".id) or exists (select 1 from view_owner o where o.collection_id = "page".id and instr(c.body, o.view_id)))
  )
  and not exists (select 1 from workspace w where w.css_page_id = "page".id or instr(w.site, "page".id))
  and not exists (select 1 from share_link x where x.page_id = "page".id)
  and not exists (select 1 from page_grant x where x.page_id = "page".id)
  and not exists (select 1 from api_token x where x.page_id = "page".id)
  and not exists (select 1 from oauth_grant x where x.page_id = "page".id)
  and not exists (
    select 1 from log x where x.workspace_id = "page".workspace_id and x.at >= "page".created_at and x.page_id = "page".id and x.action != 'create'
  )
)`
