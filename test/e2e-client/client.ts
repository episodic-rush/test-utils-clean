/**
 * An environment-injectable test client.
 *
 * The same test suite can run against:
 *  - a **local** app that this client builds and boots itself (default), or
 *  - a **remote** already-running deployment (set `TEST_BASE_URL`).
 *
 * Environment variables
 * ---------------------
 *  TEST_MODE      'local' | 'remote'  (default: 'remote' when TEST_BASE_URL is set, else 'local')
 *  TEST_BASE_URL  base URL of the deployment to test against in remote mode
 *  TEST_APP_DIR   app to boot in local mode (default: examples/app-playwright)
 *  TEST_SKIP_BUILD  '1' to reuse an existing .output build in local mode
 *  TEST_TIMEOUT_MS  per-request timeout (default: 30000)
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { getRandomPort } from 'get-port-please'
import { x } from 'tinyexec'

export interface TestResponse {
  status: number
  ok: boolean
  headers: Headers
  body: string
  json: <T = unknown>() => T
}

export interface TestClient {
  /** How this client reaches the app under test. */
  readonly mode: 'local' | 'remote'
  /** Base URL of the app under test (available after `setup()`). */
  readonly baseUrl: string
  /** Boot/attach to the app under test. */
  setup: () => Promise<void>
  /** Tear down anything this client started. Safe to call more than once. */
  teardown: () => Promise<void>
  /** Perform an HTTP request against the app under test. */
  fetch: (path: string, init?: RequestInit) => Promise<TestResponse>
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

function requestTimeout(): number {
  return Number(process.env.TEST_TIMEOUT_MS || 30_000)
}

async function toTestResponse(res: Response): Promise<TestResponse> {
  const body = await res.text()
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    body,
    json: <T = unknown>() => JSON.parse(body) as T,
  }
}

async function request(baseUrl: string, path: string, init?: RequestInit): Promise<TestResponse> {
  const url = new URL(path, baseUrl).href
  const res = await fetch(url, {
    redirect: 'manual',
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(requestTimeout()),
  })
  return toTestResponse(res)
}

async function waitForServer(baseUrl: string, timeoutMs: number, isAlive?: () => boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() < deadline) {
    if (isAlive && !isAlive()) {
      throw new Error(`Server at ${baseUrl} exited before becoming ready`)
    }
    try {
      const res = await fetch(baseUrl, { signal: AbortSignal.timeout(5000) })
      // any HTTP answer means the socket is serving
      if (res.status > 0) {
        return
      }
    }
    catch (error) {
      lastError = error
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`Timed out waiting for ${baseUrl} after ${timeoutMs}ms: ${lastError}`)
}

/**
 * Talks to an already-running deployment. Starts and stops nothing.
 */
export class RemoteClient implements TestClient {
  readonly mode = 'remote' as const
  readonly baseUrl: string

  constructor(baseUrl: string) {
    // normalise so `new URL('/path', baseUrl)` always behaves
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  }

  async setup(): Promise<void> {
    await waitForServer(this.baseUrl, requestTimeout())
  }

  async teardown(): Promise<void> {}

  fetch(path: string, init?: RequestInit): Promise<TestResponse> {
    return request(this.baseUrl, path, init)
  }
}

/**
 * Builds the Nuxt app and boots its Nitro server on a free port.
 */
export class LocalClient implements TestClient {
  readonly mode = 'local' as const
  baseUrl = ''

  #server: ChildProcess | undefined
  #exited = false
  #logs: string[] = []

  constructor(
    private appDir: string,
    private env: Record<string, string> = {},
  ) {}

  async setup(): Promise<void> {
    const skipBuild = process.env.TEST_SKIP_BUILD === '1'
    const output = new URL('.output/server/index.mjs', `file://${this.appDir}/`)

    if (!skipBuild || !existsSync(fileURLToPath(output))) {
      const build = await x('npx', ['nuxt', 'build'], {
        nodeOptions: { cwd: this.appDir, env: { ...process.env, ...this.env } },
        throwOnError: false,
      })
      if (!existsSync(fileURLToPath(output))) {
        throw new Error(`Failed to build app in ${this.appDir}:\n${build.stdout}\n${build.stderr}`)
      }
    }

    const port = await getRandomPort('127.0.0.1')
    this.baseUrl = `http://127.0.0.1:${port}/`

    this.#server = spawn(process.execPath, [fileURLToPath(output)], {
      cwd: this.appDir,
      env: {
        ...process.env,
        ...this.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        NITRO_PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.#server.stdout?.on('data', (c: Buffer) => this.#logs.push(c.toString()))
    this.#server.stderr?.on('data', (c: Buffer) => this.#logs.push(c.toString()))
    this.#server.once('exit', () => {
      this.#exited = true
    })

    try {
      await waitForServer(this.baseUrl, 60_000, () => !this.#exited)
    }
    catch (error) {
      await this.teardown()
      throw new Error(`${(error as Error).message}\nServer output:\n${this.#logs.join('')}`)
    }
  }

  async teardown(): Promise<void> {
    const server = this.#server
    this.#server = undefined
    if (!server || server.exitCode !== null) {
      return
    }
    await new Promise<void>((resolve) => {
      const done = setTimeout(() => {
        server.kill('SIGKILL')
        resolve()
      }, 5000)
      server.once('exit', () => {
        clearTimeout(done)
        resolve()
      })
      server.kill('SIGTERM')
    })
  }

  fetch(path: string, init?: RequestInit): Promise<TestResponse> {
    if (!this.baseUrl) {
      throw new Error('LocalClient.setup() must be awaited before fetching')
    }
    return request(this.baseUrl, path, init)
  }
}

export interface CreateClientOptions {
  /** Extra environment variables handed to the app in local mode. */
  env?: Record<string, string>
}

/**
 * Build the client described by the current environment.
 */
export function createClient(options: CreateClientOptions = {}): TestClient {
  const baseUrl = process.env.TEST_BASE_URL
  const mode = process.env.TEST_MODE || (baseUrl ? 'remote' : 'local')

  if (mode === 'remote') {
    if (!baseUrl) {
      throw new Error('TEST_MODE=remote requires TEST_BASE_URL to be set')
    }
    return new RemoteClient(baseUrl)
  }

  const appDir = process.env.TEST_APP_DIR
    ? fileURLToPath(new URL(process.env.TEST_APP_DIR, `file://${repoRoot}`))
    : fileURLToPath(new URL('examples/app-playwright/', `file://${repoRoot}`))

  return new LocalClient(appDir, options.env)
}
