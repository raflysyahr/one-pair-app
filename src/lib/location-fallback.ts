/** Retry a failed high-accuracy location request with a network-friendly request. */
export const withLocationFallback = async <T,>(
  precise: () => Promise<T>,
  fallback: () => Promise<T>
): Promise<T> => {
  try {
    return await precise()
  } catch (error) {
    // Permission failures cannot be fixed by lowering accuracy; surface them directly.
    const message = error instanceof Error ? error.message : String(error)
    if (/denied|permission|unauthori[sz]ed/i.test(message)) throw error
    return fallback()
  }
}
