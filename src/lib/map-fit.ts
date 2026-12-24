/** Returns whether the visible participant set changed and the map should refit. */
export const shouldRefitMap = (previous: string, next: string) => next !== '' && previous !== next
