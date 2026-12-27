export type Asked<Q> = Q & { n: number }
export type Told<A> = { n: number } & ({ answer: A } | { failed: true })

/** Asks a worker one question after another. It starts with the first one, and again after it has broken down. */
export function asking<Q, A>(start: () => Worker) {
  let worker: Worker | null = null
  let asked = 0
  const waiting = new Map<number, { resolve: (answer: A) => void, reject: (e: unknown) => void }>()
  return (question: Q, transfer: Transferable[] = []): Promise<A> => {
    if (!worker) {
      worker = start()
      worker.onmessage = (e: MessageEvent<Told<A>>) => {
        const w = waiting.get(e.data.n)
        waiting.delete(e.data.n)
        if ('failed' in e.data) w?.reject(new Error('the worker could not'))
        else w?.resolve(e.data.answer)
      }
      worker.onerror = e => {
        worker = null
        waiting.forEach(w => w.reject(e))
        waiting.clear()
      }
    }
    const n = ++asked
    return new Promise((resolve, reject) => { waiting.set(n, { resolve, reject }); worker!.postMessage({ ...question, n } satisfies Asked<Q>, transfer) })
  }
}

/** In a worker: takes the questions one at a time, so two big pictures are never open at once. */
export function answering<Q, A>(answer: (question: Q) => Promise<A>) {
  let last: Promise<unknown> = Promise.resolve()
  self.onmessage = (e: MessageEvent<Asked<Q>>) => {
    const { n } = e.data
    last = last.then(() => answer(e.data)).then(a => self.postMessage({ n, answer: a } satisfies Told<A>), () => self.postMessage({ n, failed: true } satisfies Told<A>))
  }
}
