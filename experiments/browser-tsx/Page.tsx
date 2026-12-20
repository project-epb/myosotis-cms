import { query } from '@myocms/sdk'
import Card from 'myo:components/Card'

export default function Page() {
  const notes = query('field-notes')
  return <main>
    <small>FIELD NOTES　/　VOL. 01</small>
    <h1>岛屿观察手记</h1>
    <p>收集海岸线上的声音与颜色。</p>
    {notes.map(note =>
      <Card key={note.id} note={note} />
    )}
  </main>
}
