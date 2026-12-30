import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { todayISO } from '../../services/bookings'
import { postItemRequest } from '../../services/itemRequests'
import './requests.css'
import '../../styles/messages.css'

const emptyForm = {
  itemName: '',
  neededBy: '',
  neededUntil: '',
  approximateArea: '',
  targetPrice: '',
  details: '',
}

// One form for items members could not find in Browse.
function CreateItemRequest() {
  const navigate = useNavigate()
  const [form, setForm] = useState(emptyForm)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)

  const handleChange = (e) => {
    const { name, value } = e.target
    setForm({ ...form, [name]: value })
    setErrors((previous) => ({ ...previous, [name]: undefined, form: undefined }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const fields = e.currentTarget.elements
    setSaving(true)
    try {
      const result = await postItemRequest(form)
      if (result.errors) {
        flushSync(() => {
          setErrors(result.errors)
          setSaving(false)
        })
        fields[Object.keys(result.errors)[0]]?.focus()
        return
      }
      navigate(`/requests?request=${encodeURIComponent(result.request.id)}`, { replace: true, state: { requestPosted: true } })
    } catch (error) {
      setErrors({ form: `Could not post your request. ${error.message}` })
      setSaving(false)
    }
  }

  return (
    <main className="ds-page ds-messages">
      <Link to="/requests-board" className="ds-text-link">All requests</Link>
      <h1 className="ds-heading">Post a request</h1>
      <p>Cannot find what you need? Ask the community. Members can message you or offer an item.</p>
      <p>Looking for something already listed? <Link to="/browse" className="ds-text-link">Browse available items</Link></p>

      <form className="ds-message-form ds-message-surface" onSubmit={handleSubmit} aria-busy={saving} noValidate>
        <label>
            <span id="request-create-itemName-label">What do you need?</span>
            <input maxLength={100} required name="itemName" id="request-create-itemName" aria-labelledby="request-create-itemName-label" aria-invalid={Boolean(errors.itemName) || undefined} aria-describedby={errors.itemName ? 'request-create-itemName-error' : undefined} value={form.itemName} onChange={handleChange}
            placeholder="Portable projector" className="ds-field" />
          {errors.itemName && <span className="ds-message-error" id="request-create-itemName-error" role="alert">{errors.itemName}</span>}
        </label>

        <div className="request-dates">
          <label>
            <span id="request-create-neededBy-label">Needed from</span>
            <input required type="date" name="neededBy" id="request-create-neededBy" aria-labelledby="request-create-neededBy-label" aria-invalid={Boolean(errors.neededBy) || undefined} aria-describedby={errors.neededBy ? 'request-create-neededBy-error' : undefined} min={todayISO()} value={form.neededBy}
              onChange={handleChange} className="ds-field" />
            {errors.neededBy && <span className="ds-message-error" id="request-create-neededBy-error" role="alert">{errors.neededBy}</span>}
          </label>
          <label>
            <span id="request-create-neededUntil-label">Needed until</span>
            <input required type="date" name="neededUntil" id="request-create-neededUntil" aria-labelledby="request-create-neededUntil-label" aria-invalid={Boolean(errors.neededUntil) || undefined} aria-describedby={errors.neededUntil ? 'request-create-neededUntil-error' : undefined} min={form.neededBy || todayISO()} value={form.neededUntil}
              onChange={handleChange} className="ds-field" />
            {errors.neededUntil && <span className="ds-message-error" id="request-create-neededUntil-error" role="alert">{errors.neededUntil}</span>}
          </label>
        </div>

        <p className="ds-message-meta">Choose a return date after the start date. Add any timing needs in the details.</p>

        <label>
            <span id="request-create-approximateArea-label">Approximate area</span>
            <input maxLength={100} required name="approximateArea" id="request-create-approximateArea" aria-labelledby="request-create-approximateArea-label" aria-invalid={Boolean(errors.approximateArea) || undefined} aria-describedby={`request-area-hint${errors.approximateArea ? ' request-create-approximateArea-error' : ''}`} value={form.approximateArea} onChange={handleChange}
            placeholder="Near Third North" className="ds-field" />
          <span id="request-area-hint" className="ds-message-meta">Use a neighborhood or landmark. Keep your exact address private.</span>
          {errors.approximateArea && <span className="ds-message-error" id="request-create-approximateArea-error" role="alert">{errors.approximateArea}</span>}
        </label>

        <label>
            <span id="request-create-targetPrice-label">Total budget in dollars (optional)</span>
            <span className="request-money">
            <input type="number" name="targetPrice" id="request-create-targetPrice" aria-labelledby="request-create-targetPrice-label" aria-invalid={Boolean(errors.targetPrice) || undefined} aria-describedby={`request-budget-hint${errors.targetPrice ? ' request-create-targetPrice-error' : ''}`} min="0" step="0.01" value={form.targetPrice}
              onChange={handleChange} placeholder="18.00" className="ds-field" />
          </span>
          <span id="request-budget-hint" className="ds-message-meta">For the whole request. Enter 0 to ask to borrow for free.</span>
          {errors.targetPrice && <span className="ds-message-error" id="request-create-targetPrice-error" role="alert">{errors.targetPrice}</span>}
        </label>

        <label>
            <span id="request-create-details-label">Additional details (optional)</span>
            <textarea maxLength={1000} className="ds-field" name="details" id="request-create-details" aria-labelledby="request-create-details-label" aria-invalid={Boolean(errors.details) || undefined} aria-describedby={errors.details ? 'request-create-details-error' : undefined} rows="3" value={form.details} onChange={handleChange}
            placeholder="For a small indoor event" />
          {errors.details && <span className="ds-message-error" id="request-create-details-error" role="alert">{errors.details}</span>}
        </label>

        {errors.form && <p className="ds-feedback ds-feedback--error" role="alert">{errors.form}</p>}

        <div className="ds-message-actions">
          <Link to="/requests-board" className="ds-button ds-button--secondary">Cancel</Link>
          <button type="submit" className="ds-button ds-button--primary" disabled={saving}>
            {saving ? 'Posting...' : 'Post request'}
          </button>
        </div>
      </form>
    </main>
  )
}

export default CreateItemRequest
