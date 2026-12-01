import pytest
import mongomock
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.modules.maintenance.schemas import MaintenanceCreate
from app.modules.maintenance.service import maintenance_service

@pytest.fixture(autouse=True)
def isolated_maintenance_db(monkeypatch):
    """Keep these endpoint tests independent of a developer's MongoDB data."""
    db = mongomock.MongoClient()["maintenance_endpoint_tests"]
    db["vehicles"].insert_many([
        {"_id": "VH-1038", "id": "VH-1038", "availability": "Available", "fleetAvailability": "Available"},
        {"_id": "VH-1018", "id": "VH-1018", "availability": "Available", "fleetAvailability": "Available"},
    ])
    monkeypatch.setattr("app.main.create_mongo_client", lambda: None)
    monkeypatch.setattr("app.main.get_database", lambda *args, **kwargs: None)
    monkeypatch.setattr("app.main.ensure_vehicle_indexes", lambda: None)
    monkeypatch.setattr("app.main.ensure_payment_indexes", lambda: None)
    monkeypatch.setattr("app.modules.maintenance.service.get_database", lambda: db)
    maintenance_service._transactions_supported = None
    yield db


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def test_create_maintenance_still_rejects_an_active_rental(isolated_maintenance_db):
    isolated_maintenance_db["bookings"].insert_one({
        "id": "BK-BLOCKING", "status": "Active", "vehicle_details": {"id": "VH-1038"},
        "vehicle": "Royal Enfield Classic 350", "tenant_id": None,
    })
    payload = MaintenanceCreate(
        vehicle_id="VH-1038", vehicle="Royal Enfield Classic 350", start="2026-10-30",
    )
    with pytest.raises(HTTPException) as response:
        maintenance_service.create_maintenance(payload)
    assert response.value.status_code == 409
    assert response.value.detail == "Vehicle has an active rental"


def test_affected_vehicle_fixtures_allow_create_and_complete_when_unblocked(isolated_maintenance_db):
    created = maintenance_service.create_maintenance(MaintenanceCreate(
        vehicle_id="VH-1038", vehicle="Royal Enfield Classic 350", start="Oct 30, 2026",
        expected="Nov 02, 2026", cost=4500.0, damage_details="Front fork bend",
    ))
    assert created.status == "Ongoing"

    completion = maintenance_service.create_maintenance(MaintenanceCreate(
        vehicle_id="VH-1018", vehicle="Bajaj Pulsar N160", start="Oct 30, 2026", cost=420.0,
    ))
    completed = maintenance_service.complete_maintenance(completion.id)
    assert completed is not None and completed.status == "Completed"


def test_list_maintenance(client):
    response = client.get("/api/v1/maintenance")
    assert response.status_code == 200
    data = response.json()
    assert isinstance(data, list)
    assert len(data) >= 3
    # Default seeded record check (handles both DB seed and in-memory fallback)
    ids = [item["id"] for item in data]
    assert any(m_id in ids for m_id in ["MT-301", "MT-081"])


def test_list_maintenance_status_filter(client):
    response = client.get("/api/v1/maintenance?status=Ongoing")
    assert response.status_code == 200
    data = response.json()
    for item in data:
        assert item["status"] == "Ongoing"


def test_get_maintenance(client):
    response = client.get("/api/v1/maintenance/MT-081")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == "MT-081"
    assert data["vehicle"] == "Yamaha FZ-S FI"
    assert data["cost"] == 2400.0


def test_get_maintenance_not_found(client):
    response = client.get("/api/v1/maintenance/MT-99999")
    assert response.status_code == 404


def test_create_maintenance_with_damage(client):
    payload = {
        "vehicle_id": "VH-1038",
        "vehicle": "Royal Enfield Classic 350",
        "registration": "GJ 05 CD 7194",
        "type": "Accident damage",
        "damage_details": "Front fork bend and broken headlight clamp after return inspection.",
        "start": "Oct 30, 2026",
        "expected": "Nov 02, 2026",
        "cost": 4500.0,
        "payment": "Pending",
        "mechanic_name": "Sharma Workshop",
        "notes": "Mechanic ordered genuine OEM headlight assembly.",
    }
    response = client.post("/api/v1/maintenance", json=payload)
    assert response.status_code == 201
    created = response.json()
    assert created["id"].startswith("MT-")
    assert created["vehicle"] == "Royal Enfield Classic 350"
    assert created["cost"] == 4500.0
    assert created["status"] == "Ongoing"
    assert "Front fork bend" in created["damage_details"]

    # Verify retrieval
    get_res = client.get(f"/api/v1/maintenance/{created['id']}")
    assert get_res.status_code == 200
    assert get_res.json()["damage_details"] == created["damage_details"]


def test_complete_maintenance(client):
    # First create a job
    payload = {
        "vehicle_id": "VH-1018",
        "vehicle": "Bajaj Pulsar N160",
        "type": "Clutch cable replacement",
        "damage": "Hard clutch pull reported by rider",
        "start": "Oct 30, 2026",
        "amount": 420.0,
    }
    res = client.post("/api/v1/maintenance", json=payload)
    assert res.status_code == 201
    m_id = res.json()["id"]

    # Complete it
    comp_res = client.post(f"/api/v1/maintenance/{m_id}/complete")
    assert comp_res.status_code == 200
    data = comp_res.json()
    assert data["status"] == "Completed"


def test_update_vehicle_review_status(client):
    payload = {
        "vehicle_id": "VH-1038",
        "status": "Under Review",
        "notes": "Bike returned from 2-day rental, awaiting mechanic inspection.",
    }
    response = client.post("/api/v1/maintenance/vehicle-status", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["vehicle_id"] == "VH-1038"
    assert data["status"] == "Under Review"


def test_maintenance_stats(client):
    response = client.get("/api/v1/maintenance/stats")
    assert response.status_code == 200
    stats = response.json()
    assert "open_jobs" in stats
    assert "completed_jobs" in stats
    assert "total_cost" in stats
    assert "paid_cost" in stats
    assert "pending_cost" in stats
    assert stats["total_jobs"] >= 4


def test_maintenance_payment_status_and_finance_sync(client, isolated_maintenance_db, monkeypatch):
    monkeypatch.setattr("app.modules.finance.service.get_database", lambda: isolated_maintenance_db)

    # 1. Put vehicle into Under Review (simulating post-rental return inspection)
    review_res = client.post(
        "/api/v1/maintenance/vehicle-status",
        json={"vehicle_id": "VH-1038", "status": "Under Review", "notes": "Returning from trip"},
    )
    assert review_res.status_code == 200
    assert review_res.json()["status"] == "Under Review"

    # 2. Send from Under Review to Maintenance with full form payload
    create_res = client.post(
        "/api/v1/maintenance",
        json={
            "vehicle_id": "VH-1038",
            "vehicle": "Royal Enfield Classic 350",
            "registration": "GJ 05 CD 7194",
            "type": "Engine repair",
            "damage_details": "Engine oil seal leak observed during post-ride inspection",
            "start": "2026-11-28",
            "expected": "2026-11-30",
            "cost": 2000.0,
            "payment": "Pending",
            "mechanic_name": "Raj Garage",
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    m_id = created["id"]
    assert created["status"] == "Ongoing"
    assert created["payment"] == "Pending"
    assert created["paid_amount"] == 0.0

    vh_doc = isolated_maintenance_db["vehicles"].find_one({"id": "VH-1038"})
    assert vh_doc is not None
    assert vh_doc["availability"] == "Maintenance"
    exp_doc = isolated_maintenance_db["expenses"].find_one({"id": f"EXP-{m_id}"})
    assert exp_doc is not None
    assert exp_doc["amount"] == 2000.0
    assert exp_doc["paid_amount"] == 0.0
    assert exp_doc["status"] == "Pending"
    assert exp_doc["maintenance_id"] == m_id

    # 3. Record partial decimal payment
    part_res = client.post(
        f"/api/v1/maintenance/{m_id}/payment",
        json={
            "amount": 500.5,
            "method": "UPI",
            "payment_date": "2026-11-28",
            "reference": "UTR-PART-01",
            "notes": "Advance to mechanic",
        },
    )
    assert part_res.status_code == 200
    part_data = part_res.json()
    assert part_data["paid_amount"] == 500.5
    assert part_data["payment"] == "Partially Paid"
    assert part_data["payment_method"] == "UPI"
    assert len(part_data["payment_history"]) == 1

    exp_after_part = isolated_maintenance_db["expenses"].find_one({"id": f"EXP-{m_id}"})
    assert exp_after_part is not None
    assert exp_after_part["paid_amount"] == 500.5
    assert exp_after_part["status"] == "Partially Paid"

    # 4. Verify Finance Overview & Cashflow reflect maintenance without double counting
    overview = client.get("/api/v1/finance/overview").json()
    assert overview["maintenance_costs"] >= 2000.0
    assert overview["paid_maintenance_costs"] >= 500.5
    assert overview["pending_maintenance_costs"] >= 1499.5
    assert round(overview["total_expenses"], 2) == round(
        overview["operating_expenses"] + overview["maintenance_costs"], 2
    )
    cashflow = client.get("/api/v1/finance/cashflow").json()
    assert cashflow["total_outflow"] >= 500.5

    # 5. Record final settlement with revised total cost & mark completed
    final_res = client.post(
        f"/api/v1/maintenance/{m_id}/payment",
        json={
            "amount": 1599.5,
            "final_cost": 2100.0,
            "method": "Cash",
            "payment_date": "2026-11-29",
            "reference": "BILL-FINAL",
            "mark_completed": True,
        },
    )
    assert final_res.status_code == 200
    final_data = final_res.json()
    assert final_data["cost"] == 2100.0
    assert final_data["paid_amount"] == 2100.0
    assert final_data["payment"] == "Paid"
    assert final_data["status"] == "Completed"
    assert len(final_data["payment_history"]) == 2

    vh_after_complete = isolated_maintenance_db["vehicles"].find_one({"id": "VH-1038"})
    assert vh_after_complete is not None
    assert vh_after_complete["availability"] == "Available"

    exp_final = isolated_maintenance_db["expenses"].find_one({"id": f"EXP-{m_id}"})
    assert exp_final is not None
    assert exp_final["amount"] == 2100.0
    assert exp_final["paid_amount"] == 2100.0
    assert exp_final["status"] == "Paid"


def test_maintenance_update_release_to_under_review_and_delete(client, isolated_maintenance_db):
    res = client.post(
        "/api/v1/maintenance",
        json={
            "vehicle_id": "VH-1018",
            "vehicle": "Bajaj Pulsar N160",
            "type": "Brake Repair",
            "damage_details": "Rear disc pad worn out",
            "start": "2026-11-28",
            "cost": 650.0,
            "payment": "Pending",
        },
    )
    assert res.status_code == 201
    m_id = res.json()["id"]

    upd = client.patch(
        f"/api/v1/maintenance/{m_id}",
        json={
            "status": "Completed",
            "vehicle_availability": "Under Review",
            "notes": "Service finished, ready for final hub inspection",
        },
    )
    assert upd.status_code == 200
    assert upd.json()["status"] == "Completed"
    vh_doc = isolated_maintenance_db["vehicles"].find_one({"id": "VH-1018"})
    assert vh_doc is not None
    assert vh_doc["availability"] == "Under Review"

    # Second job deleted -> releases vehicle & removes linked expense
    res2 = client.post(
        "/api/v1/maintenance",
        json={
            "vehicle_id": "VH-1018",
            "vehicle": "Bajaj Pulsar N160",
            "type": "Periodic Service",
            "start": "2026-11-29",
            "cost": 400.0,
        },
    )
    assert res2.status_code == 201
    m_id2 = res2.json()["id"]
    assert isolated_maintenance_db["expenses"].find_one({"id": f"EXP-{m_id2}"}) is not None

    del_res = client.delete(f"/api/v1/maintenance/{m_id2}")
    assert del_res.status_code == 200
    assert isolated_maintenance_db["expenses"].find_one({"id": f"EXP-{m_id2}"}) is None
    vh_after_del = isolated_maintenance_db["vehicles"].find_one({"id": "VH-1018"})
    assert vh_after_del is not None
    assert vh_after_del["availability"] == "Available"
