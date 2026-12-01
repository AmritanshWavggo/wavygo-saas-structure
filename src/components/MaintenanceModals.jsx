import { useEffect, useState } from 'react'
import { AlertCircle, Check, CreditCard, Loader2, Wrench, X } from 'lucide-react'
import { maintenanceService } from '../services/maintenanceService.js'

const MAINTENANCE_TYPES = [
  'Damage Repair',
  'Scheduled servicing',
  'Brake inspection',
  'Tyre replacement',
  'Oil change',
  'Battery / Electrical',
  'Engine / Clutch repair',
  'Body & Paint',
  'Cleaning & Detailing',
  'Other',
]

function todayIso() {
  const now = new Date()
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
  return now.toISOString().slice(0, 10)
}

function currency(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

function parseError(err, fallback) {
  return err?.response?.data?.detail || err?.data?.detail || err?.message || fallback
}

/**
 * Shared form modal to send a vehicle to Maintenance (from Vehicles page or Maintenance page).
 */
export function CreateMaintenanceModal({
  isOpen,
  initialVehicle = null,
  vehicles = [],
  onClose,
  onSuccess,
}) {
  const [selectedVehicleKey, setSelectedVehicleKey] = useState('')
  const [maintenanceType, setMaintenanceType] = useState('Damage Repair')
  const [customType, setCustomType] = useState('')
  const [damageDetails, setDamageDetails] = useState('')
  const [mechanicName, setMechanicName] = useState('')
  const [startDate, setStartDate] = useState(todayIso())
  const [expectedDate, setExpectedDate] = useState(todayIso())
  const [cost, setCost] = useState('')
  const [workStatus, setWorkStatus] = useState('Ongoing')
  const [paymentStatus, setPaymentStatus] = useState('Pending')
  const [paidAmount, setPaidAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('UPI')
  const [paymentReference, setPaymentReference] = useState('')
  const [notes, setNotes] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    const today = todayIso()
    setSelectedVehicleKey(initialVehicle?.id || '')
    setMaintenanceType('Damage Repair')
    setCustomType('')
    setDamageDetails('')
    setMechanicName('')
    setStartDate(today)
    setExpectedDate(today)
    setCost('')
    setWorkStatus('Ongoing')
    setPaymentStatus('Pending')
    setPaidAmount('')
    setPaymentMethod('UPI')
    setPaymentReference('')
    setNotes('')
    setError('')
  }, [isOpen, initialVehicle?.id])

  if (!isOpen) return null

  const activeVehicle =
    initialVehicle ||
    vehicles.find((v) => v.id === selectedVehicleKey || v.name === selectedVehicleKey) ||
    null

  const resolvedType =
    maintenanceType === 'Other' ? customType.trim() || 'Other Maintenance' : maintenanceType

  function handlePaymentStatusChange(nextStatus) {
    setPaymentStatus(nextStatus)
    if (nextStatus === 'Paid') {
      setPaidAmount(cost || '')
    } else if (nextStatus === 'Pending') {
      setPaidAmount('')
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    if (!activeVehicle) {
      setError('Please select a vehicle to send to maintenance.')
      return
    }
    if (!startDate) {
      setError('Start date is required.')
      return
    }
    if (expectedDate && expectedDate < startDate) {
      setError('Expected completion date cannot be earlier than start date.')
      return
    }
    if (!damageDetails.trim()) {
      setError('Please enter issue, damage, or inspection details.')
      return
    }

    const numericCost = cost === '' ? 0 : Math.round((Number(cost) + Number.EPSILON) * 100) / 100
    if (Number.isNaN(numericCost) || numericCost < 0) {
      setError('Please enter a valid non-negative estimated or actual cost.')
      return
    }

    let numericPaid = 0
    if (paymentStatus === 'Paid') {
      numericPaid = numericCost
    } else if (paymentStatus === 'Partially Paid') {
      numericPaid = Math.round((Number(paidAmount || 0) + Number.EPSILON) * 100) / 100
      if (Number.isNaN(numericPaid) || numericPaid <= 0) {
        setError('Enter the partial amount paid so far.')
        return
      }
      if (numericCost > 0 && numericPaid > numericCost + 0.005) {
        setError('Paid amount cannot exceed total maintenance cost.')
        return
      }
    }

    setIsSubmitting(true)
    try {
      const payload = {
        vehicle_id: activeVehicle.id,
        vehicle: activeVehicle.name || activeVehicle.makeModel,
        registration: activeVehicle.registration || activeVehicle.registrationNumber || undefined,
        type: resolvedType,
        damage_details: damageDetails.trim(),
        issue: damageDetails.trim(),
        start: startDate,
        expected: expectedDate || startDate,
        cost: numericCost,
        paid_amount: numericPaid,
        payment: paymentStatus,
        payment_method: paymentStatus !== 'Pending' ? paymentMethod : undefined,
        payment_reference: paymentStatus !== 'Pending' && paymentReference.trim() ? paymentReference.trim() : undefined,
        status: workStatus,
        mechanic_name: mechanicName.trim() || undefined,
        notes: notes.trim() || undefined,
      }
      const created = await maintenanceService.createMaintenance(payload)
      if (onSuccess) await onSuccess(created)
      onClose()
    } catch (err) {
      setError(parseError(err, 'Unable to send vehicle to maintenance.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Send vehicle to maintenance"
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-700">
              <Wrench size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Send Vehicle to Maintenance
              </h2>
              <p className="text-xs text-slate-500">
                Log inspection findings, workshop details, and repair cost
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close"
            className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={17} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {initialVehicle ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">{initialVehicle.name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {initialVehicle.registration || 'No plate'} · {initialVehicle.id}
                </p>
              </div>
              <span className="rounded-full bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-700 ring-1 ring-purple-600/15">
                Current: {initialVehicle.availability || 'Under Review'}
              </span>
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Select Vehicle <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={selectedVehicleKey}
                onChange={(e) => setSelectedVehicleKey(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              >
                <option value="">Choose vehicle from fleet</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.registration || v.id}) — {v.availability || 'Available'}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Maintenance Type <span className="text-rose-500">*</span>
              </label>
              <select
                value={maintenanceType}
                onChange={(e) => setMaintenanceType(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              >
                {MAINTENANCE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            {maintenanceType === 'Other' ? (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Specify Maintenance Type <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={customType}
                  onChange={(e) => setCustomType(e.target.value)}
                  placeholder="e.g. Chain sprocket replacement"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Workshop / Mechanic Name
                </label>
                <input
                  type="text"
                  value={mechanicName}
                  onChange={(e) => setMechanicName(e.target.value)}
                  placeholder="e.g. Sharma Auto Works"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            )}

            {maintenanceType === 'Other' && (
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Workshop / Mechanic Name
                </label>
                <input
                  type="text"
                  value={mechanicName}
                  onChange={(e) => setMechanicName(e.target.value)}
                  placeholder="e.g. Sharma Auto Works"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Issue / Inspection & Damage Details <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={damageDetails}
              onChange={(e) => setDamageDetails(e.target.value)}
              placeholder="Describe defects, damage found during review, or servicing tasks required..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
          </div>

          <div className="grid gap-3.5 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Start Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Expected Completion
              </label>
              <input
                type="date"
                min={startDate || undefined}
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Work Status
              </label>
              <select
                value={workStatus}
                onChange={(e) => setWorkStatus(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              >
                <option value="Ongoing">Ongoing (In Workshop)</option>
                <option value="Pending">Pending (Scheduled)</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Cost & Payment Tracking (Synced with Finance)
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Estimated / Repair Cost (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={cost}
                  onChange={(e) => {
                    setCost(e.target.value)
                    if (paymentStatus === 'Paid') setPaidAmount(e.target.value)
                  }}
                  placeholder="0"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Payment Status
                </label>
                <select
                  value={paymentStatus}
                  onChange={(e) => handlePaymentStatusChange(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                >
                  <option value="Pending">Pending (Pay later)</option>
                  <option value="Partially Paid">Partially Paid</option>
                  <option value="Paid">Paid (Full settlement)</option>
                </select>
              </div>
            </div>

            {paymentStatus !== 'Pending' && (
              <div className="grid gap-3 sm:grid-cols-3 pt-1">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Amount Paid (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder={cost || '0'}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-500"
                  >
                    <option value="UPI">UPI</option>
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Invoice / UTR Ref
                  </label>
                  <input
                    type="text"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="Optional ref"
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Additional Notes (optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Spare parts ordered, check odometer before release"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-900 disabled:opacity-60"
            >
              {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Wrench size={14} />}
              {isSubmitting ? 'Saving...' : 'Move to Maintenance'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

/**
 * Modal to record partial/full payment for a maintenance job & sync Finance.
 */
export function MaintenancePaymentModal({ record, onClose, onSuccess }) {
  const initialCost = Number(record?.cost || 0)
  const alreadyPaid = Number(
    record?.paid_amount != null
      ? record.paid_amount
      : record?.payment === 'Paid'
        ? initialCost
        : 0,
  )

  const [finalCost, setFinalCost] = useState(initialCost > 0 ? String(initialCost) : '')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('UPI')
  const [paymentDate, setPaymentDate] = useState(todayIso())
  const [reference, setReference] = useState('')
  const [mechanicName, setMechanicName] = useState(record?.mechanic_name || '')
  const [notes, setNotes] = useState('')
  const [markCompleted, setMarkCompleted] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!record) return
    const total = Number(record.cost || 0)
    const paid = Number(
      record.paid_amount != null
        ? record.paid_amount
        : record.payment === 'Paid'
          ? total
          : 0,
    )
    const rem = Math.max(0, Math.round((total - paid + Number.EPSILON) * 100) / 100)
    setFinalCost(total > 0 ? String(total) : '')
    setAmount(rem > 0 ? String(rem) : '')
    setMethod(record.payment_method || 'UPI')
    setPaymentDate(todayIso())
    setReference('')
    setMechanicName(record.mechanic_name || '')
    setNotes('')
    setMarkCompleted(false)
    setError('')
  }, [record?.id])

  if (!record) return null

  const numericFinalCost = finalCost === '' ? 0 : Math.round((Number(finalCost) + Number.EPSILON) * 100) / 100
  const remaining = Math.max(0, Math.round((numericFinalCost - alreadyPaid + Number.EPSILON) * 100) / 100)

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    const payNum = Math.round((Number(amount) + Number.EPSILON) * 100) / 100
    if (Number.isNaN(payNum) || payNum <= 0) {
      setError('Please enter a valid positive payment amount.')
      return
    }

    const effectiveTotal = finalCost === '' ? Math.round((alreadyPaid + payNum + Number.EPSILON) * 100) / 100 : numericFinalCost
    if (effectiveTotal > 0 && alreadyPaid + payNum > effectiveTotal + 0.005) {
      setError(
        `Payment (${currency(payNum)}) + already paid (${currency(alreadyPaid)}) exceeds Total Cost (${currency(effectiveTotal)}). Update Total Cost above if bill increased.`,
      )
      return
    }

    setIsSubmitting(true)
    try {
      const updated = await maintenanceService.recordPayment(record.id, {
        amount: payNum,
        final_cost: effectiveTotal,
        method,
        payment_date: paymentDate || todayIso(),
        reference: reference.trim() || undefined,
        mechanic_name: mechanicName.trim() || undefined,
        notes: notes.trim() || undefined,
        mark_completed: Boolean(markCompleted && record.status !== 'Completed'),
      })
      if (onSuccess) await onSuccess(updated)
      onClose()
    } catch (err) {
      setError(parseError(err, 'Failed to record maintenance payment.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Record maintenance payment"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
      >
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <CreditCard size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Record Maintenance Payment</h2>
              <p className="text-xs text-slate-500">
                {record.id} · {record.vehicle} {record.registration ? `(${record.registration})` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close"
            className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X size={17} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="grid grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3.5 text-center border border-slate-100">
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Total Cost</span>
              <span className="mt-0.5 block text-sm font-semibold text-slate-900">{currency(numericFinalCost)}</span>
            </div>
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Paid</span>
              <span className="mt-0.5 block text-sm font-semibold text-emerald-700">{currency(alreadyPaid)}</span>
            </div>
            <div>
              <span className="block text-[11px] font-medium uppercase text-slate-500">Balance Due</span>
              <span className="mt-0.5 block text-sm font-semibold text-amber-700">{currency(remaining)}</span>
            </div>
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Total Repair Bill / Cost (₹)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={finalCost}
                onChange={(e) => setFinalCost(e.target.value)}
                placeholder="Actual total bill"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Amount to Pay (₹) <span className="text-rose-500">*</span>
                </label>
                {remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmount(String(remaining))}
                    className="text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    Pay full ({currency(remaining)})
                  </button>
                )}
              </div>
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Enter amount"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Payment Method <span className="text-rose-500">*</span>
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Card">Card</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Payment Date
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Workshop / Mechanic Payee
              </label>
              <input
                type="text"
                value={mechanicName}
                onChange={(e) => setMechanicName(e.target.value)}
                placeholder="e.g. Sharma Auto Works"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Invoice / UTR Reference
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. INV-204 or UTR #"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Payment Notes (optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Settled final service invoice"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
            />
          </div>

          {record.status !== 'Completed' && (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-900">
              <input
                type="checkbox"
                checked={markCompleted}
                onChange={(e) => setMarkCompleted(e.target.checked)}
                className="size-4 accent-emerald-700"
              />
              <span className="font-medium">
                Also mark maintenance job as <strong>Completed</strong> and set vehicle to <strong>Available</strong>
              </span>
            </label>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              {isSubmitting ? 'Recording...' : 'Record Payment'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

/**
 * Modal to update maintenance work status, release vehicle status, and edit workshop details.
 */
export function UpdateMaintenanceModal({ record, onClose, onSuccess }) {
  const [workStatus, setWorkStatus] = useState(record?.status || 'Ongoing')
  const [vehicleAvailability, setVehicleAvailability] = useState('Available')
  const [type, setType] = useState(record?.type || 'Damage Repair')
  const [damageDetails, setDamageDetails] = useState(record?.damage_details || record?.issue || '')
  const [mechanicName, setMechanicName] = useState(record?.mechanic_name || '')
  const [expected, setExpected] = useState(record?.expected || '')
  const [cost, setCost] = useState(record?.cost != null ? String(record.cost) : '0')
  const [notes, setNotes] = useState(record?.notes || '')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!record) return
    setWorkStatus(record.status || 'Ongoing')
    setVehicleAvailability('Available')
    setType(record.type || 'Damage Repair')
    setDamageDetails(record.damage_details || record.issue || '')
    setMechanicName(record.mechanic_name || '')
    setExpected(record.expected || '')
    setCost(record.cost != null ? String(record.cost) : '0')
    setNotes(record.notes || '')
    setError('')
  }, [record?.id])

  if (!record) return null

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    const numericCost = cost === '' ? 0 : Math.round((Number(cost) + Number.EPSILON) * 100) / 100
    if (Number.isNaN(numericCost) || numericCost < 0) {
      setError('Please enter a valid non-negative cost.')
      return
    }

    setIsSubmitting(true)
    try {
      const updates = {
        status: workStatus,
        type: type.trim() || record.type,
        damage_details: damageDetails.trim() || undefined,
        issue: damageDetails.trim() || undefined,
        mechanic_name: mechanicName.trim() || undefined,
        expected: expected.trim() || undefined,
        cost: numericCost,
        notes: notes.trim() || undefined,
        ...(workStatus === 'Completed' ? { vehicle_availability: vehicleAvailability } : {}),
      }
      const updated = await maintenanceService.updateMaintenance(record.id, updates)
      if (onSuccess) await onSuccess(updated)
      onClose()
    } catch (err) {
      setError(parseError(err, 'Failed to update maintenance job.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Update maintenance status"
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Update Maintenance Status & Details</h2>
            <p className="text-xs text-slate-500">
              {record.id} · {record.vehicle} {record.registration ? `(${record.registration})` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close"
            className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X size={17} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-6">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Work Status
              </label>
              <select
                value={workStatus}
                onChange={(e) => setWorkStatus(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              >
                <option value="Pending">Pending</option>
                <option value="Ongoing">Ongoing</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>

            {workStatus === 'Completed' ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Set Vehicle Status To
                </label>
                <select
                  value={vehicleAvailability}
                  onChange={(e) => setVehicleAvailability(e.target.value)}
                  className="h-10 w-full rounded-xl border border-emerald-300 bg-emerald-50/40 px-3 text-sm font-medium text-emerald-900 outline-none focus:border-emerald-500"
                >
                  <option value="Available">Available (Ready to rent)</option>
                  <option value="Under Review">Under Review (Final check)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Expected Completion
                </label>
                <input
                  type="date"
                  value={expected}
                  onChange={(e) => setExpected(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
                />
              </div>
            )}
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Maintenance Type
              </label>
              <input
                type="text"
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Total Repair Cost (₹)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Workshop / Mechanic Name
            </label>
            <input
              type="text"
              value={mechanicName}
              onChange={(e) => setMechanicName(e.target.value)}
              placeholder="e.g. Sharma Auto Works"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Issue / Damage Details
            </label>
            <textarea
              rows={2}
              value={damageDetails}
              onChange={(e) => setDamageDetails(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Workshop / Completion Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Replaced brake pads and tested on road"
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
            >
              {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              {isSubmitting ? 'Updating...' : 'Save Status Update'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
