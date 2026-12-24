/** Obtain and publish a first fix before a live-location session is marked active. */
export const publishInitialFix = async <T,>(
  getFix: () => Promise<T>,
  publish: (fix: T) => void
): Promise<T> => {
  const fix = await getFix()
  publish(fix)
  return fix
}
