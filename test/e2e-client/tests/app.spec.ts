import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '../client'
import type { TestClient } from '../client'

// One client for the whole file: booting a Nitro server per test would be wasteful.
let client: TestClient

beforeAll(async () => {
  client = createClient()
  await client.setup()
}, 180_000)

afterAll(async () => {
  await client?.teardown()
})

describe('app under test', () => {
  it('serves the home page as HTML', async () => {
    const res = await client.fetch('/')

    expect(res.status).toBe(200)
    expect(res.ok).toBe(true)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(res.body).toContain('<!DOCTYPE html>')
  })

  it('server-renders the heading into the markup', async () => {
    const res = await client.fetch('/')

    // SSR must deliver real content, not an empty shell for the client to fill.
    const heading = res.body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)
    expect(heading?.[1]?.trim()).toBeTruthy()
  })

  it('mounts the app inside the Nuxt root element', async () => {
    const res = await client.fetch('/')

    expect(res.body).toContain('id="__nuxt"')
    // hydration payload is required for the client to take over
    expect(res.body).toContain('__NUXT_DATA__')
  })

  it('exposes public runtime config to the browser payload', async () => {
    const res = await client.fetch('/')

    const config = res.body.match(/window\.__NUXT__\.config=(\{[\s\S]*?\})<\/script>/)
    expect(config).not.toBeNull()
    expect(config![1]).toContain('public')
  })

  it('renders the same heading text that runtime config advertises', async () => {
    const res = await client.fetch('/')

    const heading = res.body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.trim()
    const myValue = res.body.match(/myValue:"((?:[^"\\]|\\.)*)"/)?.[1]

    expect(myValue).toBeTruthy()
    expect(heading).toBe(myValue)
  })

  it('answers HEAD requests on the home page', async () => {
    const res = await client.fetch('/', { method: 'HEAD' })

    expect(res.status).toBe(200)
    expect(res.body).toBe('')
  })

  it('responds consistently across repeated requests', async () => {
    const [first, second] = await Promise.all([
      client.fetch('/'),
      client.fetch('/'),
    ])

    expect(first.status).toBe(second.status)
    expect(first.body).toBe(second.body)
  })

  it('serves build assets referenced by the rendered page', async () => {
    const res = await client.fetch('/')
    const asset = res.body.match(/(?:src|href)="(\/_nuxt\/[^"]+\.(?:m?js|css))"/)?.[1]

    // The page must reference at least one bundled asset...
    expect(asset).toBeTruthy()

    // ...and that asset must actually be downloadable.
    const assetRes = await client.fetch(asset!)
    expect(assetRes.status).toBe(200)
    expect(assetRes.body.length).toBeGreaterThan(0)
  })

  it('does not leak private runtime config into the payload', async () => {
    const res = await client.fetch('/')
    const config = res.body.match(/window\.__NUXT__\.config=(\{[\s\S]*?\})<\/script>/)?.[1] ?? ''

    // Nuxt only serialises `public` and `app` keys client-side.
    expect(config.startsWith('{public:') || config.startsWith('{app:')).toBe(true)
  })

  it('returns a rendered document for unknown routes', async () => {
    const res = await client.fetch('/this-route-does-not-exist')

    // This app has no pages/ directory, so app.vue answers every route.
    expect([200, 404]).toContain(res.status)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(res.body).toContain('id="__nuxt"')
  })
})

describe('test client contract', () => {
  it('reports a mode that matches the environment', () => {
    const expected = process.env.TEST_MODE || (process.env.TEST_BASE_URL ? 'remote' : 'local')
    expect(client.mode).toBe(expected)
  })

  it('exposes a usable base URL after setup', () => {
    expect(() => new URL(client.baseUrl)).not.toThrow()
    expect(client.baseUrl).toMatch(/^https?:\/\//)
  })

  it('resolves request paths relative to the base URL', async () => {
    // Both spellings must hit the same route.
    const withSlash = await client.fetch('/')
    const bare = await client.fetch('')

    expect(bare.status).toBe(withSlash.status)
  })
})
