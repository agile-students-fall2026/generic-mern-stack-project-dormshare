import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateListingForm } from '../src/pages/listings/listingForm.js'

const valid = {
  title: 'Desk lamp', category: 'Study supplies', description: 'Adjustable lamp.',
  price: '5.50', rentalTerms: 'Return clean.',
}

test('identifies each blank or spaces-only listing field', () => {
  for (const field of Object.keys(valid)) {
    for (const value of ['', '   ']) {
      // Category selection is an existing truthiness check, unlike trimmed text.
      if (field === 'category' && value === '   ') continue
      const errors = validateListingForm({ ...valid, [field]: value })
      assert.deepEqual(Object.keys(errors), [field])
      assert.equal(typeof errors[field], 'string')
      assert.ok(errors[field].length > 0)
    }
  }
})

test('rejects negative, nonnumeric, and nonfinite listing prices', () => {
  for (const price of ['-1', 'NaN', 'Infinity', '1e309', 'not a price']) {
    assert.deepEqual(Object.keys(validateListingForm({ ...valid, price })), ['price'])
  }
})

test('keeps free and decimal listings valid without changing form values', () => {
  for (const price of ['0', '0.00', '5.50']) {
    const form = { ...valid, title: ' Desk lamp ', price }
    const before = structuredClone(form)
    assert.deepEqual(validateListingForm(form), {})
    assert.deepEqual(form, before)
  }
})

test('photo checks accept JPEG, PNG and WebP up to 5 MB and explain anything else', async () => {
  const { validatePhotoFile, maxPhotoBytes } = await import('../src/pages/listings/listingForm.js')
  assert.equal(validatePhotoFile(null), '')
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(validatePhotoFile({ type, size: 1000 }), '')
  }
  assert.equal(validatePhotoFile({ type: 'image/webp', size: maxPhotoBytes }), '')
  assert.match(validatePhotoFile({ type: 'image/webp', size: maxPhotoBytes + 1 }), /5 MB/)
  assert.match(validatePhotoFile({ type: 'image/gif', size: 1000 }), /JPEG, PNG or WebP/)
  assert.match(validatePhotoFile({ type: 'image/svg+xml', size: 1000 }), /JPEG, PNG or WebP/)
  assert.match(validatePhotoFile({ type: 'image/jpeg', size: 0 }), /empty/)
})

test('revealing the listing form scrolls it into view and focuses the title field', async () => {
  const { revealListingForm } = await import('../src/pages/listings/listingForm.js')
  const calls = []
  const form = {
    scrollIntoView: (options) => calls.push(['scroll', options]),
    querySelector: (selector) => ({ focus: (options) => calls.push(['focus', selector, options]) }),
  }
  revealListingForm(form, () => ({ matches: false }))
  assert.deepEqual(calls, [
    ['scroll', { behavior: 'smooth', block: 'start' }],
    ['focus', 'input[name="title"]', { preventScroll: true }],
  ])
  calls.length = 0
  revealListingForm(form, () => ({ matches: true }))
  assert.equal(calls[0][1].behavior, 'auto')
  calls.length = 0
  revealListingForm(form, () => ({ matches: false }), false)
  assert.equal(calls[0][1].behavior, 'auto')
  assert.doesNotThrow(() => revealListingForm(null))
})
