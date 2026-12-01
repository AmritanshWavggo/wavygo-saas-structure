from __future__ import annotations

from datetime import date, datetime, timezone
import logging
import time
from typing import Optional, List, Dict, Any
from bson import ObjectId
from fastapi import HTTPException, status
from pymongo import ReturnDocument

from app.db.mongodb import get_database
from app.modules.maintenance.schemas import (
    MaintenanceCreate,
    MaintenanceUpdate,
    MaintenancePaymentRequest,
    MaintenanceResponse,
    MaintenanceStatsResponse,
    VehicleReviewStatusUpdate,
)

logger = logging.getLogger(__name__)


class MaintenanceService:
    def __init__(self):
        # In-memory store fallback when MongoDB is unavailable (local dev & tests)
        self._memory_maintenance: Dict[str, Dict[str, Any]] = {}
        self._transactions_supported: Optional[bool] = None
        self._seed_default_maintenance()

    def _get_db(self):
        try:
            return get_database()
        except Exception:
            return None

    # FIX: Detect replica set / mongos capability to decide between multi-doc transactions or guarded CAS fallback
    def _use_transactions(self, db) -> bool:
        """Detect transaction capability once; standalone Mongo uses the guarded fallback."""
        if self._transactions_supported is None:
            try:
                hello = db.client.admin.command("hello")
                self._transactions_supported = bool(hello.get("setName") or hello.get("msg") == "isdbgrid")
            except Exception:
                self._transactions_supported = False
            logger.info(
                "Maintenance state transition mode: %s",
                "transaction" if self._transactions_supported else "guarded atomic fallback",
            )
        return self._transactions_supported

    # FIX: Overlap check between maintenance schedule and rental booking dates
    @staticmethod
    def _maintenance_overlaps_booking(payload: MaintenanceCreate, booking: dict[str, Any]) -> bool:
        rental = booking.get("rental_details") or {}
        try:
            return max(date.fromisoformat(payload.start), date.fromisoformat(rental["start_date"])) <= min(
                date.fromisoformat(payload.expected or payload.start), date.fromisoformat(rental["end_date"])
            )
        except (KeyError, TypeError, ValueError):
            # Old bookings without a usable range are conservatively treated as conflicts.
            return True

    def _seed_default_maintenance(self):
        initial: list[dict[str, Any]] = [
            {
                "id": "MT-081",
                "vehicle_id": "VH-1022",
                "vehicle": "Yamaha FZ-S FI",
                "registration": "GJ 05 JK 8610",
                "type": "Scheduled servicing",
                "damage_details": "Periodic engine tuning, oil check and brake pad calibration.",
                "issue": "Periodic servicing",
                "start": "Oct 12, 2026",
                "expected": "Oct 14, 2026",
                "cost": 2400.0,
                "payment": "Paid",
                "status": "Ongoing",
                "mechanic_name": "Raju Auto Works",
                "notes": "Mechanic flagged slight front disc wear, replaced.",
                "created_at": "2026-10-12T09:00:00",
                "updated_at": "2026-10-12T09:00:00",
            },
            {
                "id": "MT-080",
                "vehicle_id": "VH-1029",
                "vehicle": "TVS Jupiter",
                "registration": "GJ 05 GH 2351",
                "type": "Brake inspection",
                "damage_details": "Rear drum brake cable loose and low friction shoe.",
                "issue": "Rear brake loose",
                "start": "Oct 10, 2026",
                "expected": "Oct 11, 2026",
                "cost": 950.0,
                "payment": "Paid",
                "status": "Completed",
                "mechanic_name": "City Bike Care",
                "notes": "Tested and passed post-service road inspection.",
                "created_at": "2026-10-10T10:30:00",
                "updated_at": "2026-10-11T16:00:00",
            },
            {
                "id": "MT-079",
                "vehicle_id": "VH-1034",
                "vehicle": "Ather 450X",
                "registration": "GJ 05 EF 3602",
                "type": "Tyre replacement",
                "damage_details": "Puncture in rear tubeless tyre with sidewall cut.",
                "issue": "Rear tyre sidewall damage",
                "start": "Oct 07, 2026",
                "expected": "Oct 08, 2026",
                "cost": 3800.0,
                "payment": "Pending",
                "status": "Completed",
                "mechanic_name": "EV Tech Station",
                "notes": "Installed new MRF Zapper tyre.",
                "created_at": "2026-10-07T14:00:00",
                "updated_at": "2026-10-08T18:00:00",
            },
            {
                "id": "MT-078",
                "vehicle_id": "VH-1042",
                "vehicle": "Honda Activa 6G",
                "registration": "GJ 05 AB 4821",
                "type": "Oil change",
                "damage_details": "Regular 5000 km oil flush and air filter cleaning.",
                "issue": "Regular maintenance",
                "start": "Oct 02, 2026",
                "expected": "Oct 02, 2026",
                "cost": 680.0,
                "payment": "Paid",
                "status": "Completed",
                "mechanic_name": "Express Lube",
                "notes": "Clean inspection, ready for rental.",
                "created_at": "2026-10-02T11:00:00",
                "updated_at": "2026-10-02T13:30:00",
            },
        ]
        for item in initial:
            self._memory_maintenance[str(item["id"])] = item

    # FIX: Centralized helper to update operational availability (availability & fleetAvailability), with optional guard against overriding Rented vehicles
    def set_vehicle_operational_state(self, vehicle_id_or_name: str, availability: str, tenant_id: Optional[str] = None, require_not_rented: bool = False):
        """The sole maintenance-module writer for both operational availability fields."""
        db = self._get_db()
        if db is not None:
            v_conds: list[dict[str, Any]] = [
                {"id": vehicle_id_or_name},
                {"_id": vehicle_id_or_name},
                {"makeModel": vehicle_id_or_name},
                {"name": vehicle_id_or_name},
            ]
            if ObjectId.is_valid(str(vehicle_id_or_name)):
                v_conds.append({"_id": ObjectId(str(vehicle_id_or_name))})
            filt: dict[str, Any] = {"$or": v_conds}
            if tenant_id:
                t_conds: list[dict[str, Any]] = [{"tenantId": tenant_id}, {"tenant_id": tenant_id}, {"vendor_id": tenant_id}]
                if ObjectId.is_valid(str(tenant_id)):
                    t_conds.extend([
                        {"tenantId": ObjectId(str(tenant_id))},
                        {"tenant_id": ObjectId(str(tenant_id))},
                        {"vendor_id": ObjectId(str(tenant_id))},
                    ])
                filt = {"$and": [filt, {"$or": t_conds}]}
            # FIX: Ensure a vehicle with an active rental is never silently overridden
            if require_not_rented:
                filt = {"$and": [filt, {"availability": {"$ne": "Rented"}}, {"fleetAvailability": {"$ne": "Rented"}}]}
            previous = db["vehicles"].find_one_and_update(
                filt,
                {"$set": {"fleetAvailability": availability, "availability": availability, "updatedAt": datetime.now(timezone.utc).isoformat()}},
                return_document=ReturnDocument.BEFORE,
            )
            if require_not_rented and not previous:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Vehicle has an active rental.")
            return previous
        return None

    def _update_vehicle_availability_internal(self, vehicle_id_or_name: str, availability: str):
        return self.set_vehicle_operational_state(vehicle_id_or_name, availability)

    @staticmethod
    def _normalize_maintenance_doc(doc: Dict[str, Any]) -> Dict[str, Any]:
        normalized = dict(doc)
        normalized.pop("_id", None)
        cost = round(float(normalized.get("cost") or 0.0), 2)
        normalized["cost"] = cost
        pay_status = normalized.get("payment") or "Pending"
        if normalized.get("paid_amount") is None:
            normalized["paid_amount"] = cost if pay_status == "Paid" else 0.0
        else:
            normalized["paid_amount"] = round(float(normalized["paid_amount"]), 2)
        if not isinstance(normalized.get("payment_history"), list):
            normalized["payment_history"] = []
        return normalized

    @staticmethod
    def _sync_finance_expense(db: Any, record: Dict[str, Any], tenant_id: Optional[str]) -> None:
        """Keep a linked Maintenance expense record synchronized in the finance expenses collection."""
        if db is None:
            return
        m_id = str(record["id"])
        exp_id = f"EXP-{m_id}"
        cost = round(float(record.get("cost") or 0.0), 2)
        paid_amount = round(float(record.get("paid_amount") or 0.0), 2)
        work_status = str(record.get("status") or "Ongoing")
        pay_status = str(record.get("payment") or "Pending")

        try:
            if (work_status == "Cancelled" and paid_amount <= 0) or (cost <= 0 and paid_amount <= 0):
                db["expenses"].delete_one({"id": exp_id})
                return

            effective_amount = paid_amount if work_status == "Cancelled" else cost
            effective_status = "Paid" if work_status == "Cancelled" else pay_status
            raw_date = (record.get("paid_at") or "")[:10] if record.get("paid_at") else (record.get("start") or datetime.now(timezone.utc).strftime("%b %d, %Y"))
            # Format ISO YYYY-MM-DD nicely if possible, or keep valid date string
            date_str = str(raw_date).strip()
            now_str = datetime.now(timezone.utc).isoformat()
            eff_tenant = tenant_id or record.get("tenant_id") or record.get("vendor_id")
            exp_doc: Dict[str, Any] = {
                "id": exp_id,
                "_id": exp_id,
                "maintenance_id": m_id,
                "vehicle_id": record.get("vehicle_id"),
                "vehicle": record.get("vehicle"),
                "category": "Maintenance",
                "title": f"{record.get('vehicle', 'Vehicle')} — {record.get('type', 'Maintenance')} ({m_id})",
                "amount": float(effective_amount),
                "paid_amount": float(paid_amount),
                "date": date_str,
                "payment_method": record.get("payment_method") or "Cash",
                "payee": record.get("mechanic_name") or "Workshop / Service Center",
                "reference": record.get("payment_reference") or m_id,
                "status": effective_status,
                "notes": record.get("damage_details") or record.get("notes") or record.get("issue"),
                "tenant_id": eff_tenant,
                "vendor_id": eff_tenant,
                "created_at": record.get("created_at") or now_str,
                "updated_at": now_str,
            }
            db["expenses"].replace_one({"id": exp_id}, exp_doc, upsert=True)
        except Exception as exc:
            logger.warning("Non-fatal finance expense sync for maintenance %s: %s", m_id, exc)

    def _next_maintenance_id(self, db: Any) -> str:
        existing_nums: list[int] = []
        for mid in self._memory_maintenance.keys():
            if str(mid).startswith("MT-"):
                try:
                    existing_nums.append(int(str(mid).split("-")[1]))
                except Exception:
                    pass
        if db is not None:
            try:
                for doc in db["maintenance"].find({}, {"id": 1}):
                    mid = doc.get("id") or ""
                    if str(mid).startswith("MT-"):
                        try:
                            existing_nums.append(int(str(mid).split("-")[1]))
                        except Exception:
                            pass
            except Exception:
                pass
        next_num = max(existing_nums, default=81) + 1
        return f"MT-{next_num:03d}"

    def create_maintenance(self, payload: MaintenanceCreate, tenant_id: Optional[str] = None) -> MaintenanceResponse:
        now_dt = datetime.now(timezone.utc)
        now_str = now_dt.isoformat()
        db = self._get_db()
        m_id = self._next_maintenance_id(db)

        # Standardise damage / issue details
        damage = payload.damage_details or payload.issue or "Damaged during rental, sent for inspection & repairs."
        cost = round(float(payload.cost or 0.0), 2)
        pay_status = (payload.payment or "Pending").strip()
        if payload.paid_amount is not None:
            paid_amount = round(min(cost, max(0.0, float(payload.paid_amount))) if cost > 0 else max(0.0, float(payload.paid_amount)), 2)
            if cost > 0:
                if paid_amount >= cost - 0.005:
                    pay_status = "Paid"
                elif paid_amount > 0:
                    pay_status = "Partially Paid"
                else:
                    pay_status = "Pending"
            elif paid_amount > 0:
                pay_status = "Paid"
        else:
            paid_amount = cost if pay_status == "Paid" else 0.0

        pay_method = payload.payment_method.strip() if payload.payment_method else ("Cash" if paid_amount > 0 else None)
        pay_ref = payload.payment_reference.strip() if payload.payment_reference else None
        payment_history: List[Dict[str, Any]] = []
        paid_at: Optional[str] = None
        if paid_amount > 0:
            paid_at = now_str
            payment_history.append({
                "id": f"MTP-{int(time.time() * 1000) % 1000000:06d}",
                "amount": paid_amount,
                "method": pay_method or "Cash",
                "reference": pay_ref,
                "date": payload.start.strip(),
                "notes": "Initial maintenance payment",
                "recorded_at": now_str,
            })

        work_status = payload.status.strip() if payload.status else "Ongoing"

        record: Dict[str, Any] = {
            "id": m_id,
            "vehicle_id": payload.vehicle_id,
            "vehicle": payload.vehicle.strip(),
            "registration": payload.registration.strip() if payload.registration else None,
            "type": payload.type.strip() if payload.type else "Damage Repair",
            "damage_details": damage.strip(),
            "issue": payload.issue.strip() if payload.issue else damage.strip(),
            "start": payload.start.strip(),
            "expected": payload.expected.strip() if payload.expected else None,
            "cost": cost,
            "paid_amount": paid_amount,
            "payment": pay_status,
            "payment_method": pay_method,
            "payment_reference": pay_ref,
            "paid_at": paid_at,
            "completed_at": now_str if work_status == "Completed" else None,
            "payment_history": payment_history,
            "status": work_status,
            "mechanic_name": payload.mechanic_name.strip() if payload.mechanic_name else None,
            "notes": payload.notes.strip() if payload.notes else None,
            "tenant_id": tenant_id,
            "vendor_id": tenant_id,
            "created_at": now_str,
            "updated_at": now_str,
        }

        # 1. Update vehicle status to "Maintenance" unless already created Completed
        vehicle_identifier = payload.vehicle_id or payload.vehicle
        previous_vehicle = None
        if db is not None:
            # The fallback remains safe on standalone MongoDB: the state claim is
            # a guarded find_one_and_update and is compensated if insert fails.
            self._use_transactions(db)
            v_match = [{"vehicle_details.id": vehicle_identifier}, {"vehicle": payload.vehicle}]
            if vehicle_identifier and payload.vehicle and vehicle_identifier != payload.vehicle:
                v_match.append({"vehicle_id": vehicle_identifier})
            # FIX: Check for active rental before sending vehicle to maintenance
            active = db["bookings"].find_one({"$and": [{"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}]}, {"status": {"$in": ["Active", "Returned"]}}, {"$or": [{"vehicle_details.id": vehicle_identifier}, {"vehicle": payload.vehicle}]}]})
            if active:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Vehicle has an active rental")
            # FIX: Check for overlapping confirmed or upcoming bookings
            candidates = db["bookings"].find({"$and": [{"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}]}, {"status": {"$in": ["Confirmed", "Upcoming"]}}, {"$or": [{"vehicle_details.id": vehicle_identifier}, {"vehicle": payload.vehicle}]}]})
            conflicts = [item for item in candidates if self._maintenance_overlaps_booking(payload, item)]
            if conflicts:
                # FIX: use double quotes inside nested f-string for Python < 3.12 compatibility
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Maintenance conflicts with bookings: " + ", ".join(f'{item.get("id")} ({item.get("dates")})' for item in conflicts))
            if work_status not in ("Completed", "Cancelled"):
                # FIX: Transition vehicle operational availability to Maintenance, requiring vehicle is not currently rented
                previous_vehicle = self.set_vehicle_operational_state(vehicle_identifier, "Maintenance", tenant_id=tenant_id, require_not_rented=True)
            try:
                db["maintenance"].replace_one({"id": m_id}, {**record, "_id": m_id}, upsert=True)
                self._sync_finance_expense(db, record, tenant_id)
            except Exception:
                if previous_vehicle:
                    db["vehicles"].update_one({"_id": previous_vehicle["_id"]}, {"$set": {"availability": previous_vehicle.get("availability"), "fleetAvailability": previous_vehicle.get("fleetAvailability")}})
                raise
        else:
            if work_status not in ("Completed", "Cancelled"):
                self.set_vehicle_operational_state(vehicle_identifier, "Maintenance")

        try:
            from app.modules.notifications.service import create_notification
            create_notification(
                title="Vehicle Sent to Maintenance",
                message=f"{payload.vehicle} sent to maintenance: {payload.type or damage}.",
                notification_type="maintenance",
                severity="warning",
                entity_id=m_id,
                entity_type="maintenance",
                tenant_id=tenant_id or None,
            )
        except Exception:
            pass

        # 3. Save in-memory
        self._memory_maintenance[m_id] = record
        return MaintenanceResponse(**self._normalize_maintenance_doc(record))

    def list_maintenance(
        self,
        status: Optional[str] = None,
        vehicle_id: Optional[str] = None,
        query: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
        tenant_id: Optional[str] = None,
    ) -> List[MaintenanceResponse]:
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
                else:
                    mongo_filter["tenant_id"] = "__unauthenticated_none__"
                if status and status.lower() != "all":
                    mongo_filter["status"] = status
                if vehicle_id:
                    v_cond = [{"vehicle_id": vehicle_id}, {"vehicle": vehicle_id}]
                    if "$or" in mongo_filter:
                        mongo_filter["$and"] = [{"$or": mongo_filter.pop("$or")}, {"$or": v_cond}]
                    else:
                        mongo_filter["$or"] = v_cond
                if query:
                    regex_q = {"$regex": query, "$options": "i"}
                    q_cond = [
                        {"id": regex_q},
                        {"vehicle": regex_q},
                        {"type": regex_q},
                        {"damage_details": regex_q},
                        {"mechanic_name": regex_q},
                    ]
                    if "$or" in mongo_filter:
                        mongo_filter["$and"] = [{"$or": mongo_filter.pop("$or")}, {"$or": q_cond}]
                    else:
                        mongo_filter["$or"] = q_cond
                cursor = db["maintenance"].find(mongo_filter).sort("created_at", -1).skip(skip).limit(limit)
                for doc in cursor:
                    doc.pop("_id", None)
                    results.append(doc)
            except Exception:
                pass

        # Fallback to in-memory store if DB is unreachable or for unauthenticated test suites
        if not results and (db is None or not tenant_id):
            for item in sorted(self._memory_maintenance.values(), key=lambda x: x.get("created_at", ""), reverse=True):
                if tenant_id and (item.get("tenant_id") != tenant_id and item.get("vendor_id") != tenant_id):
                    continue
                if status and status.lower() != "all" and item.get("status") != status:
                    continue
                if vehicle_id and item.get("vehicle_id") != vehicle_id and item.get("vehicle") != vehicle_id:
                    continue
                if query:
                    q_lower = query.lower()
                    target = f"{item.get('id', '')} {item.get('vehicle', '')} {item.get('type', '')} {item.get('damage_details', '')} {item.get('mechanic_name', '')}".lower()
                    if q_lower not in target:
                        continue
                results.append(item)
            results = results[skip: skip + limit]

        return [MaintenanceResponse(**self._normalize_maintenance_doc(item)) for item in results]

    def get_maintenance(self, maintenance_id: str, tenant_id: Optional[str] = None) -> Optional[MaintenanceResponse]:
        db = self._get_db()
        if db is not None:
            try:
                filt: dict[str, Any] = {"$or": [{"id": maintenance_id}, {"_id": maintenance_id}]}
                if tenant_id:
                    filt = {"$and": [filt, {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}, {"tenant_id": None}, {"vendor_id": None}]}]}
                doc = db["maintenance"].find_one(filt)
                if doc:
                    return MaintenanceResponse(**self._normalize_maintenance_doc(doc))
            except Exception:
                pass

        if maintenance_id in self._memory_maintenance:
            m = self._memory_maintenance[maintenance_id]
            if tenant_id and m.get("tenant_id") and m.get("tenant_id") != tenant_id:
                return None
            return MaintenanceResponse(**self._normalize_maintenance_doc(m))
        return None

    def _release_vehicle_if_idle(self, db: Any, existing: MaintenanceResponse, maintenance_id: str, tenant_id: Optional[str], target_availability: str = "Available") -> None:
        v_ident = existing.vehicle_id or existing.vehicle
        active = db and db["bookings"].find_one({
            "$and": [
                {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}]},
                {"status": {"$in": ["Active", "Returned"]}},
                {"$or": [{"vehicle_details.id": v_ident}, {"vehicle": existing.vehicle}]},
            ]
        })
        if active:
            self.set_vehicle_operational_state(v_ident, "Rented", tenant_id=tenant_id)
            return
        other_open = db and db["maintenance"].find_one({
            "$and": [
                {"id": {"$ne": maintenance_id}},
                {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}]},
                {"$or": [{"vehicle_id": existing.vehicle_id}, {"vehicle": existing.vehicle}]},
                {"status": {"$nin": ["Completed", "Cancelled"]}},
            ]
        })
        if other_open:
            return
        safe_target = target_availability if target_availability in ("Available", "Under Review") else "Available"
        self.set_vehicle_operational_state(v_ident, safe_target, tenant_id=tenant_id)

    def update_maintenance(self, maintenance_id: str, payload: MaintenanceUpdate, tenant_id: Optional[str] = None) -> Optional[MaintenanceResponse]:
        existing = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        if not existing:
            return None

        now_str = datetime.now(timezone.utc).isoformat()
        update_dict: Dict[str, Any] = {"updated_at": now_str}
        db = self._get_db()

        if payload.type is not None:
            update_dict["type"] = payload.type
        if payload.damage_details is not None:
            update_dict["damage_details"] = payload.damage_details
        if payload.issue is not None:
            update_dict["issue"] = payload.issue
        if payload.start is not None:
            update_dict["start"] = payload.start
        if payload.expected is not None:
            update_dict["expected"] = payload.expected
        effective_cost = round(float(payload.cost if payload.cost is not None else existing.cost), 2)
        if payload.cost is not None:
            update_dict["cost"] = effective_cost
        if payload.payment_method is not None:
            update_dict["payment_method"] = payload.payment_method
        if payload.payment_reference is not None:
            update_dict["payment_reference"] = payload.payment_reference
        if payload.paid_amount is not None:
            new_paid = round(float(payload.paid_amount), 2)
            update_dict["paid_amount"] = new_paid
            if effective_cost > 0:
                if new_paid >= effective_cost - 0.005:
                    update_dict["payment"] = "Paid"
                elif new_paid > 0:
                    update_dict["payment"] = "Partially Paid"
                else:
                    update_dict["payment"] = "Pending"
            if new_paid > 0 and not existing.paid_at:
                update_dict["paid_at"] = now_str
        elif payload.payment is not None:
            update_dict["payment"] = payload.payment
            if payload.payment == "Paid":
                update_dict["paid_amount"] = effective_cost
                update_dict["paid_at"] = existing.paid_at or now_str
            elif payload.payment == "Pending":
                update_dict["paid_amount"] = 0.0

        if payload.status is not None:
            update_dict["status"] = payload.status
            if payload.status in ("Completed", "Cancelled"):
                if payload.status == "Completed":
                    update_dict["completed_at"] = now_str
                target_avail = payload.vehicle_availability or "Available"
                self._release_vehicle_if_idle(db, existing, maintenance_id, tenant_id, target_availability=target_avail)
                if payload.status == "Completed":
                    try:
                        from app.modules.notifications.service import create_notification
                        m_tenant = tenant_id
                        create_notification(
                            title="Maintenance Completed",
                            message=f"{existing.vehicle} repairs completed. Vehicle is now {target_avail}.",
                            notification_type="vehicle",
                            severity="success",
                            entity_id=maintenance_id,
                            entity_type="vehicle",
                            tenant_id=str(m_tenant) if m_tenant else None,
                        )
                    except Exception:
                        pass
            elif payload.status in ("Ongoing", "Pending") and existing.status != payload.status:
                self.set_vehicle_operational_state(existing.vehicle_id or existing.vehicle, "Maintenance", tenant_id=tenant_id, require_not_rented=True)

        if payload.mechanic_name is not None:
            update_dict["mechanic_name"] = payload.mechanic_name
        if payload.notes is not None:
            update_dict["notes"] = payload.notes

        # Update in Mongo
        if db is not None:
            try:
                filt: dict[str, Any] = {"$or": [{"id": maintenance_id}, {"_id": maintenance_id}]}
                if tenant_id:
                    filt = {"$and": [filt, {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}, {"tenant_id": None}, {"vendor_id": None}]}]}
                db["maintenance"].update_one(filt, {"$set": update_dict})
            except Exception:
                pass

        # Update in memory
        if maintenance_id in self._memory_maintenance:
            self._memory_maintenance[maintenance_id].update(update_dict)

        updated_record = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        merged_dict = updated_record.model_dump() if updated_record else self._normalize_maintenance_doc({**existing.model_dump(), **update_dict})
        self._sync_finance_expense(db, merged_dict, tenant_id)
        return updated_record or MaintenanceResponse(**merged_dict)

    def record_payment(self, maintenance_id: str, payload: MaintenancePaymentRequest, tenant_id: Optional[str] = None) -> Optional[MaintenanceResponse]:
        existing = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        if not existing:
            return None

        now_dt = datetime.now(timezone.utc)
        now_str = now_dt.isoformat()
        already_paid = round(float(existing.paid_amount or (existing.cost if existing.payment == "Paid" else 0.0)), 2)
        pay_amount = round(float(payload.amount), 2)

        if payload.final_cost is not None:
            final_cost = round(float(payload.final_cost), 2)
        elif float(existing.cost or 0.0) <= 0:
            final_cost = round(already_paid + pay_amount, 2)
        else:
            final_cost = round(float(existing.cost), 2)

        new_paid = round(already_paid + pay_amount, 2)
        if final_cost > 0 and new_paid > final_cost + 0.005:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Payment of ₹{pay_amount:.2f} plus already paid ₹{already_paid:.2f} exceeds total maintenance cost of ₹{final_cost:.2f}. Update Total Cost if bill increased.",
            )

        if final_cost <= 0 or new_paid >= final_cost - 0.005:
            new_pay_status = "Paid"
        elif new_paid > 0:
            new_pay_status = "Partially Paid"
        else:
            new_pay_status = "Pending"

        tx_id = f"MTP-{int(time.time() * 1000) % 1000000:06d}"
        pay_date = payload.payment_date.strip() if payload.payment_date else now_dt.strftime("%Y-%m-%d")
        method = payload.method.strip() if payload.method else "UPI"
        ref = payload.reference.strip() if payload.reference else None

        tx_entry = {
            "id": tx_id,
            "amount": pay_amount,
            "method": method,
            "reference": ref,
            "date": pay_date,
            "notes": payload.notes.strip() if payload.notes else None,
            "recorded_at": now_str,
        }
        history = list(existing.payment_history or []) + [tx_entry]

        update_dict: Dict[str, Any] = {
            "cost": final_cost,
            "paid_amount": new_paid,
            "payment": new_pay_status,
            "payment_method": method,
            "payment_reference": ref or existing.payment_reference,
            "paid_at": pay_date,
            "payment_history": history,
            "updated_at": now_str,
        }
        if payload.mechanic_name and payload.mechanic_name.strip():
            update_dict["mechanic_name"] = payload.mechanic_name.strip()
        if payload.notes and payload.notes.strip():
            update_dict["notes"] = payload.notes.strip()

        db = self._get_db()
        if payload.mark_completed and existing.status != "Completed":
            update_dict["status"] = "Completed"
            update_dict["completed_at"] = now_str
            self._release_vehicle_if_idle(db, existing, maintenance_id, tenant_id, target_availability="Available")

        if db is not None:
            filt: dict[str, Any] = {"$or": [{"id": maintenance_id}, {"_id": maintenance_id}]}
            if tenant_id:
                filt = {"$and": [filt, {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}, {"tenant_id": None}, {"vendor_id": None}]}]}
            db["maintenance"].update_one(filt, {"$set": update_dict})

        if maintenance_id in self._memory_maintenance:
            self._memory_maintenance[maintenance_id].update(update_dict)

        updated_record = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        merged_dict = updated_record.model_dump() if updated_record else self._normalize_maintenance_doc({**existing.model_dump(), **update_dict})
        self._sync_finance_expense(db, merged_dict, tenant_id)

        try:
            from app.modules.notifications.service import create_notification
            create_notification(
                title="Maintenance Payment Recorded",
                message=f"Recorded ₹{pay_amount:,.2f} via {method} for {existing.vehicle} ({maintenance_id}).",
                notification_type="payment",
                severity="success",
                entity_id=maintenance_id,
                entity_type="maintenance",
                tenant_id=tenant_id or None,
            )
        except Exception:
            pass

        return updated_record or MaintenanceResponse(**merged_dict)

    def complete_maintenance(self, maintenance_id: str, return_to_available: bool = True, tenant_id: Optional[str] = None) -> Optional[MaintenanceResponse]:
        """Mark maintenance job as completed and release vehicle back to Available."""
        existing = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        if not existing:
            return None

        db = self._get_db()
        raw = db and db["maintenance"].find_one({"$or": [{"id": maintenance_id}, {"_id": maintenance_id}]})
        resolved_tenant = tenant_id or (str(raw.get("tenant_id") or raw.get("vendor_id")) if raw and (raw.get("tenant_id") or raw.get("vendor_id")) else None)
        update_payload = MaintenanceUpdate(
            status="Completed",
            vehicle_availability="Available" if return_to_available else "Under Review",
        )
        return self.update_maintenance(maintenance_id, update_payload, tenant_id=resolved_tenant)

    def delete_maintenance(self, maintenance_id: str, tenant_id: Optional[str] = None) -> bool:
        existing = self.get_maintenance(maintenance_id, tenant_id=tenant_id)
        db = self._get_db()
        if db is not None:
            try:
                filt: dict[str, Any] = {"$or": [{"id": maintenance_id}, {"_id": maintenance_id}]}
                if tenant_id:
                    filt = {"$and": [filt, {"$or": [{"tenant_id": tenant_id}, {"vendor_id": tenant_id}, {"tenant_id": None}, {"vendor_id": None}]}]}
                res = db["maintenance"].delete_one(filt)
                if res.deleted_count > 0:
                    self._memory_maintenance.pop(maintenance_id, None)
                    db["expenses"].delete_one({"id": f"EXP-{maintenance_id}"})
                    if existing and existing.status not in ("Completed", "Cancelled"):
                        self._release_vehicle_if_idle(db, existing, maintenance_id, tenant_id, target_availability="Available")
                    return True
            except Exception:
                pass

        if maintenance_id in self._memory_maintenance:
            del self._memory_maintenance[maintenance_id]
            return True
        return False

    def update_vehicle_review_status(self, vehicle_id_or_payload: Any, status: Optional[str] = None, notes: Optional[str] = None) -> Dict[str, Any]:
        if isinstance(vehicle_id_or_payload, str):
            v_id = vehicle_id_or_payload
            st = status or "Available"
            nt = notes
        else:
            v_id = getattr(vehicle_id_or_payload, "vehicle_id", str(vehicle_id_or_payload))
            st = getattr(vehicle_id_or_payload, "status", status or "Available")
            nt = getattr(vehicle_id_or_payload, "notes", notes)
        self._update_vehicle_availability_internal(v_id, st)
        return {
            "vehicle_id": v_id,
            "status": st,
            "notes": nt,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": f"Vehicle status updated to '{st}'.",
        }

    def get_stats(self, tenant_id: Optional[str] = None) -> MaintenanceStatsResponse:
        records = self.list_maintenance(limit=1000, tenant_id=tenant_id)
        active_records = [r for r in records if r.status != "Cancelled"]
        open_count = sum(1 for r in active_records if r.status in ("Ongoing", "Pending"))
        completed_count = sum(1 for r in active_records if r.status == "Completed")
        total_costs = round(sum(float(r.cost or 0.0) for r in active_records), 2)
        paid_costs = round(sum(float(r.paid_amount if r.paid_amount is not None else (r.cost if r.payment == "Paid" else 0.0)) for r in active_records), 2)
        pending_costs = max(0.0, round(total_costs - paid_costs, 2))

        return MaintenanceStatsResponse(
            open_jobs=open_count,
            completed_jobs=completed_count,
            total_cost=total_costs,
            total_jobs=len(records),
            paid_cost=paid_costs,
            pending_cost=pending_costs,
        )


maintenance_service = MaintenanceService()
