from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient
from app.main import app
from app.modules.bookings.service import booking_service

client = TestClient(app)


def test_create_offline_booking():
    payload = {
        "vehicle": {
            "vehicle_id": "VH-1042",
            "vehicle_name": "Honda Activa 6G",
            "registration": "GJ 05 AB 4821",
            "price_per_day": 649,
            "vehicle_type": "Scooter",
        },
        "customer": {
            "name": "Ravi Kumar",
            "phone": "+91 98989 12345",
            "email": "ravi.kumar@example.com",
            "aadhaar": "123456789012",
            "driving_licence": "GJ0520211234567",
        },
        "rental": {
            "start_date": "2026-11-01",
            "end_date": "2026-11-03",
            "pickup_time": "10:00",
            "return_time": "18:00",
            "pickup_location": "Vesu Hub, Surat",
            "add_ons": True,
            "discount": 100,
        },
        "payment": {
            "method": "Cash",
            "deposit": True,
            "paid_amount": 0,
        },
        "notes": "Customer presented valid driving license.",
    }

    response = client.post("/api/v1/bookings/offline", json=payload)
    assert response.status_code == 201
    data = response.json()

    assert data["type"] == "Offline"
    assert data["status"] == "Confirmed"
    assert data["customer"] == "Ravi Kumar"
    assert data["vehicle"] == "Honda Activa 6G"
    assert data["rental_days"] == 2
    # Base: 649 * 2 = 1298
    assert data["base_amount"] == 1298.0
    # Add-on: 500 * 2 = 1000
    assert data["add_on_amount"] == 1000.0
    # Service fee: 5% of 1298 = 64.9
    assert data["service_fee"] == 64.9
    # Subtotal: 1298 + 1000 + 64.9 = 2362.9
    # Discount: 100
    # Deposit: 2000
    # Total: 2362.9 - 100 + 2000 = 4262.9
    assert round(data["total_amount"], 1) == 4262.9
    assert data["paid"] == 0.0
    assert round(data["pending"], 1) == 4262.9


def test_list_and_get_offline_bookings():
    # List bookings
    list_res = client.get("/api/v1/bookings/offline")
    assert list_res.status_code == 200
    bookings = list_res.json()
    assert len(bookings) >= 1

    booking_id = bookings[0]["id"]
    # Get by ID
    get_res = client.get(f"/api/v1/bookings/offline/{booking_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == booking_id

    # Test search query
    query_res = client.get(f"/api/v1/bookings/offline?query=Ravi")
    assert query_res.status_code == 200
    assert len(query_res.json()) >= 1


def test_update_status_and_payment(monkeypatch):
    from datetime import datetime, timezone
    import uuid

    from bson import ObjectId
    from app.modules.auth.security import get_current_vendor
    try:
        import mongomock
    except ImportError:
        import pytest
        pytest.skip("mongomock is not installed")

    mock_db = mongomock.MongoClient()["wavygo_test"]
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("idempotency_key", 1)],
        unique=True,
        partialFilterExpression={"idempotency_key": {"$type": "string", "$gt": ""}},
    )
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("booking", 1), ("transaction_reference", 1)],
        unique=True,
        partialFilterExpression={"transaction_reference": {"$type": "string", "$gt": ""}},
    )
    monkeypatch.setattr("app.modules.payments.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.bookings.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.notifications.service.get_database", lambda: mock_db)

    tenant_id = str(ObjectId())
    booking_id = f"BK-TEST-{uuid.uuid4().hex[:8]}"
    total_amount = 1899.0
    now = datetime.now(timezone.utc).isoformat()
    mock_db["bookings"].insert_one({
        "id": booking_id,
        "customer": "Pooja Verma",
        "vehicle": "Royal Enfield Classic 350",
        "dates": "Nov 05 – Nov 06",
        "type": "Offline",
        "status": "Active",
        "paid": 0.0,
        "pending": total_amount,
        "base_amount": total_amount,
        "add_on_amount": 0.0,
        "service_fee": 0.0,
        "discount_amount": 0.0,
        "deposit_amount": 0.0,
        "total_amount": total_amount,
        "rental_days": 1,
        "vehicle_details": {
            "id": "VH-1038",
            "name": "Royal Enfield Classic 350",
            "registration": "GJ 05 CD 7194",
            "price_per_day": 1899.0,
        },
        "customer_details": {"id": "CU-1", "name": "Pooja Verma", "phone": "+91 91234 56789"},
        "rental_details": {"start_date": "2026-11-05", "end_date": "2026-11-06", "pickup_location": "Adajan Center"},
        "payment_details": {"transactions": []},
        "tenant_id": tenant_id,
        "vendor_id": tenant_id,
        "created_at": now,
        "updated_at": now,
    })

    def authenticated_vendor():
        return {"_id": ObjectId(tenant_id), "email": "booking-test@example.com", "is_active": True}

    app.dependency_overrides[get_current_vendor] = authenticated_vendor

    try:
        # Record partial payment
        pay_res = client.post(
            f"/api/v1/bookings/offline/{booking_id}/payments",
            json={
                "amount": 500,
                "method": "UPI",
                "notes": "UPI reference 123456789",
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert pay_res.status_code == 200
        pay_data = pay_res.json()
        assert pay_data["paid"] == 500.0
        assert pay_data["pending"] == round(total_amount - 500.0, 2)

        # Update status to Completed
        patch_res = client.patch(
            f"/api/v1/bookings/offline/{booking_id}",
            json={"status": "Completed"},
        )
        assert patch_res.status_code == 409
    finally:
        app.dependency_overrides.pop(get_current_vendor, None)


def test_booking_not_found():
    res = client.get("/api/v1/bookings/offline/BK-999999")
    assert res.status_code == 404


def _offline_booking_payload(customer_overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    customer: dict[str, Any] = {
        "name": "Test Customer",
        "phone": "+91 98765 43210",
        "aadhaar": "123456789012",
        "driving_licence": "GJ0520211234567",
    }
    if customer_overrides:
        customer.update(customer_overrides)
    return {
        "vehicle": {
            "vehicle_id": "VH-TEST",
            "vehicle_name": "Test Scooter",
            "registration": "GJ 05 TEST 123",
            "price_per_day": 500.0,
        },
        "customer": customer,
        "rental": {
            "start_date": "2026-11-20",
            "end_date": "2026-11-21",
            "pickup_location": "Test Desk",
        },
        "payment": {
            "method": "Cash",
        },
    }


def test_offline_booking_rejects_missing_or_invalid_aadhaar():
    missing_aadhaar = _offline_booking_payload()
    missing_aadhaar["customer"].pop("aadhaar")
    assert client.post("/api/v1/bookings/offline", json=missing_aadhaar).status_code == 422

    for aadhaar in (None, "", "12345678901", "1234567890123", "12345678901a"):
        invalid_aadhaar = _offline_booking_payload({"aadhaar": aadhaar})
        assert client.post("/api/v1/bookings/offline", json=invalid_aadhaar).status_code == 422


def test_offline_booking_accepts_valid_aadhaar_with_optional_dl():
    dl_cases = (
        (False, None),
        (True, None),
        (True, ""),
        (True, "GJ0520211234567"),
    )
    for idx, (dl_is_provided, dl_value) in enumerate(dl_cases):
        customer_overrides = {"driving_licence": dl_value} if dl_is_provided else {}
        payload = _offline_booking_payload(customer_overrides)
        payload["vehicle"]["vehicle_id"] = f"VH-DL-{idx}"
        if not dl_is_provided:
            payload["customer"].pop("driving_licence")

        response = client.post("/api/v1/bookings/offline", json=payload)
        assert response.status_code == 201
        booking = booking_service._memory_bookings[response.json()["id"]]
        assert booking["aadhaar_number"] == "123456789012"
        assert booking["driving_licence_number"] == (
            "GJ0520211234567" if dl_value == "GJ0520211234567" else None
        )


def test_offline_booking_rejects_overlapping_dates():
    payload1 = _offline_booking_payload()
    payload1["vehicle"]["vehicle_id"] = "VH-OVERLAP-1"
    payload1["vehicle"]["vehicle_name"] = "Overlap Test Bike"
    payload1["rental"]["start_date"] = "2026-12-10"
    payload1["rental"]["end_date"] = "2026-12-15"
    res1 = client.post("/api/v1/bookings/offline", json=payload1)
    assert res1.status_code == 201

    # Overlapping booking for the same vehicle
    payload2 = _offline_booking_payload()
    payload2["vehicle"]["vehicle_id"] = "VH-OVERLAP-1"
    payload2["vehicle"]["vehicle_name"] = "Overlap Test Bike"
    payload2["rental"]["start_date"] = "2026-12-12"
    payload2["rental"]["end_date"] = "2026-12-18"
    res2 = client.post("/api/v1/bookings/offline", json=payload2)
    assert res2.status_code == 400
    assert "already booked" in res2.json()["detail"].lower()


def test_offline_booking_bill_uses_consistent_two_decimal_rounding(monkeypatch):
    from bson import ObjectId
    from app.modules.auth.security import get_current_vendor
    import mongomock

    mock_db = mongomock.MongoClient()["booking_rounding_test"]
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("idempotency_key", 1)],
        unique=True,
        partialFilterExpression={"idempotency_key": {"$type": "string", "$gt": ""}},
    )
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("booking", 1), ("transaction_reference", 1)],
        unique=True,
        partialFilterExpression={"transaction_reference": {"$type": "string", "$gt": ""}},
    )
    tenant_id = str(ObjectId())
    monkeypatch.setattr("app.modules.bookings.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.payments.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.notifications.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.bookings.router._get_tenant_id", lambda request: tenant_id)

    def authenticated_vendor():
        return {"_id": ObjectId(tenant_id), "email": "rounding-test@example.com", "is_active": True}

    app.dependency_overrides[get_current_vendor] = authenticated_vendor
    payload = _offline_booking_payload()
    payload["vehicle"]["price_per_day"] = 649.99
    payload["rental"]["start_date"] = "2026-11-20"
    payload["rental"]["end_date"] = "2026-11-21"
    payload["rental"]["add_ons"] = False
    payload["rental"]["discount"] = 10.005
    payload["payment"]["paid_amount"] = 50.555
    payload["payment"]["deposit"] = False

    try:
        response = client.post("/api/v1/bookings/offline", json=payload)
        assert response.status_code == 201
        data = response.json()
        assert data["base_amount"] == 649.99
        assert data["service_fee"] == 32.5
        assert data["discount_amount"] == 10.01
        assert data["total_amount"] == 672.48
        # The booking service rounds the requested 50.555 advance to ₹50.56,
        # then records that rounded amount through the payment service.
        assert data["paid"] == 50.56
        assert data["pending"] == 621.92
        assert mock_db["payments"].find_one({"booking": data["id"], "amount": 50.56}) is not None
    finally:
        app.dependency_overrides.pop(get_current_vendor, None)


def test_booking_pickup_and_return_otp_flow(monkeypatch):
    import app.services.sms_service as sms_svc
    monkeypatch.setattr(sms_svc, "send_sms_otp", lambda *args, **kwargs: True)

    phone = "+91 98765 43210"

    # 1. Send Pickup OTP
    send_pickup = client.post("/api/v1/bookings/offline/send-otp", json={
        "phone": phone,
        "purpose": "pickup",
        "customer_name": "Test Customer",
    })
    assert send_pickup.status_code == 200
    assert send_pickup.json()["success"] is True

    # Get OTP from memory store
    from app.services.otp_service import _in_memory_otps
    clean_phone = "9876543210"
    otp_entry = _in_memory_otps.get(f"booking:pickup:{clean_phone}")
    assert otp_entry is not None
    otp_code = otp_entry[0]

    # Verify invalid OTP
    bad_verify = client.post("/api/v1/bookings/offline/verify-otp", json={
        "phone": phone,
        "purpose": "pickup",
        "otp": "000000",
    })
    assert bad_verify.status_code == 400

    # Verify correct Pickup OTP
    good_verify = client.post("/api/v1/bookings/offline/verify-otp", json={
        "phone": phone,
        "purpose": "pickup",
        "otp": otp_code,
    })
    assert good_verify.status_code == 200
    assert good_verify.json()["verified"] is True

    # 2. Test Return OTP flow on a created booking
    create_res = client.post("/api/v1/bookings/offline", json={
        "vehicle": {
            "vehicle_id": "VH-TEST-OTP",
            "vehicle_name": "Activa OTP Special",
            "price_per_day": 500,
        },
        "customer": {
            "name": "Return Tester",
            "phone": phone,
            "aadhaar": "123456789012",
        },
        "rental": {
            "start_date": "2026-11-20",
            "end_date": "2026-11-21",
            "pickup_location": "Hub A",
        },
        "payment": {
            "method": "Cash",
            "paid_amount": 0,
        },
    })
    assert create_res.status_code == 201
    bk_id = create_res.json()["id"]
    assert create_res.json()["status"] == "Confirmed"

    # Send Return OTP
    send_return = client.post("/api/v1/bookings/offline/send-otp", json={
        "phone": phone,
        "purpose": "return",
        "booking_id": bk_id,
        "customer_name": "Return Tester",
    })
    assert send_return.status_code == 200

    return_otp_entry = _in_memory_otps.get(f"booking:return:{clean_phone}")
    assert return_otp_entry is not None
    return_otp = return_otp_entry[0]

    # Verify Return OTP -> Should auto-complete the booking
    verify_return = client.post("/api/v1/bookings/offline/verify-otp", json={
        "phone": phone,
        "purpose": "return",
        "otp": return_otp,
        "booking_id": bk_id,
    })
    assert verify_return.status_code == 200
    assert verify_return.json()["verified"] is True
    assert verify_return.json()["booking"]["status"] == "Completed"


def test_offline_booking_persists_customer_and_supports_decimal_payment(monkeypatch):
    from bson import ObjectId
    import mongomock
    from app.modules.auth.security import get_current_vendor

    mock_db = mongomock.MongoClient()["booking_customer_persistence_test"]
    mock_db["customers"].create_index([("tenant_id", 1), ("phone", 1)], unique=True)
    mock_db["customers"].create_index(
        [("tenant_id", 1), ("email", 1)],
        unique=True,
        partialFilterExpression={"email": {"$type": "string", "$gt": ""}},
    )
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("idempotency_key", 1)],
        unique=True,
        partialFilterExpression={"idempotency_key": {"$type": "string", "$gt": ""}},
    )
    mock_db["payments"].create_index(
        [("tenant_id", 1), ("booking", 1), ("transaction_reference", 1)],
        unique=True,
        partialFilterExpression={"transaction_reference": {"$type": "string", "$gt": ""}},
    )

    tenant_id = str(ObjectId())
    monkeypatch.setattr("app.modules.bookings.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.payments.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.notifications.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.bookings.router._get_tenant_id", lambda request: tenant_id)

    previous_db = getattr(app.state, "database", None)
    app.state.database = mock_db

    def authenticated_vendor():
        return {"_id": ObjectId(tenant_id), "email": "cust-test@example.com", "is_active": True}

    app.dependency_overrides[get_current_vendor] = authenticated_vendor
    try:
        # 1. Create offline booking without email -> customer must persist & not store temp CU-xxx ID
        payload1 = _offline_booking_payload({
            "name": "Walkin Customer One",
            "phone": "9876501234",
            "email": None,
        })
        payload1["rental"]["start_date"] = "2026-12-01"
        payload1["rental"]["end_date"] = "2026-12-02"
        payload1["rental"]["add_ons"] = False
        payload1["rental"]["discount"] = 0
        payload1["payment"]["deposit"] = False
        payload1["payment"]["paid_amount"] = 0

        res1 = client.post("/api/v1/bookings/offline", json=payload1)
        assert res1.status_code == 201
        bk1 = res1.json()
        bk1_id = bk1["id"]

        stored_bk1 = mock_db["bookings"].find_one({"id": bk1_id})
        assert stored_bk1 is not None
        cust_doc = mock_db["customers"].find_one({"tenant_id": ObjectId(tenant_id), "phone": "9876501234"})
        assert cust_doc is not None
        assert "email" not in cust_doc  # None email omitted so sparse unique index is never violated
        assert stored_bk1["customer_details"]["id"] == str(cust_doc["_id"])

        # 2. Record decimal amount (26.5) against booking payment endpoint
        pay_res = client.post(
            f"/api/v1/bookings/offline/{bk1_id}/payments",
            json={"amount": 26.5, "method": "UPI", "reference": "DEC-26-5"},
        )
        assert pay_res.status_code == 200
        pay_bk = pay_res.json()
        assert pay_bk["paid"] == 26.5
        assert round(pay_bk["pending"], 2) == round(pay_bk["total_amount"] - 26.5, 2)

        # 3. Second booking for same phone in +91 format must reuse the same customer without duplicating
        payload2 = _offline_booking_payload({
            "name": "Walkin Customer One",
            "phone": "+91 98765 01234",
            "email": None,
        })
        payload2["vehicle"]["vehicle_id"] = "VH-CUST-2"
        payload2["rental"]["start_date"] = "2026-12-04"
        payload2["rental"]["end_date"] = "2026-12-05"
        payload2["rental"]["add_ons"] = False
        payload2["rental"]["discount"] = 0
        payload2["payment"]["deposit"] = False
        payload2["payment"]["paid_amount"] = 100.0

        res2 = client.post("/api/v1/bookings/offline", json=payload2)
        assert res2.status_code == 201
        assert mock_db["customers"].count_documents({"tenant_id": ObjectId(tenant_id)}) == 1

        # 4. Customers list endpoint returns aggregated bookings, paid & pending across both rentals
        cust_list_res = client.get("/api/v1/customers/")
        assert cust_list_res.status_code == 200
        items = cust_list_res.json()["items"]
        assert len(items) == 1
        assert items[0]["name"] == "Walkin Customer One"
        assert items[0]["bookings"] == 2
        assert items[0]["paid"] == 126.5
        assert items[0]["pending"] > 0
    finally:
        app.state.database = previous_db
        app.dependency_overrides.pop(get_current_vendor, None)
