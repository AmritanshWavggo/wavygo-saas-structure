import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useDemoData } from '../../data/DemoDataContext.jsx'
import { bookingService } from '../../services/bookingService.js'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Calendar,
  Check,
  CheckCircle2,
  CircleHelp,
  Clock,
  CreditCard,
  FileText,
  Loader2,
  MapPin,
  Phone,
  RefreshCw,
  Server,
  ShieldCheck,
  UserRound,
  UsersRound,
  Wallet,
} from 'lucide-react'

const steps = ['Select vehicle', 'Customer details', 'Rental details', 'Payment', 'Confirm']

function formatDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatTime(date) {
  const d = date || new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function getRentalDays(start, end) {
  if (!start || !end) return 1
  const [sy, sm, sd] = start.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  return Math.max(1, Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86_400_000))
}

function roundMoney(amount) {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100
}

function VehicleCardImage({ vehicle, className }) {
  const [imageError, setImageError] = useState(false)
  const imageUrl = typeof vehicle.image === 'string' ? vehicle.image.trim() : ''
  const isImageUrl = /^(https?:|data:image\/|blob:)/i.test(imageUrl)

  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden ${className}`}>
      {isImageUrl && !imageError
        ? <img src={imageUrl} alt={`${vehicle.name || 'Vehicle'} photo`} className="h-full w-full object-cover" onError={() => setImageError(true)} />
        : isImageUrl ? '🛵' : vehicle.image || '🛵'}
    </span>
  )
}

// Declared at module level on purpose. Defining it inside AddBooking() creates a new
// component type every render, which remounts the input and loses focus on each keystroke.
function BookingField({ label, name, value, onChange, error, placeholder, type = 'text', required = false, ...props }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">
        {label}{required && <span className="ml-1 text-rose-500">*</span>}
      </span>
      {/* Always a string, so the input never flips between controlled and uncontrolled. */}
      <input
        type={type}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        {...props}
        className={`h-11 w-full rounded-xl border bg-white px-3.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 ${error ? 'border-rose-300' : 'border-slate-200'}`}
      />
      {error && <span className="mt-1 block text-xs text-rose-600">{error}</span>}
    </label>
  )
}
const Field = BookingField

function AddBooking() {
  const navigate = useNavigate()
  const location = useLocation()
  const offlineMode = Boolean(location.state?.offline)
  const { vehicles, customers, bookings, addRecord, syncOfflineBookings, syncVehicles, syncCustomers, bookingInterval, intervalsOverlap } = useDemoData()
  const today = formatDate(new Date())
  const tomorrow = formatDate(new Date(Date.now() + 86_400_000))
  const currentTime = formatTime(new Date())

  const [step, setStep] = useState(0)
  const [selectedVehicleId, setSelectedVehicleId] = useState('')
  const [customerMode, setCustomerMode] = useState('existing')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const [customer, setCustomer] = useState({ name: '', phone: '', email: '', aadhaar: '', drivingLicence: '' })
  const [rental, setRental] = useState({
    startDate: today,
    endDate: tomorrow,
    pickupTime: currentTime,
    returnTime: currentTime,
    pickupLocation: '',
    addOns: false,
    discount: '0',
    notes: '',
  })
  const [payment, setPayment] = useState({
    method: 'Cash',
    deposit: false,
    paidAmount: '0',
    transactionReference: '',
  })
  const [errors, setErrors] = useState({})
  const [confirmation, setConfirmation] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiError, setApiError] = useState(null)
  const [backendStatus, setBackendStatus] = useState({ checked: false, online: false })

  const [pickupOtp, setPickupOtp] = useState('')
  const [pickupOtpSent, setPickupOtpSent] = useState(false)
  const [pickupSending, setPickupSending] = useState(false)
  const [pickupVerifying, setPickupVerifying] = useState(false)
  const [pickupOtpVerified, setPickupOtpVerified] = useState(false)
  const [pickupOtpMsg, setPickupOtpMsg] = useState({ type: '', text: '' })

  async function handleSendPickupOtp() {
    const phone = activeCustomer.phone?.trim()
    if (!phone || phone.length < 8) {
      setPickupOtpMsg({ type: 'error', text: 'Customer phone number is missing or invalid.' })
      return
    }
    setPickupSending(true)
    setPickupOtpMsg({ type: '', text: '' })
    try {
      await bookingService.sendBookingOtp({
        phone,
        purpose: 'pickup',
        customer_name: activeCustomer.name,
        vehicle_name: selectedVehicle?.name,
      })
      setPickupOtpSent(true)
      setPickupOtpMsg({ type: 'success', text: `SMS OTP sent to ${phone} for bike handover confirmation.` })
    } catch (err) {
      setPickupOtpMsg({ type: 'error', text: err?.message || 'Failed to send OTP.' })
    } finally {
      setPickupSending(false)
    }
  }

  async function handleVerifyPickupOtp() {
    if (!pickupOtp || pickupOtp.trim().length < 4) {
      setPickupOtpMsg({ type: 'error', text: 'Please enter the 6-digit OTP code.' })
      return
    }
    setPickupVerifying(true)
    setPickupOtpMsg({ type: '', text: '' })
    try {
      await bookingService.verifyBookingOtp({
        phone: activeCustomer.phone?.trim(),
        purpose: 'pickup',
        otp: pickupOtp.trim(),
      })
      setPickupOtpVerified(true)
      setPickupOtpMsg({ type: 'success', text: 'Rental handover OTP verified successfully! ✓' })
    } catch (err) {
      setPickupOtpMsg({ type: 'error', text: err?.message || 'Invalid or expired OTP code.' })
    } finally {
      setPickupVerifying(false)
    }
  }

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId)
  const selectedCustomerRecord = customers.find((item) => item.id === selectedCustomerId)
  const selectedCustomer = selectedCustomerRecord?.name || ''
  const activeCustomer = customerMode === 'existing' && selectedCustomerRecord ? selectedCustomerRecord : customer

  const rentalDays = getRentalDays(rental.startDate, rental.endDate)
  const minRequiredDays = Math.max(1, Number(selectedVehicle?.minimumDays || selectedVehicle?.minimum_days || 1))
  const dailyPrice = Number(selectedVehicle?.price || 0)
  const baseAmount = roundMoney(dailyPrice * rentalDays)
  const addOnAmount = rental.addOns ? roundMoney(500 * rentalDays) : 0
  const serviceFee = roundMoney(baseAmount * 0.05)
  const subtotal = roundMoney(baseAmount + addOnAmount + serviceFee)
  const discountAmount = roundMoney(Math.min(subtotal, Math.max(0, Number(rental.discount) || 0)))
  const depositAmount = payment.deposit ? 2000 : 0
  const totalAmount = roundMoney(subtotal - discountAmount + depositAmount)
  const initialPaid = roundMoney(Math.min(totalAmount, Math.max(0, Number(payment.paidAmount) || 0)))
  const pendingAmount = roundMoney(Math.max(0, totalAmount - initialPaid))

  const selectedStartMs = new Date(`${rental.startDate}T${rental.pickupTime || '10:00'}`).getTime()
  const selectedEndMs = new Date(`${rental.endDate}T${rental.returnTime || '10:00'}`).getTime()

  // Filter vehicles: hide any vehicle that is offline, in maintenance, or has an overlapping active booking
  const availableVehicles = (vehicles || []).filter((vehicle) => {
    if (vehicle.status === 'Offline' || vehicle.availability === 'Maintenance') {
      return false
    }

    if (Number.isFinite(selectedStartMs) && Number.isFinite(selectedEndMs) && selectedStartMs < selectedEndMs) {
      const hasConflict = (bookings || []).some((b) => {
        if (['Cancelled', 'Completed'].includes(b.status)) return false

        const linkedId = b.vehicle_details?.id || b.vehicleId || b.vehicle_id || vehicles.find((item) => item.name === b.vehicle)?.id
        const linkedName = b.vehicle_details?.name || b.vehicle

        const isSame = linkedId ? linkedId === vehicle.id : linkedName === vehicle.name
        if (!isSame) return false

        const [bStart, bEnd] = typeof bookingInterval === 'function' ? bookingInterval(b) : [NaN, NaN]
        if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) return false

        return typeof intervalsOverlap === 'function'
          ? intervalsOverlap(selectedStartMs, selectedEndMs, bStart, bEnd)
          : (selectedStartMs < bEnd && bStart < selectedEndMs)
      })

      if (hasConflict) return false
    }

    return true
  })

  function handleSelectVehicle(vehicle) {
    setSelectedVehicleId(vehicle.id)
    setErrors((current) => ({ ...current, vehicle: '' }))

    // Enforce vehicle's minimum rental days by automatically extending return date if needed
    const minDays = Math.max(1, Number(vehicle.minimumDays || vehicle.minimum_days || 1))
    const currentDays = getRentalDays(rental.startDate, rental.endDate)
    if (currentDays < minDays) {
      const [sy, sm, sd] = rental.startDate.split('-').map(Number)
      const startUtc = Date.UTC(sy, sm - 1, sd)
      const newEnd = new Date(startUtc + minDays * 86_400_000)
      setRental((curr) => ({
        ...curr,
        endDate: formatDate(newEnd),
      }))
    }
  }

  useEffect(() => {
    checkHealth()
  }, [])

  async function checkHealth() {
    try {
      const res = await bookingService.checkHealth()
      setBackendStatus({ checked: true, online: res.ok })
    } catch {
      setBackendStatus({ checked: true, online: false })
    }
  }

  function updateCustomer(field, value) {
    setCustomer((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: '' }))
  }

  function setSelectedCustomer(name) {
    setSelectedCustomerId(customers.find((item) => item.name === name)?.id || '')
  }

  function validate() {
    const nextErrors = {}
    if (step === 0) {
      if (!selectedVehicleId) {
        nextErrors.vehicle = 'Select a vehicle to continue.'
      } else if (!availableVehicles.some((v) => v.id === selectedVehicleId)) {
        nextErrors.vehicle = 'The selected vehicle is no longer available for the chosen dates and times.'
      }
    }
    if (step === 1) {
      if (customerMode === 'existing' && !selectedCustomerId) nextErrors.selectedCustomer = 'Choose a customer or add a new one.'
      if (!customer.aadhaar.trim()) {
        nextErrors.aadhaar = 'Aadhaar Number is required.'
      } else if (!/^\d{12}$/.test(customer.aadhaar.trim())) {
        nextErrors.aadhaar = 'Aadhaar Number must contain exactly 12 numeric digits.'
      }
      if (customerMode === 'new') {
        if (!customer.name.trim()) nextErrors.name = 'Enter the customer’s full name.'
        if (!/^[+()\d\s-]{8,}$/.test(customer.phone.trim())) nextErrors.phone = 'Enter a valid phone number.'
        if (customer.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim())) nextErrors.email = 'Enter a valid email address.'
      }
    }
    if (step === 2) {
      if (!rental.startDate) nextErrors.startDate = 'Select a pickup date.'
      if (!rental.endDate) nextErrors.endDate = 'Select a return date.'
      if (rental.startDate && rental.endDate && rental.endDate <= rental.startDate) {
        nextErrors.endDate = 'Return must be after pickup.'
      }
      if (selectedVehicle) {
        const minDays = Math.max(1, Number(selectedVehicle.minimumDays || selectedVehicle.minimum_days || 1))
        if (rentalDays < minDays) {
          nextErrors.endDate = `${selectedVehicle.name} requires a minimum rental period of ${minDays} days (currently: ${rentalDays} ${rentalDays === 1 ? 'day' : 'days'}).`
        }

        const startMs = new Date(`${rental.startDate}T${rental.pickupTime || '10:00'}`).getTime()
        const endMs = new Date(`${rental.endDate}T${rental.returnTime || '10:00'}`).getTime()
        const hasOverlap = (bookings || []).some((b) => {
          if (['Cancelled', 'Completed'].includes(b.status)) return false
          const linkedId = b.vehicle_details?.id || b.vehicleId || b.vehicle_id || vehicles.find((item) => item.name === b.vehicle)?.id
          const linkedName = b.vehicle_details?.name || b.vehicle
          const isSame = linkedId ? linkedId === selectedVehicle.id : linkedName === selectedVehicle.name
          if (!isSame) return false
          const [bStart, bEnd] = typeof bookingInterval === 'function' ? bookingInterval(b) : [NaN, NaN]
          return Number.isFinite(bStart) && Number.isFinite(bEnd) && (typeof intervalsOverlap === 'function' ? intervalsOverlap(startMs, endMs, bStart, bEnd) : (startMs < bEnd && bStart < endMs))
        })
        if (hasOverlap) {
          nextErrors.endDate = `Vehicle "${selectedVehicle.name}" is already booked for these dates/times. Please select another date or vehicle.`
        }
      }
      if (!rental.pickupLocation.trim()) nextErrors.pickupLocation = 'Add a pickup location.'
    }
    if (step === 3 && Number(payment.paidAmount) > 0 && payment.method !== 'Cash' && !payment.transactionReference.trim()) nextErrors.transactionReference = 'Transaction reference is required for non-Cash advances.'
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  function updateRental(field, value) {
    setRental((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: '' }))
  }

  async function makeBooking(forceLocal = false) {
    if (!pickupOtpVerified) {
      setPickupOtpMsg({
        type: 'error',
        text: 'Please verify the customer mobile number with OTP before confirming bike handover.',
      })
      return
    }

    const customerName = activeCustomer.name.trim()
    const dates = `${new Date(`${rental.startDate}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${new Date(`${rental.endDate}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`

    // Payload formatted for backend FastAPI OfflineBookingCreate schema
    const payload = {
      vehicle: {
        vehicle_id: selectedVehicle.id,
        vehicle_name: selectedVehicle.name,
        registration: selectedVehicle.registration || '',
        price_per_day: dailyPrice,
        vehicle_type: selectedVehicle.type || 'Scooter',
      },
      customer: {
        customer_id: customerMode === 'existing' && selectedCustomerId ? selectedCustomerId : undefined,
        name: customerName,
        phone: activeCustomer.phone.trim(),
        email: activeCustomer.email ? activeCustomer.email.trim() : '',
        aadhaar: customer.aadhaar.trim(),
        driving_licence: customer.drivingLicence.trim(),
      },
      rental: {
        start_date: rental.startDate,
        end_date: rental.endDate,
        pickup_time: rental.pickupTime || '10:00',
        return_time: rental.returnTime || '10:00',
        pickup_location: rental.pickupLocation.trim(),
        add_ons: Boolean(rental.addOns),
        discount: Math.max(0, Number(rental.discount) || 0),
      },
      payment: {
        method: payment.method || 'Cash',
        deposit: Boolean(payment.deposit),
        paid_amount: initialPaid,
        transaction_reference: payment.transactionReference.trim() || undefined,
      },
      notes: rental.notes?.trim() || undefined,
    }

    if (!forceLocal) {
      setIsSubmitting(true)
      setApiError(null)
      try {
        const result = await bookingService.createOfflineBooking(payload)

        // Backend created booking
        const bookingRecord = {
          id: result.id,
          customer: result.customer,
          vehicle: result.vehicle,
          dates: result.dates,
          type: result.type || 'Offline',
          status: result.status || 'Confirmed',
          paid: result.paid,
          pending: result.pending,
          base_amount: result.base_amount,
          add_on_amount: result.add_on_amount,
          service_fee: result.service_fee,
          discount_amount: result.discount_amount,
          deposit_amount: result.deposit_amount,
          total_amount: result.total_amount,
          backendSynced: true,
        }

        const custPhone = (customer.phone || activeCustomer?.phone || '').trim()
        const custEmail = (customer.email || activeCustomer?.email || '').trim()

        if (customerMode === 'new') {
          addRecord('customers', {
            id: result.customer_details?.id || `CU-${String(Date.now()).slice(-5)}`,
            name: customerName,
            phone: custPhone,
            email: custEmail,
            bookings: 1,
            active: 1,
            paid: result.paid,
            pending: result.pending,
            status: 'Verified',
            phone_verified: true,
            email_verified: Boolean(custEmail),
            backendSynced: Boolean(result.customer_details?.id && /^[0-9a-fA-F]{24}$/.test(result.customer_details.id)),
          })
        }

        if (syncOfflineBookings) await syncOfflineBookings()
        if (syncVehicles) await syncVehicles({ force: true })
        if (syncCustomers) await syncCustomers()

        setConfirmation({
          ...bookingRecord,
          vehicleName: selectedVehicle.name,
          customerName,
          startDate: rental.startDate,
          endDate: rental.endDate,
          pickupLocation: result.rental_details?.pickup_location || rental.pickupLocation.trim(),
          paymentMethod: result.payment_details?.method || payment.method,
          totalAmount: result.total_amount,
          backendSynced: true,
        })
        return
      } catch (err) {
        console.error('Backend offline booking creation error:', err)
        setApiError(err.message || 'Unable to connect to backend booking API.')
        setIsSubmitting(false)
        return
      } finally {
        setIsSubmitting(false)
      }
    }

    // Local fallback creation
    const localId = `BK-${String(Date.now()).slice(-6)}`
    const booking = {
      id: localId,
      customer: customerName,
      vehicle: selectedVehicle.name,
      dates,
      type: 'Offline',
      status: 'Confirmed',
      paid: initialPaid,
      pending: pendingAmount,
      total_amount: totalAmount,
      backendSynced: false,
    }

    if (customerMode === 'new') {
      addRecord('customers', {
        id: `CU-${String(Date.now()).slice(-5)}`,
        name: customerName,
        phone: customer.phone.trim(),
        email: customer.email.trim(),
        bookings: 1,
        active: 1,
        paid: initialPaid,
        pending: pendingAmount,
        status: 'Verified',
      })
    }
    addRecord('bookings', booking)
    setConfirmation({
      ...booking,
      customerName,
      vehicleName: selectedVehicle.name,
      startDate: rental.startDate,
      endDate: rental.endDate,
      pickupLocation: rental.pickupLocation.trim(),
      paymentMethod: payment.method,
      totalAmount,
      backendSynced: false,
    })
  }

  if (confirmation) {
    return (
      <section className="mx-auto max-w-2xl pb-10 text-slate-800">
        <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_12px_45px_rgba(15,23,42,0.06)]">
          <div className="bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-emerald-100 via-emerald-50 to-white px-6 pb-7 pt-10 text-center sm:px-10">
            <span className="mx-auto grid size-16 place-items-center rounded-full bg-white text-emerald-700 shadow-sm"><CheckCircle2 size={34} /></span>
            <div className="mt-4 flex items-center justify-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${confirmation.backendSynced ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-600/20' : 'bg-amber-100 text-amber-800'}`}>
                <Server size={13} />
                {confirmation.backendSynced ? 'Synced with Backend API & Database' : 'Saved locally in workspace'}
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">Offline Booking Confirmed</h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">
              Booking <span className="font-semibold text-slate-800">{confirmation.id}</span> has been successfully recorded in the system.
            </p>
          </div>

          <div className="mx-5 mb-5 space-y-4 rounded-2xl border border-slate-100 bg-slate-50/60 p-4 sm:mx-8 sm:p-5">
            <div className="flex items-center gap-3">
              <VehicleCardImage vehicle={selectedVehicle} className="size-11 rounded-xl bg-emerald-100 text-2xl" />
              <div>
                <p className="text-sm font-semibold text-slate-900">{confirmation.vehicleName}</p>
                <p className="mt-1 text-xs text-slate-500">{selectedVehicle?.registration || selectedVehicle?.id}</p>
              </div>
              <span className="ml-auto rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Active · Offline</span>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 text-sm">
              <div>
                <p className="text-xs text-slate-400">Customer</p>
                <p className="mt-1 font-semibold text-slate-800">{confirmation.customerName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Rental dates</p>
                <p className="mt-1 font-semibold text-slate-800">{confirmation.startDate} – {confirmation.endDate}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Pickup location</p>
                <p className="mt-1 font-semibold text-slate-800">{confirmation.pickupLocation}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Payment method</p>
                <p className="mt-1 font-semibold text-slate-800">{confirmation.paymentMethod}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Collected at counter</p>
                <p className="mt-1 font-semibold text-emerald-700">₹{(confirmation.paid || 0).toLocaleString('en-IN')}</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Outstanding balance</p>
                <p className="mt-1 font-semibold text-amber-700">₹{(confirmation.pending || 0).toLocaleString('en-IN')}</p>
              </div>
              <div className="col-span-2 flex items-center justify-between border-t border-slate-200 pt-3">
                <span className="font-semibold text-slate-700">Total rental amount</span>
                <span className="text-lg font-semibold text-slate-900">₹{confirmation.totalAmount.toLocaleString('en-IN')}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-slate-100 p-5 sm:flex-row sm:justify-end sm:px-8">
            <button type="button" onClick={() => navigate('/app/bookings')} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              View all bookings
            </button>
            <button type="button" onClick={() => navigate('/app/vehicles')} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white hover:bg-emerald-900">
              View fleet <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="mx-auto max-w-5xl space-y-5 pb-8 text-slate-800">
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => navigate('/app/bookings')} className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 transition hover:text-emerald-800">
          <ArrowLeft size={16} /> Back to bookings
        </button>

        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${backendStatus.online ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
            <span className={`size-1.5 rounded-full ${backendStatus.online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <Server size={12} />
            {backendStatus.online ? 'Backend Connected' : 'Backend Offline'}
          </span>
          <button type="button" onClick={checkHealth} title="Refresh connection status" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Offline Counter & Booking Desk</p>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
            {offlineMode ? 'Create an offline booking' : 'Add a booking'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Direct walk-in counter booking and instant rental confirmation.
          </p>
        </div>
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
          <ShieldCheck size={14} /> Walk-in booking desk
        </span>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-5 shadow-[0_4px_22px_rgba(15,23,42,0.035)] sm:px-7">
          <div className="mb-6 grid grid-cols-5 gap-1.5 sm:gap-3">
            {steps.map((label, index) => (
              <div key={label} className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  {index < step ? (
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-700 text-white"><Check size={14} /></span>
                  ) : (
                    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${index === step ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-500'}`}>{index + 1}</span>
                  )}
                  <span className={`hidden truncate text-[11px] font-semibold md:block ${index === step ? 'text-slate-900' : 'text-slate-400'}`}>{label}</span>
                </div>
                <div className={`mt-2 h-1 rounded-full ${index <= step ? 'bg-emerald-600' : 'bg-slate-100'}`} />
                <span className={`mt-1.5 block truncate text-[9px] font-medium sm:text-[10px] md:hidden ${index === step ? 'text-slate-700' : 'text-slate-400'}`}>{label}</span>
              </div>
            ))}
          </div>

          {step === 0 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Select a vehicle & rental schedule</h2>
                <p className="mt-1 text-sm text-slate-500">Choose rental dates and pick an available vehicle. Booked vehicles for this timeframe are hidden automatically.</p>
              </div>

              {/* Rental Schedule Bar */}
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                  <Calendar size={15} className="text-emerald-700" />
                  <span>Rental Schedule (Pickup & Return)</span>
                  <span className="ml-auto rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                    {rentalDays} {rentalDays === 1 ? 'day' : 'days'}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-4">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pickup Date</label>
                    <input
                      type="date"
                      min={today}
                      value={rental.startDate}
                      onChange={(e) => updateRental('startDate', e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-slate-600">Pickup Time</label>
                      <button
                        type="button"
                        onClick={() => updateRental('pickupTime', formatTime(new Date()))}
                        className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                        title="Set to current time"
                      >
                        Now
                      </button>
                    </div>
                    <input
                      type="time"
                      value={rental.pickupTime}
                      onChange={(e) => updateRental('pickupTime', e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Return Date</label>
                    <input
                      type="date"
                      min={rental.startDate || today}
                      value={rental.endDate}
                      onChange={(e) => updateRental('endDate', e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-semibold text-slate-600">Return Time</label>
                      <button
                        type="button"
                        onClick={() => updateRental('returnTime', rental.pickupTime)}
                        className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                        title="Match pickup time"
                      >
                        Match Pickup
                      </button>
                    </div>
                    <input
                      type="time"
                      value={rental.returnTime}
                      onChange={(e) => updateRental('returnTime', e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-100 pt-2 text-[11px] text-emerald-800">
                  <span>
                    Showing <strong className="font-semibold text-emerald-950">{availableVehicles.length}</strong> available vehicles for this window.
                  </span>
                  <span className="text-emerald-700 font-medium">
                    ✓ Overlapping booked vehicles are excluded
                  </span>
                </div>
              </div>

              {errors.vehicle && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{errors.vehicle}</p>}

              {availableVehicles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/60 p-8 text-center space-y-3">
                  <div className="mx-auto grid size-12 place-items-center rounded-full bg-amber-100 text-amber-700">
                    <AlertTriangle size={24} />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">No vehicles available for these dates</h3>
                  <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-600">
                    All vehicles in your fleet are either already booked for this time interval ({rental.startDate} {rental.pickupTime} – {rental.endDate} {rental.returnTime}) or currently set to Offline / Maintenance.
                  </p>
                  <p className="text-xs font-semibold text-amber-800">
                    Please adjust the pickup or return dates and times above to see available fleet units.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {availableVehicles.map((vehicle) => {
                    const minDays = Math.max(1, Number(vehicle.minimumDays || vehicle.minimum_days || 1))
                    const minPackageAmt = Number(vehicle.price) * minDays

                    return (
                      <button
                        type="button"
                        key={vehicle.id}
                        onClick={() => handleSelectVehicle(vehicle)}
                        className={`relative rounded-2xl border p-4 text-left transition ${selectedVehicleId === vehicle.id ? 'border-emerald-500 bg-emerald-50/50 ring-3 ring-emerald-100' : 'border-slate-200 hover:border-emerald-200 hover:bg-emerald-50/20'}`}
                      >
                        <span className="absolute right-3 top-3 grid size-5 place-items-center rounded-full border border-slate-200 bg-white">
                          {selectedVehicleId === vehicle.id && <span className="size-2.5 rounded-full bg-emerald-700" />}
                        </span>
                        <div className="flex items-center gap-3">
                          <VehicleCardImage vehicle={vehicle} className="size-12 rounded-xl bg-gradient-to-br from-emerald-50 to-green-100 text-2xl" />
                          <div className="min-w-0">
                            <p className="truncate pr-5 text-sm font-semibold text-slate-900">{vehicle.name}</p>
                            <p className="mt-1 truncate text-xs text-slate-500">{vehicle.registration || vehicle.id}</p>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center gap-2">
                          <span className="rounded-md bg-emerald-100/80 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                            Min rental: {minDays} {minDays === 1 ? 'day' : 'days'}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            (Min: ₹{minPackageAmt.toLocaleString('en-IN')})
                          </span>
                        </div>

                        <div className="mt-3 flex items-end justify-between border-t border-slate-100 pt-3">
                          <span className="text-xs text-slate-500">{vehicle.type} · Available</span>
                          <span className="text-sm font-semibold text-slate-900">
                            ₹{Number(vehicle.price).toLocaleString('en-IN')}
                            <span className="font-normal text-slate-400"> / day</span>
                          </span>
                        </div>
                        <span className="absolute bottom-[3.25rem] right-4 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                          Available
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Customer details</h2>
                <p className="mt-1 text-sm text-slate-500">Select an existing verified customer or register a new customer.</p>
              </div>
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button type="button" onClick={() => { setCustomerMode('existing'); setErrors({}) }} className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-semibold ${customerMode === 'existing' ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-500'}`}>
                  <UsersRound size={15} /> Existing customer
                </button>
                <button type="button" onClick={() => { setCustomerMode('new'); setErrors({}) }} className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-semibold ${customerMode === 'new' ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-500'}`}>
                  <UserRound size={15} /> New customer
                </button>
              </div>

              {customerMode === 'existing' ? (
                <div className="space-y-4">
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">Choose customer<span className="ml-1 text-rose-500">*</span></label>
                  <div className="space-y-2">
                    {customers.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        onClick={() => { setSelectedCustomerId(item.id); setErrors({}) }}
                        className={`flex w-full items-center gap-3 rounded-xl border p-3.5 text-left transition ${selectedCustomerId === item.id ? 'border-emerald-500 bg-emerald-50/50' : 'border-slate-200 hover:border-emerald-200'}`}
                      >
                        <span className="grid size-10 place-items-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">
                          {item.name.split(' ').map((part) => part[0]).join('')}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-slate-800">{item.name}</span>
                          <span className="mt-0.5 block truncate text-xs text-slate-500">{item.phone} · {item.email || 'No email'}</span>
                        </span>
                        <span className={`grid size-5 place-items-center rounded-full border ${selectedCustomerId === item.id ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300'}`}>
                          {selectedCustomerId === item.id && <Check size={12} />}
                        </span>
                      </button>
                    ))}
                  </div>
                  {errors.selectedCustomer && <p className="mt-1.5 text-xs text-rose-600">{errors.selectedCustomer}</p>}
                  {selectedCustomerId && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <BookingField label="Aadhaar Number" name="aadhaar" value={customer.aadhaar} onChange={(value) => updateCustomer('aadhaar', value)} error={errors.aadhaar} placeholder="12-digit Aadhaar number" inputMode="numeric" pattern="[0-9]*" required />
                      <BookingField label="Driving Licence Number" name="drivingLicence" value={customer.drivingLicence} onChange={(value) => updateCustomer('drivingLicence', value)} placeholder="Enter licence number" />
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <BookingField label="Full name" name="name" value={customer.name} onChange={(value) => updateCustomer('name', value)} error={errors.name} placeholder="e.g. Ramesh Kumar" required />
                  <BookingField label="Phone number" name="phone" value={customer.phone} onChange={(value) => updateCustomer('phone', value)} error={errors.phone} placeholder="+91 98765 43210" required />
                  <BookingField label="Driving Licence Number" name="drivingLicence" value={customer.drivingLicence} onChange={(value) => updateCustomer('drivingLicence', value)} placeholder="Enter licence number" />
                  <BookingField label="Aadhaar Number" name="aadhaar" value={customer.aadhaar} onChange={(value) => updateCustomer('aadhaar', value)} error={errors.aadhaar} placeholder="12-digit Aadhaar number" inputMode="numeric" pattern="[0-9]*" required />
                  <div className="sm:col-span-2">
                    <BookingField label="Email address (optional)" name="email" value={customer.email} onChange={(value) => updateCustomer('email', value)} error={errors.email} placeholder="ramesh@example.com" type="email" />
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Rental details</h2>
                <p className="mt-1 text-sm text-slate-500">Set the rental handover dates, pickup location and discounts.</p>
              </div>

              {selectedVehicle && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{selectedVehicle.name} Rental Policy:</span>
                    <span className="font-mono text-emerald-800">
                      Min rental period: {minRequiredDays} {minRequiredDays === 1 ? 'day' : 'days'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-emerald-700">
                    Rental duration is currently <strong>{rentalDays} {rentalDays === 1 ? 'day' : 'days'}</strong>. Base amount is calculated as ₹{dailyPrice.toLocaleString('en-IN')} / day × {rentalDays} days = ₹{baseAmount.toLocaleString('en-IN')}.
                  </p>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <BookingField label="Pickup date" name="startDate" type="date" value={rental.startDate} onChange={(value) => updateRental('startDate', value)} error={errors.startDate} min={today} required />
                <BookingField label="Return date" name="endDate" type="date" value={rental.endDate} onChange={(value) => updateRental('endDate', value)} error={errors.endDate} min={rental.startDate || today} required />
                <BookingField label="Pickup time" name="pickupTime" type="time" value={rental.pickupTime} onChange={(value) => updateRental('pickupTime', value)} />
                <BookingField label="Return time" name="returnTime" type="time" value={rental.returnTime} onChange={(value) => updateRental('returnTime', value)} />
                <div className="sm:col-span-2">
                  <BookingField label="Pickup / Handover location" name="pickupLocation" value={rental.pickupLocation} onChange={(value) => updateRental('pickupLocation', value)} error={errors.pickupLocation} placeholder={selectedVehicle?.location || 'e.g. Store Desk, Indiranagar'} required />
                </div>
                <div className="sm:col-span-2">
                  <BookingField label="Discount amount (₹)" name="discount" type="number" value={rental.discount} onChange={(value) => updateRental('discount', value)} min="0" step="any" placeholder="0" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold text-slate-700">Counter notes / Remarks (optional)</span>
                    <input
                      type="text"
                      value={rental.notes}
                      onChange={(e) => updateRental('notes', e.target.value)}
                      placeholder="e.g. Helmet provided, ID verified at desk"
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100"
                    />
                  </label>
                </div>
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:border-emerald-200">
                <input type="checkbox" checked={rental.addOns} onChange={(event) => updateRental('addOns', event.target.checked)} className="mt-0.5 size-4 accent-emerald-700" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-slate-800">Add roadside assistance / protection kit</span>
                  <span className="mt-1 block text-xs text-slate-500">Extra rider assistance package at ₹500 per rental day.</span>
                </span>
                <span className="whitespace-nowrap text-xs font-semibold text-slate-600">₹500 / day</span>
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Payment & Collection</h2>
                <p className="mt-1 text-sm text-slate-500">Record in-store payment collection and security deposit.</p>
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold text-slate-700">Payment method</p>
                <div className="grid gap-2 sm:grid-cols-4">
                  {['Cash', 'UPI', 'Card', 'Net Banking'].map((method) => (
                    <button
                      type="button"
                      key={method}
                      onClick={() => setPayment((current) => ({ ...current, method }))}
                      className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition ${payment.method === method ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600 hover:border-emerald-200'}`}
                    >
                      <CreditCard size={15} />{method}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">Initial payment collected at counter (₹)</span>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-400">₹</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      max={Math.ceil(totalAmount * 100) / 100}
                      value={payment.paidAmount}
                      onChange={(e) => setPayment((current) => ({ ...current, paidAmount: e.target.value }))}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3.5 text-sm text-slate-800 outline-none transition focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100"
                      placeholder="0"
                    />
                  </div>
                </label>

                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setPayment((current) => ({ ...current, paidAmount: '0' }))}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100"
                  >
                    Pay later (₹0)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayment((current) => ({ ...current, paidAmount: String(Math.round(totalAmount / 2)) }))}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100"
                  >
                    50% Advance (₹{Math.round(totalAmount / 2)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayment((current) => ({ ...current, paidAmount: String(totalAmount) }))}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-100"
                  >
                    Full payment (₹{totalAmount})
                  </button>
                </div>
                {payment.method !== 'Cash' && Number(payment.paidAmount) > 0 && (
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-semibold text-slate-700">Transaction reference *</span>
                    <input value={payment.transactionReference} onChange={(e) => setPayment((current) => ({ ...current, transactionReference: e.target.value }))} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100" placeholder="UPI reference, UTR, or card reference" />
                    {errors.transactionReference && <span className="mt-1 block text-xs text-rose-600">{errors.transactionReference}</span>}
                  </label>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:border-emerald-200">
                <input type="checkbox" checked={payment.deposit} onChange={(event) => setPayment((current) => ({ ...current, deposit: event.target.checked }))} className="mt-0.5 size-4 accent-emerald-700" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-slate-800">Include refundable security deposit</span>
                  <span className="mt-1 block text-xs text-slate-500">Collected in cash or UPI; returned upon handover inspection.</span>
                </span>
                <span className="whitespace-nowrap text-sm font-semibold text-slate-700">₹2,000</span>
              </label>

              <div className="flex gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
                <Wallet size={17} className="mt-0.5 shrink-0 text-emerald-700" />
                <p className="text-xs leading-5 text-emerald-900/80">
                  Transactions recorded here will update the backend booking ledger and pending balances in real time.
                </p>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Review & Submit</h2>
                <p className="mt-1 text-sm text-slate-500">Verify offline booking details before saving to the backend.</p>
              </div>

              {apiError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                  <div className="flex items-start gap-3">
                    <AlertCircle size={18} className="mt-0.5 shrink-0 text-rose-600" />
                    <div className="flex-1 text-xs">
                      <p className="font-semibold text-rose-800">Backend API Notice</p>
                      <p className="mt-1 text-rose-700">{apiError}</p>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => makeBooking(false)}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700"
                        >
                          Retry API request
                        </button>
                        <button
                          type="button"
                          onClick={() => makeBooking(true)}
                          className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Save locally in workspace
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 p-4">
                <div className="flex items-center gap-3">
                  <VehicleCardImage vehicle={selectedVehicle} className="size-12 rounded-xl bg-emerald-50 text-2xl" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{selectedVehicle?.name}</p>
                    <p className="mt-1 text-xs text-slate-500">{selectedVehicle?.registration || selectedVehicle?.id} · {selectedVehicle?.type}</p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-400">Customer</p>
                    <p className="mt-1 font-semibold text-slate-800">{activeCustomer.name || '—'}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{activeCustomer.phone || '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Rental period</p>
                    <p className="mt-1 font-semibold text-slate-800">{rentalDays} {rentalDays === 1 ? 'day' : 'days'}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{rental.startDate} → {rental.endDate}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Pickup location</p>
                    <p className="mt-1 font-semibold text-slate-800">{rental.pickupLocation || '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Payment mode</p>
                    <p className="mt-1 font-semibold text-slate-800">{payment.method}</p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 p-4">
                <p className="mb-3 text-sm font-semibold text-slate-800">Financial summary</p>
                <div className="space-y-2 text-xs text-slate-500">
                  <div className="flex justify-between">
                    <span>Base rental ({rentalDays} {rentalDays === 1 ? 'day' : 'days'})</span>
                    <span>₹{baseAmount.toLocaleString('en-IN')}</span>
                  </div>
                  {rental.addOns && (
                    <div className="flex justify-between">
                      <span>Roadside assistance</span>
                      <span>₹{addOnAmount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center text-xs">
                    <div>
                      <span className="text-slate-600">Platform service fee (5%)</span>
                      <p className="text-[10px] text-slate-400">5% standard platform fee on base rental (₹{baseAmount} × 5%)</p>
                    </div>
                    <span className="font-semibold text-slate-800">₹{serviceFee.toLocaleString('en-IN')}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount</span>
                      <span>-₹{discountAmount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  {payment.deposit && (
                    <div className="flex justify-between">
                      <span>Refundable deposit</span>
                      <span>₹{depositAmount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-900">
                    <span>Total rental price</span>
                    <span>₹{totalAmount.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between text-xs text-emerald-700 font-medium pt-1">
                    <span>Paid at counter now ({payment.method})</span>
                    <span>₹{initialPaid.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between text-xs text-amber-700 font-medium">
                    <span>Pending balance</span>
                    <span>₹{pendingAmount.toLocaleString('en-IN')}</span>
                  </div>
                </div>
              </div>

              {/* Mobile SMS Handover OTP Verification */}
              <div className={`rounded-2xl border p-4 space-y-3 transition ${
                pickupOtpVerified ? 'border-emerald-300 bg-emerald-50/40' : 'border-slate-200 bg-white'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className={`grid size-9 place-items-center rounded-xl ${
                      pickupOtpVerified ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
                    }`}>
                      <Phone size={17} />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">Rental Handover Mobile OTP</p>
                        <span className="text-[10px] text-rose-500 font-semibold">*Required</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Customer Phone: <span className="font-semibold text-slate-700">{activeCustomer.phone || '—'}</span>
                      </p>
                    </div>
                  </div>

                  {pickupOtpVerified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                      <Check size={13} /> Handover Confirmed
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSendPickupOtp}
                      disabled={pickupSending || !activeCustomer.phone}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      {pickupSending ? <Loader2 size={13} className="animate-spin" /> : null}
                      {pickupOtpSent ? 'Resend SMS OTP' : 'Send Rental OTP'}
                    </button>
                  )}
                </div>

                <p className="text-xs text-slate-500 leading-relaxed">
                  Send and verify the OTP sent to customer mobile number before vehicle handover to officially confirm rental pickup.
                </p>

                {pickupOtpMsg.text && (
                  <p className={`text-xs ${pickupOtpMsg.type === 'error' ? 'text-rose-600 font-medium' : 'text-emerald-700 font-medium'}`}>
                    {pickupOtpMsg.text}
                  </p>
                )}

                {pickupOtpSent && !pickupOtpVerified && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="6-digit OTP"
                      maxLength={6}
                      value={pickupOtp}
                      onChange={(e) => setPickupOtp(e.target.value.replace(/\D/g, ''))}
                      className="h-9 w-36 rounded-lg border border-slate-300 px-3 text-sm font-mono text-center tracking-widest outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyPickupOtp}
                      disabled={pickupVerifying || pickupOtp.length < 4}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-800 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-900 disabled:opacity-50"
                    >
                      {pickupVerifying ? <Loader2 size={13} className="animate-spin" /> : 'Verify Code'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
                <BadgeCheck size={17} className="mt-0.5 shrink-0 text-emerald-700" />
                <p className="text-xs leading-5 text-emerald-900/75">
                  This walk-in offline booking will be confirmed, added to your active rental schedule, and verified.
                </p>
              </div>
            </div>
          )}

          <div className="mt-7 flex flex-col-reverse gap-2 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              disabled={step === 0 || isSubmitting}
              onClick={() => { setStep((current) => current - 1); setErrors({}); setApiError(null) }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:invisible"
            >
              <ArrowLeft size={15} /> Back
            </button>

            <div className="flex items-center justify-end gap-3">
              <span className="hidden text-xs text-slate-400 sm:block">Step {step + 1} of {steps.length}</span>
              {step < 4 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (validate()) {
                      setErrors({})
                      setStep((current) => current + 1)
                    }
                  }}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-900"
                >
                  Continue <ArrowRight size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSubmitting || !pickupOtpVerified}
                  onClick={() => makeBooking(false)}
                  className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white shadow-sm transition ${
                    pickupOtpVerified
                      ? 'bg-emerald-800 hover:bg-emerald-900 cursor-pointer'
                      : 'bg-slate-400 cursor-not-allowed opacity-60'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Creating booking in backend...
                    </>
                  ) : (
                    <>
                      <Check size={16} />
                      {pickupOtpVerified ? 'Confirm & Handover Bike' : 'Verify Handover OTP First'}
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        <aside className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_4px_22px_rgba(15,23,42,0.035)] lg:sticky lg:top-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText size={17} className="text-emerald-700" />
              <h2 className="text-sm font-semibold text-slate-900">Booking summary</h2>
            </div>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              Offline Desk
            </span>
          </div>

          <div className="mt-4 rounded-xl bg-slate-50 p-3.5">
            {selectedVehicle ? (
              <div className="flex items-center gap-3">
                <VehicleCardImage vehicle={selectedVehicle} className="size-10 rounded-xl bg-emerald-50 text-xl" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-800">{selectedVehicle.name}</p>
                  <p className="mt-0.5 text-xs text-slate-500">₹{Number(selectedVehicle.price).toLocaleString('en-IN')} / day</p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Select a vehicle to view estimate.</p>
            )}
          </div>

          <div className="mt-4 space-y-3 text-xs">
            <div className="flex justify-between text-slate-500">
              <span>Rental duration</span>
              <span className="font-medium text-slate-700">{selectedVehicle ? `${rentalDays} ${rentalDays === 1 ? 'day' : 'days'}` : '—'}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Customer</span>
              <span className="max-w-[130px] truncate font-medium text-slate-700">{activeCustomer.name || 'Not selected'}</span>
            </div>
            {selectedVehicle && (
              <>
                <div className="flex justify-between text-slate-500">
                  <span>Rental base ({rentalDays} {rentalDays === 1 ? 'day' : 'days'})</span>
                  <span className="font-medium text-slate-700">₹{baseAmount.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>Service fee (5%)</span>
                  <span className="font-medium text-slate-700">₹{serviceFee.toLocaleString('en-IN')}</span>
                </div>
                {initialPaid > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>Counter collection</span>
                    <span>₹{initialPaid.toLocaleString('en-IN')}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-100 pt-3 font-semibold text-slate-800">
                  <span>Estimated total</span>
                  <span>₹{totalAmount.toLocaleString('en-IN')}</span>
                </div>
              </>
            )}
          </div>

          <div className="mt-5 flex gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-700" />
            <p className="text-[11px] leading-4 text-emerald-900/75">
              Encrypted booking management · Live rental schedule active.
            </p>
          </div>
        </aside>
      </div>

      <p className="flex items-center justify-center gap-2 text-center text-xs text-slate-400">
        <MapPin size={13} /> Offline booking desk for walk-in and phone reservations.
      </p>
    </section>
  )
}

export default AddBooking
