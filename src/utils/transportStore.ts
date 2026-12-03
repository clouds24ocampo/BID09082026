import { recordAuditLog, AuditAction, AuditEntityType } from './auditStore';
import { createEntry, GENERAL_PROJECT, type ReceiptRef } from './ledgerStore';
import { type Centavos } from './ledgerMoney';
import { savePdfData } from './vaultIndexedDB';

export type VehicleCategory =
  | 'PROJECT_SERVICE'     // Project pickup, service van, cargo truck
  | 'EVERYDAY_TRANSPO'    // Daily office & administrative vehicle
  | 'PEOPLE_TRANSPORT'    // Crew cab, passenger van, shuttle for workers & engineers
  | 'EXECUTIVE_MEETING'   // Official client & bidding meeting vehicle
  | 'ONSITE_VEHICLE';     // Heavy equipment, dump truck, boom truck, site rover

export type VehicleStatus = 'AVAILABLE' | 'IN_TRANSIT' | 'UNDER_MAINTENANCE' | 'RESERVED';

export type FuelType = 'DIESEL' | 'GASOLINE_REGULAR' | 'GASOLINE_PREMIUM' | 'ELECTRIC' | 'HYBRID';

export interface Vehicle {
  id: string;
  plateNo: string;
  conductionSticker?: string;
  makeModel: string;
  category: VehicleCategory;
  yearModel?: string;
  fuelType: FuelType;
  currentOdometer: number;
  defaultDriver: string;
  driverLicenseNo?: string;
  assignedProjectId?: string;
  assignedProjectTitle?: string;
  status: VehicleStatus;
  photoDataUrl?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type TripPurpose =
  | 'PROJECT_OPERATIONS'
  | 'CLIENT_BIDDING_MEETING'
  | 'PERSONNEL_TRANSPORT'
  | 'MATERIAL_HAULING'
  | 'ONSITE_MOVEMENT'
  | 'EMERGENCY'
  | 'OTHER';

export type SituationStatus = 'NORMAL' | 'ACCIDENT' | 'DELAY' | 'NEAR_MISS' | 'MECHANICAL_ISSUE';

export interface TripPhoto {
  id: string;
  title: string;
  dataUrl: string;
  timestamp: string;
}

export interface TripMovementLog {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  vehicleModel: string;
  purpose: TripPurpose;
  driverName: string;
  driverContact?: string;
  passengers: string; // List of passengers / people transported
  projectId?: string;
  projectTitle?: string;
  departureDate: string;
  departureTime: string;
  startPoint: string;
  startOdometer: number;
  arrivalDate: string;
  arrivalTime: string;
  endPoint: string;
  endOdometer: number;
  distanceKm: number; // Automatically computed: endOdometer - startOdometer
  situationStatus: SituationStatus;
  situationDetails?: string; // Full incident / accident recording (driver, speed, road conditions, damage)
  photoEvidence: TripPhoto[];
  createdAt: string;
}

export interface FuelLog {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  driverName: string;
  date: string;
  time: string;
  gasStation: string;
  fuelType: string;
  odometer: number;
  liters: number;
  pricePerLiter: number;
  totalAmount: number;
  orNumber?: string;
  receiptPhotoDataUrl?: string;
  projectId?: string;
  projectTitle?: string;
  syncedToLedger?: boolean;
  ledgerEntryId?: string;
  createdAt: string;
}

export interface MaintenanceRepairLog {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  driverOrCustodian: string;
  date: string;
  odometer: number; // Odometer reading when repair/maintenance occurred
  serviceType:
    | 'PMS_CHANGE_OIL'
    | 'TIRES_BRAKES'
    | 'ENGINE_TRANSMISSION'
    | 'ELECTRICAL_BATTERY'
    | 'BODY_AIRCON'
    | 'TOOL_EQUIPMENT_REPAIR'
    | 'EMERGENCY_REPAIR';
  replacedParts: string; // Detail of parts changed
  shopOrMechanic: string;
  totalAmount: number;
  invoiceOrNumber?: string;
  receiptPhotoDataUrl?: string;
  beforeAfterPhotos: TripPhoto[];
  projectId?: string;
  projectTitle?: string;
  notes?: string;
  syncedToLedger?: boolean;
  ledgerEntryId?: string;
  createdAt: string;
}

export interface TollToolLog {
  id: string;
  vehicleId: string;
  vehiclePlate: string;
  driverName: string;
  date: string;
  category: 'TOLL_RFID' | 'PARKING' | 'VEHICLE_TOOL' | 'ROAD_SUPPLIES';
  description: string;
  amount: number;
  receiptPhotoDataUrl?: string;
  projectId?: string;
  projectTitle?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Storage Keys
// ---------------------------------------------------------------------------
const keyVehicles = (t: string) => `bidocs_transport_vehicles_${t}`;
const keyTrips = (t: string) => `bidocs_transport_trips_${t}`;
const keyFuel = (t: string) => `bidocs_transport_fuel_${t}`;
const keyMaint = (t: string) => `bidocs_transport_maint_${t}`;
const keyTolls = (t: string) => `bidocs_transport_tolls_${t}`;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write<T>(key: string, val: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (err) {
    console.error('[TransportStore] Failed to write key:', key, err);
  }
}

// ---------------------------------------------------------------------------
// Vehicles API
// ---------------------------------------------------------------------------
export function listVehicles(tenantId: string): Vehicle[] {
  const list = read<Vehicle[]>(keyVehicles(tenantId), []);
  if (list.length === 0) {
    const seeded = getInitialFleet(tenantId);
    write(keyVehicles(tenantId), seeded);
    return seeded;
  }
  return list;
}

export function getVehicle(tenantId: string, vehicleId: string): Vehicle | undefined {
  const list = listVehicles(tenantId);
  return list.find(v => v.id === vehicleId || v.plateNo.trim().toUpperCase() === vehicleId.trim().toUpperCase());
}

/**
 * Returns which project the vehicle is currently being used on / allocated to.
 * Prioritizes assignedProjectId on the vehicle, then falls back to the most recent trip with a project.
 */
export function getVehicleActiveProject(
  tenantId: string,
  vehicleId: string
): { projectId?: string; projectTitle?: string } {
  if (!tenantId || !vehicleId) return {};
  const v = getVehicle(tenantId, vehicleId);
  if (v?.assignedProjectId) {
    return { projectId: v.assignedProjectId, projectTitle: v.assignedProjectTitle };
  }
  const trips = listTrips(tenantId);
  const trip = trips.find(t => (t.vehicleId === vehicleId || t.vehiclePlate === v?.plateNo) && t.projectId);
  if (trip?.projectId) {
    return { projectId: trip.projectId, projectTitle: trip.projectTitle };
  }
  return {};
}

export function saveVehicle(tenantId: string, vehicle: Partial<Vehicle> & { plateNo: string; makeModel: string; category: VehicleCategory; fuelType: FuelType }, actorName: string = 'User'): Vehicle {
  const list = listVehicles(tenantId);
  const now = new Date().toISOString();
  const id = vehicle.id || `veh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const existingIdx = list.findIndex(v => v.id === id || v.plateNo.trim().toUpperCase() === vehicle.plateNo.trim().toUpperCase());
  let updated: Vehicle;

  if (existingIdx >= 0) {
    updated = {
      ...list[existingIdx],
      ...vehicle,
      id: list[existingIdx].id,
      updatedAt: now,
    };
    list[existingIdx] = updated;
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'UPDATE',
      entityType: 'TRANSPORT_VEHICLE' as AuditEntityType,
      entityId: updated.plateNo,
      entityName: `${updated.makeModel} (${updated.plateNo})`,
      summary: `Updated vehicle ${updated.makeModel} [${updated.plateNo}], Odo: ${(updated.currentOdometer || 0).toLocaleString()} km`,
      details: { vehicle: updated },
    });
  } else {
    updated = {
      id,
      plateNo: vehicle.plateNo.trim().toUpperCase(),
      makeModel: vehicle.makeModel,
      category: vehicle.category,
      yearModel: vehicle.yearModel || new Date().getFullYear().toString(),
      fuelType: vehicle.fuelType,
      currentOdometer: vehicle.currentOdometer || 0,
      defaultDriver: vehicle.defaultDriver || '',
      driverLicenseNo: vehicle.driverLicenseNo || '',
      assignedProjectId: vehicle.assignedProjectId,
      assignedProjectTitle: vehicle.assignedProjectTitle,
      status: vehicle.status || 'AVAILABLE',
      photoDataUrl: vehicle.photoDataUrl,
      notes: vehicle.notes,
      createdAt: now,
      updatedAt: now,
    };
    list.unshift(updated);
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'CREATE',
      entityType: 'TRANSPORT_VEHICLE' as AuditEntityType,
      entityId: updated.plateNo,
      entityName: `${updated.makeModel} (${updated.plateNo})`,
      summary: `Registered new fleet vehicle ${updated.makeModel} [${updated.plateNo}] (${updated.category})`,
      details: { vehicle: updated },
    });
  }

  write(keyVehicles(tenantId), list);
  return updated;
}

export function updateVehicleOdometer(tenantId: string, vehicleId: string, newOdometer: number): void {
  const list = listVehicles(tenantId);
  const v = list.find(item => item.id === vehicleId);
  if (v && newOdometer > v.currentOdometer) {
    v.currentOdometer = newOdometer;
    v.updatedAt = new Date().toISOString();
    write(keyVehicles(tenantId), list);
  }
}

// ---------------------------------------------------------------------------
// Trips & Travel Movements API
// ---------------------------------------------------------------------------
export function listTrips(tenantId: string): TripMovementLog[] {
  return read<TripMovementLog[]>(keyTrips(tenantId), []);
}

export function recordTrip(tenantId: string, trip: TripMovementLog, actorName: string = 'User'): TripMovementLog {
  const trips = listTrips(tenantId);
  trips.unshift(trip);
  write(keyTrips(tenantId), trips);

  // Update vehicle current odometer & status
  updateVehicleOdometer(tenantId, trip.vehicleId, trip.endOdometer);

  // Cryptographic audit trail entry
  const isAccident = trip.situationStatus === 'ACCIDENT';
  recordAuditLog({
    tenantId,
    actor: { name: actorName },
    action: isAccident ? ('INCIDENT_RECORD' as AuditAction) : ('TRIP_ARRIVE' as AuditAction),
    entityType: 'TRANSPORT_TRIP' as AuditEntityType,
    entityId: trip.id,
    entityName: `${trip.vehiclePlate} (${trip.driverName})`,
    summary: `${isAccident ? '⚠️ ACCIDENT / SITUATION REPORT' : 'Completed trip'}: ${trip.vehiclePlate} by ${trip.driverName} from ${trip.startPoint} to ${trip.endPoint} (${trip.distanceKm} km, Odo: ${trip.startOdometer} -> ${trip.endOdometer})`,
    details: {
      driver: trip.driverName,
      passengers: trip.passengers,
      purpose: trip.purpose,
      project: trip.projectTitle,
      startPoint: trip.startPoint,
      endPoint: trip.endPoint,
      startOdometer: trip.startOdometer,
      endOdometer: trip.endOdometer,
      distanceKm: trip.distanceKm,
      situationStatus: trip.situationStatus,
      situationDetails: trip.situationDetails,
      photoCount: trip.photoEvidence.length,
    },
  });

  return trip;
}

export const listTripLogs = listTrips;

export function recordTripMovement(tenantId: string, trip: any, actorName: string = 'User'): TripMovementLog {
  const normTrip: TripMovementLog = {
    id: trip.id || `trip-${Date.now()}`,
    vehicleId: trip.vehicleId || '',
    vehiclePlate: trip.vehiclePlate || '',
    vehicleModel: trip.vehicleModel || '',
    purpose: trip.purpose || 'PROJECT_OPERATIONS',
    driverName: trip.driverName || '',
    driverContact: trip.driverContact || '',
    passengers: Array.isArray(trip.passengers) ? trip.passengers.join(', ') : (trip.passengers || ''),
    projectId: trip.projectId,
    projectTitle: trip.projectTitle,
    departureDate: trip.departureDate || (trip.departureTime ? trip.departureTime.split('T')[0] : new Date().toISOString().split('T')[0]),
    departureTime: trip.departureTime ? (trip.departureTime.includes('T') ? trip.departureTime.split('T')[1].slice(0, 5) : trip.departureTime) : '08:00',
    arrivalDate: trip.arrivalDate || (trip.arrivalTime ? trip.arrivalTime.split('T')[0] : new Date().toISOString().split('T')[0]),
    arrivalTime: trip.arrivalTime ? (trip.arrivalTime.includes('T') ? trip.arrivalTime.split('T')[1].slice(0, 5) : trip.arrivalTime) : '10:00',
    startPoint: trip.startPoint || trip.startLocation || '',
    startOdometer: trip.startOdometer || 0,
    endPoint: trip.endPoint || trip.endLocation || '',
    endOdometer: trip.endOdometer || trip.startOdometer || 0,
    distanceKm: trip.distanceKm ?? Math.max(0, (trip.endOdometer || 0) - (trip.startOdometer || 0)),
    situationStatus: trip.hasIncident ? 'ACCIDENT' : (trip.situationStatus || 'NORMAL'),
    situationDetails: trip.incidentDetails ? (typeof trip.incidentDetails === 'string' ? trip.incidentDetails : JSON.stringify(trip.incidentDetails)) : trip.situationDetails,
    photoEvidence: trip.photoEvidence || [],
    createdAt: trip.createdAt || new Date().toISOString(),
  };
  return recordTrip(tenantId, normTrip, actorName);
}

export function getTransportSummary(tenantId: string) {
  const fuels = listFuelLogs(tenantId);
  const maints = listMaintenanceLogs(tenantId);
  const tolls = listTollToolLogs(tenantId);
  const trips = listTrips(tenantId);

  const totalFuelSpend = fuels.reduce((acc, f) => acc + (f.totalAmount || 0), 0);
  const totalFuelLiters = fuels.reduce((acc, f) => acc + (f.liters || 0), 0);
  const totalMaintenanceSpend = maints.reduce((acc, m) => acc + (m.totalAmount || 0), 0);
  const totalTollsToolsSpend = tolls.reduce((acc, t) => acc + (t.amount || 0), 0);
  const totalTripsCount = trips.length;
  const totalDistanceKm = trips.reduce((acc, t) => acc + (t.distanceKm || 0), 0);
  const activeIncidentsCount = trips.filter(t => t.situationStatus !== 'NORMAL').length;

  return {
    totalFuelSpend,
    totalFuelLiters,
    totalMaintenanceSpend,
    totalTollsToolsSpend,
    totalTripsCount,
    totalDistanceKm,
    activeIncidentsCount,
    overallFleetSpend: totalFuelSpend + totalMaintenanceSpend + totalTollsToolsSpend,
  };
}

// ---------------------------------------------------------------------------
// Gasoline / Fuel API
// ---------------------------------------------------------------------------
export function listFuelLogs(tenantId: string): FuelLog[] {
  return read<FuelLog[]>(keyFuel(tenantId), []);
}

export function recordFuelLog(
  tenantId: string,
  log: FuelLog,
  syncLedger: boolean = true,
  actorName: string = 'User'
): FuelLog {
  const list = listFuelLogs(tenantId);
  const updatedLog = { ...log };

  // Resolve which project this vehicle is active on if none provided
  if (!updatedLog.projectId || updatedLog.projectId === GENERAL_PROJECT) {
    const active = getVehicleActiveProject(tenantId, updatedLog.vehicleId);
    if (active.projectId) {
      updatedLog.projectId = active.projectId;
      updatedLog.projectTitle = updatedLog.projectTitle || active.projectTitle;
    }
  }

  // Automatic sync to Company Ledger under that project
  if (syncLedger && log.totalAmount > 0) {
    try {
      const res = createEntry(
        {
          id: `fuel-${log.id}`,
          date: log.date,
          kind: 'EXPENSE',
          category: 'FUEL_GAS_DIESEL',
          amountCents: Math.round(log.totalAmount * 100) as Centavos,
          deliveryCents: 0,
          vatCents: 0,
          vatIncluded: true,
          discountCents: 0,
          lines: [
            {
              id: `line-fuel-${log.id}`,
              description: `Fuel: ${log.vehiclePlate} (${log.liters}L ${log.fuelType} @ ₱${log.pricePerLiter}/L) - Driver: ${log.driverName}`,
              qtyMilli: Math.round(log.liters * 1000),
              unitCents: Math.round(log.pricePerLiter * 100) as Centavos,
              totalCents: Math.round(log.totalAmount * 100) as Centavos,
            },
          ],
          description: `Fuel: ${log.vehiclePlate} (${log.liters}L ${log.fuelType} @ ₱${log.pricePerLiter}/L) - Driver: ${log.driverName} - ${log.gasStation}`,
          supplier: log.gasStation || 'Gas Station',
          receiptNo: log.orNumber || `FUEL-${log.vehiclePlate}`,
          projectId: updatedLog.projectId || GENERAL_PROJECT,
          projectTitle: updatedLog.projectTitle,
          paymentMethod: 'CASH',
          fundingSource: 'COMPANY_CASH',
          receipts: [],
        },
        tenantId,
        { id: 'fleet-mgr', name: actorName }
      );
      if (res.ok) {
        updatedLog.syncedToLedger = true;
        updatedLog.ledgerEntryId = res.value.id;
      }
    } catch (e) {
      console.warn('[TransportStore] Could not auto-sync fuel to ledger:', e);
    }
  }

  list.unshift(updatedLog);
  write(keyFuel(tenantId), list);

  // Update vehicle current odometer if higher
  updateVehicleOdometer(tenantId, log.vehicleId, log.odometer);

  recordAuditLog({
    tenantId,
    actor: { name: actorName },
    action: 'CREATE',
    entityType: 'TRANSPORT_FUEL' as AuditEntityType,
    entityId: log.id,
    entityName: `Gasoline Refuel: ${log.vehiclePlate} (₱${log.totalAmount.toLocaleString()})`,
    summary: `Refueled ${log.vehiclePlate} with ${log.liters}L ${log.fuelType} at ${log.gasStation} (₱${log.totalAmount.toLocaleString()}) - Charged to ${updatedLog.projectTitle || updatedLog.projectId || 'General Operations'} - Driver: ${log.driverName}`,
    details: { ...updatedLog } as unknown as Record<string, unknown>,
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('bidocs:ledger_updated', { detail: { tenantId } }));
  }

  return updatedLog;
}

// ---------------------------------------------------------------------------
// Maintenance & Repairs API
// ---------------------------------------------------------------------------
export function listMaintenanceLogs(tenantId: string): MaintenanceRepairLog[] {
  return read<MaintenanceRepairLog[]>(keyMaint(tenantId), []);
}

export function recordMaintenanceLog(
  tenantId: string,
  log: MaintenanceRepairLog,
  syncLedger: boolean = true,
  actorName: string = 'User'
): MaintenanceRepairLog {
  const list = listMaintenanceLogs(tenantId);
  const updatedLog = { ...log };

  // Resolve which project the vehicle is currently being used on if not specified
  if (!updatedLog.projectId || updatedLog.projectId === GENERAL_PROJECT) {
    const activeProj = getVehicleActiveProject(tenantId, updatedLog.vehicleId);
    if (activeProj.projectId) {
      updatedLog.projectId = activeProj.projectId;
      updatedLog.projectTitle = updatedLog.projectTitle || activeProj.projectTitle;
    }
  }

  // Repair and Maintenance directly creates an expense in the company ledger for that project
  if (syncLedger && updatedLog.totalAmount > 0) {
    try {
      const receiptId = `rcpt-maint-${updatedLog.id}`;
      const receiptsList: ReceiptRef[] = [];
      if (updatedLog.receiptPhotoDataUrl) {
        savePdfData(receiptId, updatedLog.receiptPhotoDataUrl).catch(() => undefined);
        receiptsList.push({
          id: receiptId,
          name: `Repair-Receipt-${updatedLog.vehiclePlate}.jpg`,
          mime: 'image/jpeg',
          size: Math.round((updatedLog.receiptPhotoDataUrl.length * 3) / 4),
          addedAt: updatedLog.createdAt || new Date().toISOString(),
          docType: 'SERVICE_INVOICE',
        });
      }

      const res = createEntry(
        {
          id: `maint-${updatedLog.id}`,
          date: updatedLog.date,
          kind: 'EXPENSE',
          category: 'VEHICLE_MAINTENANCE',
          amountCents: Math.round(updatedLog.totalAmount * 100) as Centavos,
          deliveryCents: 0,
          vatCents: 0,
          vatIncluded: true,
          discountCents: 0,
          lines: [
            {
              id: `line-${updatedLog.id}-1`,
              description: `Vehicle Repair / Maintenance: ${updatedLog.replacedParts || updatedLog.serviceType}`,
              qtyMilli: 1000,
              unitCents: Math.round(updatedLog.totalAmount * 100) as Centavos,
              totalCents: Math.round(updatedLog.totalAmount * 100) as Centavos,
            },
          ],
          description: `Vehicle Repair/PMS: ${updatedLog.vehiclePlate} (${updatedLog.serviceType}) at ${updatedLog.odometer.toLocaleString()} km - Parts: ${updatedLog.replacedParts}`,
          supplier: updatedLog.shopOrMechanic || 'Auto Repair Shop',
          receiptNo: updatedLog.invoiceOrNumber || `MAINT-${updatedLog.vehiclePlate}`,
          projectId: updatedLog.projectId || GENERAL_PROJECT,
          projectTitle: updatedLog.projectTitle,
          paymentMethod: 'CASH',
          fundingSource: 'COMPANY_CASH',
          receipts: receiptsList,
        },
        tenantId,
        { id: 'fleet-mgr', name: actorName }
      );
      if (res.ok) {
        updatedLog.syncedToLedger = true;
        updatedLog.ledgerEntryId = res.value.id;
      }
    } catch (e) {
      console.warn('[TransportStore] Could not auto-sync maintenance to ledger:', e);
    }
  }

  list.unshift(updatedLog);
  write(keyMaint(tenantId), list);

  // Update odometer on vehicle
  updateVehicleOdometer(tenantId, updatedLog.vehicleId, updatedLog.odometer);

  recordAuditLog({
    tenantId,
    actor: { name: actorName },
    action: 'CREATE',
    entityType: 'TRANSPORT_MAINTENANCE' as AuditEntityType,
    entityId: updatedLog.id,
    entityName: `Vehicle Repair: ${updatedLog.vehiclePlate} (₱${updatedLog.totalAmount.toLocaleString()})`,
    summary: `Recorded ${updatedLog.serviceType} for ${updatedLog.vehiclePlate} at ${updatedLog.odometer.toLocaleString()} km by ${updatedLog.shopOrMechanic} (₱${updatedLog.totalAmount.toLocaleString()}) - Charged to ${updatedLog.projectTitle || updatedLog.projectId || 'General Operations'} - Parts: ${updatedLog.replacedParts}`,
    details: { ...updatedLog } as unknown as Record<string, unknown>,
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('bidocs:ledger_updated', { detail: { tenantId } }));
  }

  return updatedLog;
}

// ---------------------------------------------------------------------------
// Tolls & Tools API
// ---------------------------------------------------------------------------
export function listTollToolLogs(tenantId: string): TollToolLog[] {
  return read<TollToolLog[]>(keyTolls(tenantId), []);
}

export function recordTollToolLog(
  tenantId: string,
  log: TollToolLog,
  actorName: string = 'User'
): TollToolLog {
  const list = listTollToolLogs(tenantId);
  list.unshift(log);
  write(keyTolls(tenantId), list);

  recordAuditLog({
    tenantId,
    actor: { name: actorName },
    action: 'CREATE',
    entityType: 'EXPENSE',
    entityId: log.id,
    entityName: `${log.category}: ${log.vehiclePlate} (₱${log.amount.toLocaleString()})`,
    summary: `Recorded ${log.category} of ₱${log.amount.toLocaleString()} for ${log.vehiclePlate} - ${log.description}`,
    details: { ...log } as unknown as Record<string, unknown>,
  });

  return log;
}

// ---------------------------------------------------------------------------
// Initial Seed Fleet Generator
// ---------------------------------------------------------------------------
function getInitialFleet(tenantId: string): Vehicle[] {
  const now = new Date().toISOString();
  return [
    {
      id: `veh-${tenantId}-1`,
      plateNo: 'NDB-8421',
      makeModel: 'Toyota Hilux 2.8 4x4 MT (Heavy Duty)',
      category: 'PROJECT_SERVICE',
      yearModel: '2024',
      fuelType: 'DIESEL',
      currentOdometer: 38450,
      defaultDriver: 'Kuya Roberto "Bert" Mendoza',
      driverLicenseNo: 'N02-14-082914',
      status: 'AVAILABLE',
      notes: 'Equipped with heavy utility bed, heavy tow hook, roof rack for cables and civil survey tripod.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `veh-${tenantId}-2`,
      plateNo: 'CBC-5219',
      makeModel: 'Nissan Urvan NV350 15-Seater Shuttle',
      category: 'PEOPLE_TRANSPORT',
      yearModel: '2023',
      fuelType: 'DIESEL',
      currentOdometer: 52100,
      defaultDriver: 'Arnel G. Villanueva',
      driverLicenseNo: 'C04-18-931044',
      status: 'AVAILABLE',
      notes: 'Dedicated for transporting project crew, technical engineers, and site laborers to bidding/project sites.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `veh-${tenantId}-3`,
      plateNo: 'NAQ-3108',
      makeModel: 'Mitsubishi Montero Sport GLS 4x2 AT',
      category: 'EXECUTIVE_MEETING',
      yearModel: '2025',
      fuelType: 'DIESEL',
      currentOdometer: 14200,
      defaultDriver: 'Engr. Mark Angelo D. Santos',
      driverLicenseNo: 'N01-16-042819',
      status: 'AVAILABLE',
      notes: 'Used for Pre-bid conferences, Client contract signing meetings, and Procuring Entity BAC presentations.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `veh-${tenantId}-4`,
      plateNo: 'ONSITE-DUMP-01',
      conductionSticker: 'ISU-ELF-9912',
      makeModel: 'Isuzu Elf NKR 6-Wheeler Dropside Truck',
      category: 'ONSITE_VEHICLE',
      yearModel: '2022',
      fuelType: 'DIESEL',
      currentOdometer: 76300,
      defaultDriver: 'Mang Danilo Ramos',
      driverLicenseNo: 'D08-11-098231',
      status: 'AVAILABLE',
      notes: 'Onsite hauling of aggregates, scaffolding, cement, solar panels, and hardware deliveries.',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `veh-${tenantId}-5`,
      plateNo: 'MC-7712',
      makeModel: 'Yamaha Sniper 155 Rapid Site Messenger',
      category: 'EVERYDAY_TRANSPO',
      yearModel: '2024',
      fuelType: 'GASOLINE_PREMIUM',
      currentOdometer: 11800,
      defaultDriver: 'Leo S. Panganiban',
      driverLicenseNo: 'N11-20-449102',
      status: 'AVAILABLE',
      notes: 'Everyday document dispatch, bank transmittals, PhilGEPS document submissions, and urgent site parts pickup.',
      createdAt: now,
      updatedAt: now,
    },
  ];
}
