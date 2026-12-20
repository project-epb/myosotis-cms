import { useState } from 'react'

type Note = {
  id: string
  title: string
  text: string
}

export default function Card({ note }: { note: Note }) {
  const [open, setOpen] = useState(false)
  return <article>
    <button onClick={() => setOpen(!open)}>
      <small>{note.id}</small>
      <strong>{note.title}</strong>
      <span>{open ? '−' : '+'}</span>
    </button>
    {open && <p>{note.text}</p>}
  </article>
}
