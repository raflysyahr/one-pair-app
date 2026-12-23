/** Monotonic token used to invalidate callbacks and async work from old P2P sessions. */
export class ConnectionEpoch {
  private value = 0

  begin() {
    return ++this.value
  }

  invalidate() {
    return ++this.value
  }

  current() {
    return this.value
  }

  isCurrent(token: number) {
    return Number.isSafeInteger(token) && token === this.value
  }
}
