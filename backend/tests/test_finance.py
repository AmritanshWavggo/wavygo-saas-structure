from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_finance_overview():
    response = client.get("/api/v1/finance/overview")
    assert response.status_code == 200
    data = response.json()
    assert "total_revenue" in data
    assert "total_expenses" in data
    assert "estimated_net" in data
    assert "profit_margin_pct" in data
    assert "comparison_chart" in data
    assert isinstance(data["comparison_chart"], list)
    assert len(data["comparison_chart"]) >= 6
    assert "expense_breakdown" in data
    assert isinstance(data["expense_breakdown"], list)


def test_finance_cashflow():
    response = client.get("/api/v1/finance/cashflow")
    assert response.status_code == 200
    data = response.json()
    assert "total_inflow" in data
    assert "total_outflow" in data
    assert "net_cashflow" in data
    assert "by_method" in data
    assert "UPI" in data["by_method"]


def test_finance_pnl():
    response = client.get("/api/v1/finance/pnl")
    assert response.status_code == 200
    data = response.json()
    assert "period" in data
    assert "total_revenue" in data
    assert "total_operating_expenses" in data
    assert "net_operating_income" in data
    assert "operating_margin_pct" in data


def test_expenses_crud():
    # 1. Create Expense
    payload = {
        "category": "Maintenance",
        "title": "Brake shoe replacement for Activa",
        "amount": 750.0,
        "payment_method": "UPI",
        "payee": "Speedway Garage",
        "reference": "UPI/9876543210",
        "notes": "Emergency brake shoe replacement",
    }
    create_res = client.post("/api/v1/finance/expenses", json=payload)
    assert create_res.status_code == 201
    created_expense = create_res.json()
    exp_id = created_expense["id"]
    assert exp_id.startswith("EXP-")
    assert created_expense["title"] == "Brake shoe replacement for Activa"
    assert created_expense["amount"] == 750.0
    assert created_expense["category"] == "Maintenance"

    # 2. Get Expense by ID
    get_res = client.get(f"/api/v1/finance/expenses/{exp_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == exp_id

    # 3. List Expenses
    list_res = client.get("/api/v1/finance/expenses")
    assert list_res.status_code == 200
    expenses = list_res.json()
    assert isinstance(expenses, list)
    assert any(e["id"] == exp_id for e in expenses)

    # 4. Update Expense
    update_res = client.patch(
        f"/api/v1/finance/expenses/{exp_id}",
        json={"amount": 800.0, "status": "Paid", "notes": "Updated price with tax"},
    )
    assert update_res.status_code == 200
    assert update_res.json()["amount"] == 800.0
    assert update_res.json()["notes"] == "Updated price with tax"

    # 5. Delete Expense
    del_res = client.delete(f"/api/v1/finance/expenses/{exp_id}")
    assert del_res.status_code == 200
    assert del_res.json()["success"] is True

    # 6. Verify Deleted
    get_after_del = client.get(f"/api/v1/finance/expenses/{exp_id}")
    assert get_after_del.status_code == 404


def test_finance_overview_deduplicates_linked_maintenance_expenses(monkeypatch):
    import mongomock

    tenant_id = "test-tenant-finance-1"
    mock_db = mongomock.MongoClient()["finance_maint_dedup"]
    mock_db["payments"].insert_one({
        "id": "PAY-001",
        "booking": "BK-TEST-01",
        "customer": "Ravi Kumar",
        "amount": 5000.0,
        "method": "UPI",
        "status": "Paid",
        "date": "2026-11-28",
        "tenant_id": tenant_id,
        "vendor_id": tenant_id,
        "created_at": "2026-11-28T10:00:00",
        "updated_at": "2026-11-28T10:00:00",
    })
    mock_db["maintenance"].insert_one({
        "id": "MT-901",
        "vehicle": "Honda Activa 6G",
        "type": "Periodic Service",
        "cost": 1200.0,
        "paid_amount": 400.0,
        "payment": "Partially Paid",
        "payment_method": "UPI",
        "status": "Ongoing",
        "start": "2026-11-28",
        "tenant_id": tenant_id,
        "created_at": "2026-11-28T10:00:00",
        "updated_at": "2026-11-28T10:00:00",
    })
    # Linked expense auto-created by maintenance sync
    mock_db["expenses"].insert_one({
        "id": "EXP-MT-901",
        "category": "Maintenance",
        "title": "Maintenance: Honda Activa 6G",
        "amount": 1200.0,
        "paid_amount": 400.0,
        "payment_method": "UPI",
        "status": "Partially Paid",
        "date": "2026-11-28",
        "maintenance_id": "MT-901",
        "tenant_id": tenant_id,
        "vendor_id": tenant_id,
        "created_at": "2026-11-28T10:00:00",
        "updated_at": "2026-11-28T10:00:00",
    })
    # Regular non-maintenance expense
    mock_db["expenses"].insert_one({
        "id": "EXP-OP-01",
        "category": "Fuel",
        "title": "Hub fuel top-up",
        "amount": 300.0,
        "payment_method": "Cash",
        "status": "Paid",
        "date": "2026-11-28",
        "tenant_id": tenant_id,
        "vendor_id": tenant_id,
        "created_at": "2026-11-28T10:00:00",
        "updated_at": "2026-11-28T10:00:00",
    })

    monkeypatch.setattr("app.modules.finance.router._get_tenant_id", lambda request: tenant_id)
    monkeypatch.setattr("app.modules.finance.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.payments.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.maintenance.service.get_database", lambda: mock_db)
    monkeypatch.setattr("app.modules.bookings.service.get_database", lambda: mock_db)

    ov_res = client.get("/api/v1/finance/overview")
    assert ov_res.status_code == 200, ov_res.text
    overview = ov_res.json()
    assert overview["total_revenue"] == 5000.0
    assert overview["maintenance_costs"] == 1200.0
    assert overview["paid_maintenance_costs"] == 400.0
    assert overview["pending_maintenance_costs"] == 800.0
    assert overview["operating_expenses"] == 300.0
    assert overview["total_expenses"] == 1500.0
    assert overview["estimated_net"] == 3500.0

    cashflow = client.get("/api/v1/finance/cashflow").json()
    assert cashflow["total_inflow"] == 5000.0
    assert cashflow["total_outflow"] == 700.0
    assert cashflow["net_cashflow"] == 4300.0

