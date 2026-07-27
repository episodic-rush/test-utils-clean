import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type TestClient } from './utils/client'

describe('Nuxt SSR pages', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  }, 320_000)

  afterAll(async () => {
    await client?.close()
  })

  it('GET / returns 200 with server-rendered HTML', async () => {
    const res = await client.get('/')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(typeof res.text).toBe('string')
    expect(res.text).toMatch(/<html[\s>]/i)
    expect(res.text).toMatch(/<\/html>/i)
  })

  it('GET / server-renders the index page content and document title', async () => {
    const res = await client.get('/')

    expect(res.status).toBe(200)
    // Content is present in the HTML payload itself (i.e. SSR, not client-only).
    expect(res.text).toContain('Index page')
    expect(res.text).toMatch(/<title>[^<]*My App[^<]*<\/title>/)
  })

  it('GET / includes the Nuxt hydration root and payload', async () => {
    const res = await client.get('/')

    expect(res.status).toBe(200)
    expect(res.text).toMatch(/id="__nuxt"/)
    // Nuxt serialises its payload into the document for hydration.
    expect(res.text).toContain('__NUXT')
  })

  it('GET /about returns 200 and renders the about page', async () => {
    const res = await client.get('/about')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.text).toContain('About page')
  })

  it('GET /other returns 200 and renders navigation links', async () => {
    const res = await client.get('/other')

    expect(res.status).toBe(200)
    expect(res.text).toContain('Options Api')
    expect(res.text).toContain('Teleports')
    // Nuxt renders <NuxtLink> as anchors during SSR.
    expect(res.text).toMatch(/<a[^>]+href="[^"]*options-api"/)
  })

  it('GET /other/options-api server-renders options-API state, computeds and methods', async () => {
    const res = await client.get('/other/options-api')

    expect(res.status).toBe(200)
    // setup() state, data(), computed properties and methods should all render.
    expect(res.text).toContain('Hello, setup')
    expect(res.text).toContain('Hello, data1')
    expect(res.text).toContain('Hello, computed property')
    expect(res.text).toContain('Hello, method')
    expect(res.text).toMatch(/data-testid="greeting-in-setup"/)
  })

  it('GET /other/options-api exposes runtimeConfig values through SSR', async () => {
    const res = await client.get('/other/options-api')

    expect(res.status).toBe(200)
    // `runtimeConfig.public.hello` is 'world' in nuxt.config.ts.
    expect(res.text).toContain('Hello, world')
  })

  it('GET /other/teleports renders the page and the teleport target container', async () => {
    const res = await client.get('/other/teleports')

    expect(res.status).toBe(200)
    expect(res.text).toContain('Teleport')
    // Nuxt emits a dedicated <div id="teleports"> host element.
    expect(res.text).toMatch(/id="teleports"/)
  })

  it('GET /router/route renders the resolved route path via useRoute()', async () => {
    const res = await client.get('/router/route')

    expect(res.status).toBe(200)
    // Page prints the path from both vue-router and #imports useRoute().
    expect(res.text).toContain('/router/route')
    expect(res.text).toMatch(/Index page, path:/)
  })

  it('renders auto-imported and global components during SSR', async () => {
    const res = await client.get('/')

    expect(res.status).toBe(200)
    expect(res.text).toContain('This is an auto-imported component')
    expect(res.text).toContain('I am a global component')
  })
})

describe('Dynamic / catch-all routing', () => {
  let client: TestClient

  beforeAll(async () => {
    client = await createClient()
  }, 320_000)

  afterAll(async () => {
    await client?.close()
  })

  it('catch-all route renders the requested path for arbitrary URLs', async () => {
    // Unique per run so the assertion cannot pass on stale/cached content.
    const slug = `slug-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const res = await client.get(`/deep/${slug}`)

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    // pages/[...slug].vue renders $route.fullPath.
    expect(res.text).toContain(`/deep/${slug}`)
  })

  it('dynamic /other/[slug] route responds with rendered HTML', async () => {
    const slug = `item-${Date.now()}`
    const res = await client.get(`/other/${slug}`)

    expect(res.status).toBe(200)
    expect(res.text).toMatch(/id="__nuxt"/)
  })

  it('nested /about/team route resolves and returns HTML', async () => {
    const res = await client.get('/about/team')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/html/)
    expect(res.text).toMatch(/<html[\s>]/i)
  })
})
