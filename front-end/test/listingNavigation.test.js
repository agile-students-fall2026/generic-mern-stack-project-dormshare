import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browseReturnPath, itemReturnPath, listingDateDraft, listingDetailsPath } from '../src/pages/browse/listingNavigation.js'

test('item return URLs keep valid dates and public discovery filters across account and reputation detours', () => {
  const path = listingDetailsPath(42, { startDate: '2099-01-10', endDate: '2099-01-12', browseFrom: '/browse?search=desk+lamp&category=Study+supplies&sort=price-asc' })
  assert.equal(itemReturnPath(path), path)
  const url = new URL(path, 'https://dormshare.invalid')
  assert.deepEqual(listingDateDraft(url.search), { startDate: '2099-01-10', endDate: '2099-01-12' })
  assert.equal(url.searchParams.get('browseFrom'), '/browse?search=desk+lamp&category=Study+supplies&sort=price-asc')
})

test('untrusted return context cannot open another origin, private route or malformed item route', () => {
  for (const path of ['//example.test/browse/1', 'https://example.test/browse/1', '/\\example.test/browse/1', '/inbox?conversation=1', '/listings/1/request', '/browse/0', '/browse/01', '/browse/9007199254740992', '/browse/1/extra', '/browse/1\n']) {
    assert.equal(itemReturnPath(path), null, path)
  }
  assert.equal(browseReturnPath('/inbox?search=lamp'), null)
  assert.equal(browseReturnPath('//example.test/browse'), null)
})

test('return URLs strip unrelated data and reject impossible dates while preserving partial date drafts', () => {
  assert.equal(itemReturnPath('/browse/1?start=2099-02-30&end=2099-03-02&email=private%40example.test&browseFrom=%2Fbrowse%3Fsearch%3Dlamp%26token%3Dprivate#private'), '/browse/1?end=2099-03-02&browseFrom=%2Fbrowse%3Fsearch%3Dlamp')
  assert.deepEqual(listingDateDraft('?start=2099-01-10&end=not-a-date'), { startDate: '2099-01-10', endDate: '' })
  assert.equal(browseReturnPath('/browse?category=invalid&sort=invalid&email=private'), '/browse')
  assert.equal(new URL(browseReturnPath(`/browse?search=${'a'.repeat(250)}`), 'https://dormshare.invalid').searchParams.get('search').length, 200)
  const longSearchPath = listingDetailsPath(1, { startDate: '2099-01-10', browseFrom: `/browse?search=${encodeURIComponent('界'.repeat(200))}` })
  assert.equal(itemReturnPath(longSearchPath), longSearchPath)
  assert.equal(new URL(longSearchPath, 'https://dormshare.invalid').searchParams.get('start'), '2099-01-10')
  assert.ok(longSearchPath.length <= 2000)
})
