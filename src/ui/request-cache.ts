export class RequestCache<T> {
  private readonly entries = new Map<string, Promise<T>>()

  get(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.entries.get(key)
    if (existing) return existing
    const request = Promise.resolve().then(load)
    this.entries.set(key, request)
    void request.catch(() => {
      if (this.entries.get(key) === request) this.entries.delete(key)
    })
    return request
  }

  clear(): void {
    this.entries.clear()
  }
}
