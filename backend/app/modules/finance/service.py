from __future__ import annotations

import logging
from datetime import datetime, timezone
import time
from typing import Optional, List, Dict, Any

from app.db.mongodb import get_database
from app.modules.finance.schemas import (
    ExpenseCreate,
    ExpenseUpdate,
    ExpenseResponse,
    FinanceOverviewResponse,
    MonthlyFinanceData,
    CategoryExpenseSummary,
    CashflowResponse,
    CashflowMethodSummary,
    PnLStatementResponse,
)

logger = logging.getLogger(__name__)


class FinanceService:
    def __init__(self):
        # In-memory store fallback when MongoDB is unavailable
        self._memory_expenses: Dict[str, Dict[str, Any]] = {}
        self._seed_default_expenses()

    def _get_db(self):
        try:
            return get_database()
        except Exception:
            return None

    def _seed_default_expenses(self):
        initial: list[dict[str, Any]] = [
            {
                "id": "EXP-101",
                "category": "Rent & Operations",
                "title": "Indiranagar Hub Monthly Facility Rent",
                "amount": 35000.0,
                "date": "Oct 05, 2026",
                "payment_method": "Bank Transfer",
                "payee": "Brigade Commercial Properties",
                "reference": "RTGS/SBIN004829103",
                "status": "Paid",
                "notes": "Main operational fleet hub lease installment",
                "created_at": "2026-10-05T10:00:00",
                "updated_at": "2026-10-05T10:00:00",
            },
            {
                "id": "EXP-102",
                "category": "Staff Salaries",
                "title": "Fleet Staff & Operations Associates Salary",
                "amount": 50000.0,
                "date": "Oct 01, 2026",
                "payment_method": "Bank Transfer",
                "payee": "Fleet Operations Team",
                "reference": "SAL/OCT2026/BATCH-1",
                "status": "Paid",
                "notes": "Disbursed to Priya Nair & Dev Patel",
                "created_at": "2026-10-01T09:30:00",
                "updated_at": "2026-10-01T09:30:00",
            },
            {
                "id": "EXP-103",
                "category": "Maintenance",
                "title": "Bulk Spare Parts & Castrol Oil Inventory",
                "amount": 12500.0,
                "date": "Oct 08, 2026",
                "payment_method": "UPI",
                "payee": "Metro Auto Spares & Fluids",
                "reference": "UPI/428610928172",
                "status": "Paid",
                "notes": "10L synthetic engine oil, brake pads, and air filters",
                "created_at": "2026-10-08T14:15:00",
                "updated_at": "2026-10-08T14:15:00",
            },
            {
                "id": "EXP-104",
                "category": "Insurance & Taxes",
                "title": "Commercial Two-Wheeler Insurance Policy Renewal",
                "amount": 8400.0,
                "date": "Sep 28, 2026",
                "payment_method": "Card",
                "payee": "ICICI Lombard General Insurance",
                "reference": "POL/491028471/RNW",
                "status": "Paid",
                "notes": "Comprehensive fleet coverage renewal for Q4",
                "created_at": "2026-09-28T16:00:00",
                "updated_at": "2026-09-28T16:00:00",
            },
            {
                "id": "EXP-105",
                "category": "Fuel",
                "title": "Fleet Testing Petrol & EV Station Recharges",
                "amount": 4800.0,
                "date": "Oct 12, 2026",
                "payment_method": "UPI",
                "payee": "Shell Station Indiranagar",
                "reference": "UPI/428901847192",
                "status": "Paid",
                "notes": "Pre-delivery fuel top-ups and fast charging credits",
                "created_at": "2026-10-12T11:45:00",
                "updated_at": "2026-10-12T11:45:00",
            },
            {
                "id": "EXP-106",
                "category": "Utilities",
                "title": "High-Speed Fiber Broadband & BESCOM Power Bill",
                "amount": 3600.0,
                "date": "Oct 10, 2026",
                "payment_method": "UPI",
                "payee": "Airtel Xstream & BESCOM",
                "reference": "BILL/OCT/491029",
                "status": "Paid",
                "notes": "Hub connectivity and EV battery charging power bills",
                "created_at": "2026-10-10T12:00:00",
                "updated_at": "2026-10-10T12:00:00",
            },
        ]
        for item in initial:
            self._memory_expenses[str(item["id"])] = item

    def create_expense(self, payload: ExpenseCreate, tenant_id: Optional[str] = None) -> ExpenseResponse:
        now_dt = datetime.now(timezone.utc)
        now_str = now_dt.isoformat()
        date_formatted = payload.date or now_dt.strftime("%b %d, %Y")
        exp_id = f"EXP-{int(time.time() * 1000) % 10000:04d}"

        record: Dict[str, Any] = {
            "id": exp_id,
            "category": payload.category.strip(),
            "title": payload.title.strip(),
            "amount": float(payload.amount),
            "date": date_formatted.strip(),
            "payment_method": payload.payment_method.strip(),
            "payee": payload.payee.strip() if payload.payee else None,
            "reference": payload.reference.strip() if payload.reference else None,
            "status": payload.status.strip() if payload.status else "Paid",
            "notes": payload.notes.strip() if payload.notes else None,
            "tenant_id": tenant_id,
            "vendor_id": tenant_id,
            "created_at": now_str,
            "updated_at": now_str,
        }

        # Store in MongoDB
        db = self._get_db()
        if db is not None:
            try:
                db["expenses"].replace_one({"id": exp_id}, {**record, "_id": exp_id}, upsert=True)
            except Exception as exc:
                logger.error("Failed to store expense in MongoDB: %s", exc)

        # In-memory store
        self._memory_expenses[exp_id] = record
        return ExpenseResponse(**record)

    def list_expenses(
        self,
        category: Optional[str] = None,
        status: Optional[str] = None,
        query: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
        tenant_id: Optional[str] = None,
    ) -> List[ExpenseResponse]:
        results: List[Dict[str, Any]] = []

        db = self._get_db()
        if db is not None:
            try:
                mongo_filter: Dict[str, Any] = {}
                if tenant_id:
                    mongo_filter["$or"] = [
                        {"tenant_id": tenant_id},
                        {"vendor_id": tenant_id},
                    ]
                if category and category.lower() != "all":
                    mongo_filter["category"] = category
                if status and status.lower() != "all":
                    mongo_filter["status"] = status
                if query:
                    regex_q = {"$regex": query, "$options": "i"}
                    query_cond = [
                        {"id": regex_q},
                        {"category": regex_q},
                        {"title": regex_q},
                        {"payee": regex_q},
                        {"reference": regex_q},
                    ]
                    if "$or" in mongo_filter:
                        mongo_filter["$and"] = [{"$or": mongo_filter.pop("$or")}, {"$or": query_cond}]
                    else:
                        mongo_filter["$or"] = query_cond

                cursor = db["expenses"].find(mongo_filter).sort("created_at", -1).skip(skip).limit(limit)
                for doc in cursor:
                    doc["id"] = doc.get("id") or str(doc.get("_id"))
                    doc.pop("_id", None)
                    results.append(doc)
            except Exception as exc:
                logger.error("Failed to list expenses from MongoDB: %s", exc)

        # Fallback to in-memory store if DB is unreachable or for unauthenticated test suites
        if not results and (db is None or not tenant_id):
            for item in sorted(self._memory_expenses.values(), key=lambda x: x.get("created_at", ""), reverse=True):
                if tenant_id and (item.get("tenant_id") != tenant_id and item.get("vendor_id") != tenant_id):
                    continue
                if category and category.lower() != "all" and item.get("category", "").lower() != category.lower():
                    continue
                if status and status.lower() != "all" and item.get("status", "").lower() != status.lower():
                    continue
                if query:
                    q_lower = query.lower()
                    target = f"{item.get('id', '')} {item.get('category', '')} {item.get('title', '')} {item.get('payee', '')} {item.get('reference', '')}".lower()
                    if q_lower not in target:
                        continue
                results.append(item)
            results = results[skip: skip + limit]

        return [ExpenseResponse(**item) for item in results]

    def get_expense(self, expense_id: str) -> Optional[ExpenseResponse]:
        db = self._get_db()
        if db is not None:
            try:
                doc = db["expenses"].find_one({"$or": [{"id": expense_id}, {"_id": expense_id}]})
                if doc:
                    doc["id"] = doc.get("id") or str(doc.get("_id"))
                    doc.pop("_id", None)
                    return ExpenseResponse(**doc)
            except Exception:
                pass

        if expense_id in self._memory_expenses:
            return ExpenseResponse(**self._memory_expenses[expense_id])
        return None

    def update_expense(self, expense_id: str, payload: ExpenseUpdate) -> Optional[ExpenseResponse]:
        existing = self.get_expense(expense_id)
        if not existing:
            return None

        update_dict: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc).isoformat()}
        if payload.category is not None:
            update_dict["category"] = payload.category.strip()
        if payload.title is not None:
            update_dict["title"] = payload.title.strip()
        if payload.amount is not None:
            update_dict["amount"] = float(payload.amount)
        if payload.date is not None:
            update_dict["date"] = payload.date.strip()
        if payload.payment_method is not None:
            update_dict["payment_method"] = payload.payment_method.strip()
        if payload.payee is not None:
            update_dict["payee"] = payload.payee.strip()
        if payload.reference is not None:
            update_dict["reference"] = payload.reference.strip()
        if payload.status is not None:
            update_dict["status"] = payload.status.strip()
        if payload.notes is not None:
            update_dict["notes"] = payload.notes.strip()

        db = self._get_db()
        if db is not None:
            try:
                db["expenses"].update_one({"$or": [{"id": expense_id}, {"_id": expense_id}]}, {"$set": update_dict})
            except Exception as exc:
                logger.error("Failed to update expense in MongoDB: %s", exc)

        if expense_id in self._memory_expenses:
            self._memory_expenses[expense_id].update(update_dict)

        return self.get_expense(expense_id) or ExpenseResponse(**{**existing.model_dump(), **update_dict})

    def delete_expense(self, expense_id: str) -> bool:
        db = self._get_db()
        if db is not None:
            try:
                res = db["expenses"].delete_one({"$or": [{"id": expense_id}, {"_id": expense_id}]})
                if res.deleted_count > 0:
                    self._memory_expenses.pop(expense_id, None)
                    return True
            except Exception:
                pass

        if expense_id in self._memory_expenses:
            del self._memory_expenses[expense_id]
            return True
        return False

    @staticmethod
    def _parse_date_ym(raw_date: Optional[str], fallback_iso: Optional[str] = None) -> Optional[tuple[int, int]]:
        for candidate in (raw_date, fallback_iso):
            if not candidate:
                continue
            s = str(candidate).strip()
            try:
                dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
                return (dt.year, dt.month)
            except Exception:
                pass
            for fmt in ("%b %d, %Y", "%Y-%m-%d", "%d %b %Y", "%d-%m-%Y"):
                try:
                    dt = datetime.strptime(s[:20], fmt)
                    return (dt.year, dt.month)
                except Exception:
                    continue
        return None

    def get_overview(self, tenant_id: Optional[str] = None) -> FinanceOverviewResponse:
        # 1. Fetch live payments data
        from app.modules.payments.service import payment_service
        all_payments = payment_service.list_payments(limit=1000, tenant_id=tenant_id)
        valid_payments = [p for p in all_payments if p.status in {"Paid", "Partial"}]

        total_rev = round(sum(float(p.amount or 0.0) for p in valid_payments), 2)
        online_rev = round(sum(float(p.amount or 0.0) for p in valid_payments if p.method in ["UPI", "Card", "Net Banking"]), 2)
        offline_rev = round(sum(float(p.amount or 0.0) for p in valid_payments if p.method in ["Cash", "Bank Transfer"]), 2)

        # 2. Fetch pending customer dues from bookings
        pending_total = 0.0
        try:
            from app.modules.bookings.service import booking_service
            bookings = booking_service.list_bookings(limit=500, tenant_id=tenant_id)
            pending_total = round(sum(float(b.pending or 0.0) for b in bookings if str(b.status).lower() != "cancelled"), 2)
        except Exception:
            pending_total = 0.0

        # 3. Fetch fleet maintenance costs
        maint_records: list[Any] = []
        maint_costs_from_jobs = 0.0
        paid_maint_costs = 0.0
        try:
            from app.modules.maintenance.service import maintenance_service
            maint_records = [
                m for m in maintenance_service.list_maintenance(limit=500, tenant_id=tenant_id)
                if str(getattr(m, "status", "")).lower() != "cancelled"
            ]
            maint_costs_from_jobs = round(sum(float(m.cost or 0.0) for m in maint_records), 2)
            paid_maint_costs = round(
                sum(
                    float(m.paid_amount if getattr(m, "paid_amount", None) is not None else (m.cost if m.payment == "Paid" else 0.0))
                    for m in maint_records
                ),
                2,
            )
        except Exception:
            maint_records = []
            maint_costs_from_jobs = 0.0
            paid_maint_costs = 0.0

        # 4. Fetch operating expenses (and avoid double counting maintenance jobs linked via EXP-MT-*)
        expenses = self.list_expenses(limit=1000, tenant_id=tenant_id)
        linked_maint_ids = {
            str(getattr(e, "maintenance_id", "") or "").strip()
            for e in expenses
            if getattr(e, "maintenance_id", None) or str(e.id).startswith("EXP-MT-")
        }
        for e in expenses:
            if str(e.id).startswith("EXP-MT-"):
                linked_maint_ids.add(str(e.id)[4:])

        manual_maint_expenses = [
            e for e in expenses
            if e.category == "Maintenance"
            and not getattr(e, "maintenance_id", None)
            and not str(e.id).startswith("EXP-MT-")
        ]
        manual_maint_total = round(sum(float(e.amount or 0.0) for e in manual_maint_expenses), 2)
        manual_maint_paid = round(
            sum(
                float(e.paid_amount if getattr(e, "paid_amount", None) is not None else (e.amount if e.status == "Paid" else 0.0))
                for e in manual_maint_expenses
            ),
            2,
        )

        operating_expenses = round(sum(float(e.amount or 0.0) for e in expenses if e.category != "Maintenance"), 2)
        maintenance_costs = round(maint_costs_from_jobs + manual_maint_total, 2)
        paid_maintenance_costs = round(paid_maint_costs + manual_maint_paid, 2)
        pending_maintenance_costs = max(0.0, round(maintenance_costs - paid_maintenance_costs, 2))
        total_expenses = round(operating_expenses + maintenance_costs, 2)

        estimated_net = round(total_rev - total_expenses, 2)
        profit_margin = round((estimated_net / total_rev * 100), 1) if total_rev > 0 else 0.0

        # 5. Dynamic last 6 months comparison chart from live payments, expenses, and maintenance
        now_dt = datetime.now(timezone.utc)
        months_window: list[tuple[int, int, str]] = []
        for i in range(5, -1, -1):
            m = now_dt.month - i
            y = now_dt.year
            while m <= 0:
                m += 12
                y -= 1
            label = datetime(y, m, 1, tzinfo=timezone.utc).strftime("%b")
            months_window.append((y, m, label))

        rev_buckets: dict[tuple[int, int], float] = {(y, m): 0.0 for y, m, _ in months_window}
        exp_buckets: dict[tuple[int, int], float] = {(y, m): 0.0 for y, m, _ in months_window}

        for p in valid_payments:
            ym = self._parse_date_ym(getattr(p, "payment_date", None) or getattr(p, "date", None), getattr(p, "created_at", None))
            if ym and ym in rev_buckets:
                rev_buckets[ym] += float(p.amount or 0.0)

        for e in expenses:
            if e.category == "Maintenance" and (getattr(e, "maintenance_id", None) or str(e.id).startswith("EXP-MT-")):
                continue
            ym = self._parse_date_ym(getattr(e, "date", None), getattr(e, "created_at", None))
            if ym and ym in exp_buckets:
                exp_buckets[ym] += float(e.amount or 0.0)

        for m_rec in maint_records:
            ym = self._parse_date_ym(getattr(m_rec, "paid_at", None) or getattr(m_rec, "start", None), getattr(m_rec, "created_at", None))
            if ym and ym in exp_buckets:
                exp_buckets[ym] += float(m_rec.cost or 0.0)

        # Ensure totals with non-matching legacy dates land in current month rather than dropping silently
        current_ym = (now_dt.year, now_dt.month)
        if sum(rev_buckets.values()) == 0 and total_rev > 0 and current_ym in rev_buckets:
            rev_buckets[current_ym] = total_rev
        if sum(exp_buckets.values()) == 0 and total_expenses > 0 and current_ym in exp_buckets:
            exp_buckets[current_ym] = total_expenses

        monthly_trend: List[MonthlyFinanceData] = []
        for y, m, label in months_window:
            exact_r = round(rev_buckets[(y, m)], 2)
            exact_e = round(exp_buckets[(y, m)], 2)
            monthly_trend.append(
                MonthlyFinanceData(
                    label=label,
                    month_number=m,
                    year=y,
                    revenue=round(exact_r / 1000, 2),
                    expenses=round(exact_e / 1000, 2),
                    exact_revenue=exact_r,
                    exact_expenses=exact_e,
                    net_profit=round(exact_r - exact_e, 2),
                )
            )

        # 6. Calculate Category breakdown
        cat_map: Dict[str, Dict[str, Any]] = {}
        maint_count = len(maint_records) + len(manual_maint_expenses)
        if maintenance_costs > 0 or maint_count > 0:
            cat_map["Maintenance"] = {"amount": maintenance_costs, "count": maint_count}

        for e in expenses:
            if e.category == "Maintenance":
                continue
            cat = e.category
            if cat not in cat_map:
                cat_map[cat] = {"amount": 0.0, "count": 0}
            cat_map[cat]["amount"] += float(e.amount or 0.0)
            cat_map[cat]["count"] += 1

        expense_breakdown: List[CategoryExpenseSummary] = []
        for cat_name, cat_data in sorted(cat_map.items(), key=lambda x: x[1]["amount"], reverse=True):
            pct = round((cat_data["amount"] / total_expenses * 100), 1) if total_expenses > 0 else 0.0
            expense_breakdown.append(
                CategoryExpenseSummary(
                    category=cat_name,
                    amount=round(cat_data["amount"], 2),
                    percentage=pct,
                    count=cat_data["count"],
                )
            )

        return FinanceOverviewResponse(
            total_revenue=total_rev,
            online_revenue=online_rev,
            offline_revenue=offline_rev,
            pending_receivables=pending_total,
            total_expenses=total_expenses,
            operating_expenses=operating_expenses,
            maintenance_costs=maintenance_costs,
            paid_maintenance_costs=paid_maintenance_costs,
            pending_maintenance_costs=pending_maintenance_costs,
            estimated_net=estimated_net,
            profit_margin_pct=profit_margin,
            comparison_chart=monthly_trend,
            expense_breakdown=expense_breakdown,
            recent_transactions_count=len(valid_payments),
            total_expense_records=len(expenses),
        )

    def get_cashflow(self, tenant_id: Optional[str] = None) -> CashflowResponse:
        from app.modules.payments.service import payment_service
        from app.modules.maintenance.service import maintenance_service

        payments = payment_service.list_payments(limit=1000, tenant_id=tenant_id)
        expenses = self.list_expenses(limit=1000, tenant_id=tenant_id)
        maint_records = maintenance_service.list_maintenance(limit=500, tenant_id=tenant_id)

        methods = ["UPI", "Cash", "Card", "Bank Transfer"]
        method_map: Dict[str, CashflowMethodSummary] = {
            m: CashflowMethodSummary(inflow=0.0, outflow=0.0, net=0.0) for m in methods
        }

        total_inflow = 0.0
        for p in payments:
            if p.status != "Refunded":
                amt = float(p.amount or 0.0)
                total_inflow += amt
                m = p.method if p.method in method_map else "UPI"
                method_map[m].inflow += amt

        total_outflow = 0.0
        synced_maint_ids: set[str] = set()
        for e in expenses:
            if getattr(e, "maintenance_id", None):
                synced_maint_ids.add(str(e.maintenance_id))
            elif str(e.id).startswith("EXP-MT-"):
                synced_maint_ids.add(str(e.id)[4:])

            if e.status == "Paid":
                out_amt = float(e.amount or 0.0)
            elif e.status == "Partially Paid":
                out_amt = float(getattr(e, "paid_amount", 0.0) or 0.0)
            else:
                out_amt = 0.0

            if out_amt > 0:
                total_outflow += out_amt
                m = e.payment_method if e.payment_method in method_map else "Bank Transfer"
                method_map[m].outflow += out_amt

        # Include paid amounts from legacy maintenance records that don't have a linked EXP-MT-* record
        for m_rec in maint_records:
            if str(m_rec.status).lower() == "cancelled" or str(m_rec.id) in synced_maint_ids:
                continue
            paid_amt = float(m_rec.paid_amount if getattr(m_rec, "paid_amount", None) is not None else (m_rec.cost if m_rec.payment == "Paid" else 0.0))
            if paid_amt > 0:
                total_outflow += paid_amt
                pm = (getattr(m_rec, "payment_method", None) or "Cash")
                pm = pm if pm in method_map else "Cash"
                method_map[pm].outflow += paid_amt

        for m in methods:
            method_map[m].inflow = round(method_map[m].inflow, 2)
            method_map[m].outflow = round(method_map[m].outflow, 2)
            method_map[m].net = round(method_map[m].inflow - method_map[m].outflow, 2)

        return CashflowResponse(
            total_inflow=round(total_inflow, 2),
            total_outflow=round(total_outflow, 2),
            net_cashflow=round(total_inflow - total_outflow, 2),
            by_method=method_map,
        )

    def get_pnl(self, tenant_id: Optional[str] = None) -> PnLStatementResponse:
        overview = self.get_overview(tenant_id=tenant_id)
        expenses = self.list_expenses(limit=1000, tenant_id=tenant_id)

        # Categorize operational expenses
        hub_rent = round(sum(float(e.amount or 0.0) for e in expenses if "rent" in e.category.lower() or "hub" in e.category.lower()), 2)
        salaries = round(sum(float(e.amount or 0.0) for e in expenses if "salar" in e.category.lower() or "staff" in e.category.lower()), 2)
        fuel = round(sum(float(e.amount or 0.0) for e in expenses if "fuel" in e.category.lower() or "battery" in e.category.lower()), 2)
        insurance = round(sum(float(e.amount or 0.0) for e in expenses if "insurance" in e.category.lower() or "tax" in e.category.lower()), 2)
        other = round(sum(float(e.amount or 0.0) for e in expenses if e.category.lower() not in ["maintenance", "staff salaries", "rent & operations", "fuel", "insurance & taxes"]), 2)

        gross_rev = overview.total_revenue
        total_opex = overview.total_expenses
        net_inc = round(gross_rev - total_opex, 2)
        margin = round((net_inc / gross_rev * 100), 1) if gross_rev > 0 else 0.0

        return PnLStatementResponse(
            period="FY 2026-27 (Current Period)",
            gross_rental_revenue=gross_rev,
            other_income=0.0,
            total_revenue=gross_rev,
            fleet_maintenance_costs=overview.maintenance_costs,
            hub_rent_and_operations=hub_rent,
            staff_salaries=salaries,
            fuel_and_logistics=fuel,
            insurance_and_compliance=insurance,
            other_expenses=other,
            total_operating_expenses=total_opex,
            net_operating_income=net_inc,
            operating_margin_pct=margin,
        )


finance_service = FinanceService()

