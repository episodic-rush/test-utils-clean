import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import net from 'node:net'
import request from 'supertest'

const __dirname = dirname(fileURLToPath(import.meta.url))

/** Root of the Nuxt SSR application under test. */
export const APP_ROOT = resolve(__dirname, '../../examples/app-vitest-full')

export interface TestClient {
  post(path: string): request.Test
  get(path: string): request.Test
  patch(path: string): request.Test
  put(path: string): request.Test
  delete(path: string): request.Test
  /** Base URL the client is talking to (useful for absolute-URL assertions). */
  readonly baseUrl: string
  close(): Promise<void>
}

/** Deployed mode: hit a real URL over HTTP. */
class RemoteClient implements TestClient {
  constructor(readonly baseUrl: string) {}
  post(path: string) { return request(this.baseUrl).post(path) }
  get(path: string) { return request(this.baseUrl).get(path) }
  patch(path: string) { return request(this.baseUrl).patch(path) }
  put(path: string) { return request(this.baseUrl).put(path) }
  delete(path: string) { return request(this.baseUrl).delete(path) }
  async close() {}
}

async function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port
      srv.close(() => res(port))
    })
  })
}

async function waitForServer(url: string, proc: ChildProcess, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Nuxt dev server exited early with code ${proc.exitCode}`)
    }
    try {
      const res = await fetch(url, { redirect: 'manual' })
      // Any HTTP reply means the server is accepting connections.
      if (res.status > 0) return
    }
    catch {
      // not listening yet
    }
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for Nuxt dev server at ${url}`)
}

/**
 * Local mode: boot the real Nuxt app in a child process on a random port.
 *
 * Nuxt is an SSR framework whose rendering pipeline (Vite transforms, Nitro
 * server, route resolution) cannot be meaningfully exercised in-process, so we
 * start the actual dev server and drive it over HTTP through supertest. This
 * keeps assertions identical between local and deployed modes.
 */
export class LocalClient implements TestClient {
  private proc?: ChildProcess
  baseUrl = ''

  async init() {
    const port = await getFreePort()
    this.baseUrl = `http://127.0.0.1:${port}`

    const nuxtBin = resolve(APP_ROOT, 'node_modules/nuxt/bin/nuxt.mjs')

    this.proc = spawn(process.execPath, [nuxtBin, 'dev', '--port', String(port), '--host', '127.0.0.1'], {
      cwd: APP_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group so we can reliably kill the dev server *and* the
      // child renderer process Nuxt forks.
      detached: true,
      env: {
        ...process.env,
        // Prevents the @nuxt/test-utils module from spawning its own nested
        // Vitest watcher (`testUtils.startOnBoot`) inside our test run.
        TEST: 'true',
        NODE_ENV: 'development',
        NUXT_TELEMETRY_DISABLED: '1',
        CONSOLA_LEVEL: '1',
      },
    })

    const log: string[] = []
    const collect = (chunk: Buffer) => {
      const text = chunk.toString()
      log.push(text)
      if (log.length > 200) log.shift()
      if (process.env.DEBUG_TEST_SERVER) process.stdout.write(text)
    }
    this.proc.stdout?.on('data', collect)
    this.proc.stderr?.on('data', collect)

    try {
      await waitForServer(this.baseUrl + '/', this.proc, 300_000)
    }
    catch (err) {
      await this.close()
      throw new Error(`${(err as Error).message}\n--- server output ---\n${log.join('')}`)
    }
  }

  post(path: string) { return request(this.baseUrl).post(path) }
  get(path: string) { return request(this.baseUrl).get(path) }
  patch(path: string) { return request(this.baseUrl).patch(path) }
  put(path: string) { return request(this.baseUrl).put(path) }
  delete(path: string) { return request(this.baseUrl).delete(path) }

  async close() {
    const proc = this.proc
    if (!proc || proc.exitCode !== null) return
    await new Promise<void>((res) => {
      const done = () => res()
      proc.once('exit', done)
      // Kill the whole tree: Nuxt dev forks a child renderer process.
      try { process.kill(-proc.pid!, 'SIGTERM') }
      catch { proc.kill('SIGTERM') }
      setTimeout(() => {
        try { proc.kill('SIGKILL') }
        catch {}
        done()
      }, 8000)
    })
  }
}

export async function createClient(): Promise<TestClient> {
  const appUrl = process.env.APP_URL
  if (appUrl) {
    const baseUrl = appUrl.replace(/\/$/, '')
    console.log(`[test] Running against deployed app: ${baseUrl}`)
    return new RemoteClient(baseUrl)
  }

  // Local mode. A Vitest globalSetup boots the Nuxt app once (via LocalClient)
  // and shares its URL so every spec file reuses one server instead of paying
  // the dev-server startup cost per file. `close()` is then a no-op because
  // globalSetup owns the lifecycle and tears it down at the end of the run.
  const sharedUrl = process.env.TEST_SERVER_URL
  if (sharedUrl) {
    console.log(`[test] Running locally against shared in-process Nuxt server: ${sharedUrl}`)
    return new RemoteClient(sharedUrl)
  }

  // Fallback: no globalSetup (e.g. running a single file directly) - boot our own.
  console.log('[test] Running locally: booting Nuxt dev server on a random port')
  const client = new LocalClient()
  await client.init()
  return client
}
