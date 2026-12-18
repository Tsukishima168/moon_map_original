// GA4 會把事件裡的 source／campaign 等參數當成流量來源；確認送出前已改名成 trigger_*（2026-12-18）。
import assert from 'node:assert/strict'
const { rolldown } = await import('rolldown')
const bundle = await rolldown({ input: 'lib/crossSiteTracking.ts', platform: 'browser', logLevel: 'silent', external: [/^@supabase\//] })
const code = (await bundle.generate({ format: 'esm' })).output[0].code
const sent = []
globalThis.window = { gtag: (...a) => sent.push(a), location: { href: 'https://example.test/', search: '', hostname: 'example.test', pathname: '/' }, localStorage: { getItem: () => null, setItem() {} } }
globalThis.document = { cookie: '', referrer: '' }
const mod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
mod.trackEvent('demo', { source: 'hub', medium: 'x', campaign: 'c', campaign_id: '1', term: 't', content: 'k', link_name: 'keep' })
const p = sent.at(-1)[2]
for (const k of ['source', 'medium', 'campaign', 'campaign_id', 'term', 'content']) { assert.equal(p[k], undefined, k + ' 不應送出'); assert.ok(p['trigger_' + k] !== undefined, 'trigger_' + k) }
assert.equal(p.link_name, 'keep'); assert.ok(p.site_id)
console.log('ga reserved keys: 6 traffic fields renamed to trigger_*, other params kept')
