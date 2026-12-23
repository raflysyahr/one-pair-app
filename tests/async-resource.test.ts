import {describe, expect, it, vi} from 'vitest'
import {AsyncResourceRegistry} from '../src/lib/async-resource'

describe('AsyncResourceRegistry', () => {
  it('runs cleanup when a resource is stopped', () => {
    const registry = new AsyncResourceRegistry()
    const cleanup = vi.fn()
    const generation = registry.begin('pair')
    expect(registry.register('pair', generation, cleanup)).toBe(true)
    registry.stop('pair')
    expect(cleanup).toHaveBeenCalledOnce()
    expect(registry.isCurrent('pair', generation)).toBe(false)
  })

  it('immediately cleans up a resource that resolves after stop', () => {
    const registry = new AsyncResourceRegistry()
    const generation = registry.begin('pair')
    registry.stop('pair')
    const cleanup = vi.fn()
    expect(registry.register('pair', generation, cleanup)).toBe(false)
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('replaces an existing resource when a new generation begins', () => {
    const registry = new AsyncResourceRegistry()
    const firstCleanup = vi.fn()
    const first = registry.begin('pair')
    registry.register('pair', first, firstCleanup)
    const second = registry.begin('pair')
    expect(firstCleanup).toHaveBeenCalledOnce()
    expect(registry.isCurrent('pair', first)).toBe(false)
    expect(registry.isCurrent('pair', second)).toBe(true)
  })

  it('isolates resources belonging to different pairs', () => {
    const registry = new AsyncResourceRegistry()
    const a = registry.begin('a')
    const b = registry.begin('b')
    const cleanupA = vi.fn()
    const cleanupB = vi.fn()
    registry.register('a', a, cleanupA)
    registry.register('b', b, cleanupB)
    registry.stop('a')
    expect(cleanupA).toHaveBeenCalledOnce()
    expect(cleanupB).not.toHaveBeenCalled()
    expect(registry.isCurrent('b', b)).toBe(true)
  })
})
