import { describe, it, expect } from 'vitest'
import net from 'node:net'
import { startPlayWriterCDPRelayServer } from './cdp-relay.js'
import { ExecutorManager } from './executor.js'

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

describe('Personal lite resource optimizations', () => {
  it('ExecutorManager.deleteIdleSessions evicts idle non-headless sessions while honoring excludeIds', async () => {
    const manager = new ExecutorManager({ cdpConfig: { port: 19988 } })
    manager.getExecutor({ sessionId: 'local-1' })
    manager.getExecutor({ sessionId: 'cloud-1' })
    manager.getExecutor({ sessionId: 'headless-1', cdpConfig: { headless: true, sessionId: 'headless-1' } })

    expect(manager.size()).toBe(3)

    await new Promise((r) => setTimeout(r, 35))

    const deleted = await manager.deleteIdleSessions({
      idleTimeoutMs: 20,
      excludeIds: new Set(['cloud-1']),
    })

    expect(deleted).toEqual(['local-1'])
    expect(manager.size()).toBe(2)
    expect(manager.getSession('local-1')).toBeNull()
    expect(manager.getSession('cloud-1')).not.toBeNull()
    expect(manager.getSession('headless-1')).not.toBeNull()

    await manager.disposeAll()
  })

  it('ExecutorManager.deleteIdleSessions supports per-session dynamic timeouts', async () => {
    const manager = new ExecutorManager({ cdpConfig: { port: 19988 } })
    manager.getExecutor({
      sessionId: 'with-tab',
      sessionMetadata: { extensionId: 'ext-active', browser: 'Chrome', profile: null },
    })
    manager.getExecutor({
      sessionId: 'no-tabs',
      sessionMetadata: { extensionId: 'ext-empty', browser: 'Chrome', profile: null },
    })

    await new Promise((r) => setTimeout(r, 40))

    const deleted = await manager.deleteIdleSessions({
      getIdleTimeoutMs: ({ executor }) =>
        executor.getSessionMetadata().extensionId === 'ext-empty' ? 20 : 60_000,
    })

    expect(deleted).toEqual(['no-tabs'])
    expect(manager.getSession('with-tab')).not.toBeNull()
    expect(manager.getSession('no-tabs')).toBeNull()

    await manager.disposeAll()
  })

  it('Relay server invokes onIdle after relayIdleExitMs with no active sessions or clients', async () => {
    const port = await getFreePort()
    let idleCalled = false
    let resolveIdle!: () => void
    const idleFired = new Promise<void>((resolve) => {
      resolveIdle = resolve
    })

    const server = await startPlayWriterCDPRelayServer({
      port,
      sessionIdleTimeoutMs: 0,
      relayIdleExitMs: 80,
      onIdle: () => {
        idleCalled = true
        resolveIdle()
      },
    })

    try {
      await Promise.race([
        idleFired,
        new Promise((_, reject) => setTimeout(() => reject(new Error('onIdle did not fire in time')), 2000)),
      ])
      expect(idleCalled).toBe(true)
    } finally {
      server.close()
    }
  })
})
