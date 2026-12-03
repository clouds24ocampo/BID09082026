import { describe, it, expect, beforeEach } from 'vitest';
import {
  listVehicles,
  saveVehicle,
  listTripLogs,
  recordTripMovement,
  listFuelLogs,
  recordFuelLog,
  listMaintenanceLogs,
  recordMaintenanceLog,
  listTollToolLogs,
  recordTollToolLog,
  getTransportSummary,
  getVehicleActiveProject,
} from '../transportStore';
import { getAuditLogs } from '../auditStore';
import { listEntries, type ExpenseEntry } from '../ledgerStore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

describe('transportStore', () => {
  const tenantId = 'tenant-test-transpo-1';

  beforeEach(() => {
    localStorage.clear();
  });

  it('initializes default fleet if none exists', () => {
    const vehicles = listVehicles(tenantId);
    expect(vehicles.length).toBeGreaterThan(0);
    expect(vehicles[0].plateNo).toBeDefined();
    expect(vehicles[0].category).toBeDefined();
  });

  it('saves new vehicle and records audit', () => {
    const newVeh = saveVehicle(
      tenantId,
      {
        plateNo: 'NCA-9988',
        makeModel: 'Isuzu Elf 6-Wheeler Drop-side Truck',
        category: 'ONSITE_VEHICLE',
        fuelType: 'DIESEL',
        currentOdometer: 45000,
        defaultDriver: 'Mang Carding',
        status: 'AVAILABLE',
        notes: 'Dedicated onsite aggregate hauling truck',
      },
      'Admin Test'
    );

    expect(newVeh.id).toBeDefined();
    const all = listVehicles(tenantId);
    expect(all.some((v) => v.plateNo === 'NCA-9988')).toBe(true);

    const audits = getAuditLogs(tenantId);
    expect(audits.some((a) => a.entityType === 'TRANSPORT_VEHICLE' && a.action === 'CREATE')).toBe(true);
  });

  it('records trip movement including driver, passenger, start/end odometer and accident reporting', () => {
    const trip = recordTripMovement(
      tenantId,
      {
        id: 'trip-001',
        vehicleId: 'veh-1',
        vehiclePlate: 'NCA-9988',
        purpose: 'PROJECT_OPERATIONS',
        driverName: 'Carding Santos',
        passengers: ['Engr. Rey', 'Foreman Dave'],
        startLocation: 'BGC Headquarters Warehouse',
        endLocation: 'DPWH Bridge Project Site 3, Bulacan',
        departureTime: '2026-11-28T07:30:00Z',
        arrivalTime: '2026-11-28T09:45:00Z',
        startOdometer: 45000,
        endOdometer: 45088,
        distanceKm: 88,
        status: 'COMPLETED',
        projectId: 'proj-bulacan-01',
        projectTitle: 'Bulacan Bridge Construction',
        hasIncident: true,
        incidentDetails: {
          incidentType: 'MINOR_SCRATCH_BUMP',
          severity: 'MINOR',
          description: 'Side mirror brush against site scaffold pipe during tight backing.',
          reportedToInsurance: false,
          damageAssessment: 'Minor paint buffing required on right-hand mirror housing.',
        },
      },
      'Fleet Supervisor'
    );

    expect(trip.distanceKm).toBe(88);
    const trips = listTripLogs(tenantId);
    expect(trips.length).toBe(1);
    expect(trips[0].situationStatus).toBe('ACCIDENT');

    const audits = getAuditLogs(tenantId);
    expect(audits.some((a) => a.action === 'INCIDENT_RECORD')).toBe(true);
  });

  it('records gasoline/fuel purchase with receipt, updates vehicle odometer, and syncs to ledger', () => {
    const fuel = recordFuelLog(
      tenantId,
      {
        id: 'fuel-001',
        vehicleId: 'veh-1',
        vehiclePlate: 'NCA-9988',
        date: '2026-11-28',
        time: '08:30',
        fuelType: 'DIESEL',
        liters: 65.5,
        pricePerLiter: 62.5,
        totalAmount: 4093.75,
        odometer: 45150,
        gasStation: 'Petron Expressway NLEX Northbound',
        orNumber: 'OR-99812-PETRON',
        driverName: 'Carding Santos',
        receiptPhotoDataUrl: 'data:image/png;base64,receiptsample',
        projectId: 'proj-bulacan-01',
        createdAt: '2026-11-28T08:30:00Z',
      },
      true,
      'Fleet Supervisor'
    );

    expect(fuel.syncedToLedger).toBe(true);
    expect(fuel.ledgerEntryId).toBeDefined();

    // Verify ledger has this expense
    const ledger = listEntries(tenantId);
    const fuelExpense = ledger.find((e): e is ExpenseEntry => e.kind === 'EXPENSE' && e.category === 'FUEL_GAS_DIESEL');
    expect(fuelExpense).toBeDefined();
    expect(fuelExpense?.amountCents).toBe(409375);

    // Verify fleet summary
    const summary = getTransportSummary(tenantId);
    expect(summary.totalFuelSpend).toBeCloseTo(4093.75);
    expect(summary.totalFuelLiters).toBeCloseTo(65.5);
  });

  it('records maintenance/repair with odometer, replaced parts, shop, cost, receipt, and photos', () => {
    const maint = recordMaintenanceLog(
      tenantId,
      {
        id: 'maint-001',
        vehicleId: 'veh-1',
        vehiclePlate: 'NCA-9988',
        driverOrCustodian: 'Carding Santos',
        date: '2026-11-28',
        serviceType: 'PMS_CHANGE_OIL',
        odometer: 45500,
        replacedParts: 'Fully synthetic diesel oil 7L, OEM Oil filter, Air filter, Front brake pads',
        shopOrMechanic: 'Banawe Heavy Diesel Auto Clinic',
        totalAmount: 7300,
        invoiceOrNumber: 'INV-44120',
        receiptPhotoDataUrl: 'data:image/png;base64,invphoto',
        beforeAfterPhotos: [],
        projectId: 'proj-bulacan-01',
        notes: 'PMS 45,000 km routine service completed satisfactorily.',
        createdAt: '2026-11-28T10:00:00Z',
      },
      true,
      'Fleet Supervisor'
    );

    expect(maint.syncedToLedger).toBe(true);
    expect(maint.totalAmount).toBe(7300);

    const maintList = listMaintenanceLogs(tenantId);
    expect(maintList.length).toBe(1);
    expect(maintList[0].replacedParts).toContain('Fully synthetic diesel oil');

    const summary = getTransportSummary(tenantId);
    expect(summary.totalMaintenanceSpend).toBe(7300);

    // Verify ledger directly received the expense for the project
    const ledger = listEntries(tenantId);
    const maintExpense = ledger.find((e): e is ExpenseEntry => e.kind === 'EXPENSE' && e.category === 'VEHICLE_MAINTENANCE');
    expect(maintExpense).toBeDefined();
    expect(maintExpense?.projectId).toBe('proj-bulacan-01');
    expect(maintExpense?.amountCents).toBe(730000);
    expect(maintExpense?.supplier).toBe('Banawe Heavy Diesel Auto Clinic');
    expect(maintExpense?.receipts.length).toBe(1);
  });

  it('automatically resolves vehicle active project and posts directly to that project expense ledger', () => {
    // 1. Register a vehicle assigned to Project Metro Rail 05
    const vehicle = saveVehicle(
      tenantId,
      {
        plateNo: 'NDB-9922',
        makeModel: 'Toyota Hilux 4x4 Site Pickup',
        category: 'PROJECT_SERVICE',
        fuelType: 'DIESEL',
        currentOdometer: 52000,
        assignedProjectId: 'proj-metro-rail-05',
        assignedProjectTitle: 'Metro Rail Line 7 Site Works',
      },
      'Fleet Manager'
    );

    // 2. Check active project detection
    const active = getVehicleActiveProject(tenantId, vehicle.id);
    expect(active.projectId).toBe('proj-metro-rail-05');
    expect(active.projectTitle).toBe('Metro Rail Line 7 Site Works');

    // 3. Record repair WITHOUT passing projectId explicitly
    const maint = recordMaintenanceLog(
      tenantId,
      {
        id: 'maint-auto-proj-1',
        vehicleId: vehicle.id,
        vehiclePlate: vehicle.plateNo,
        driverOrCustodian: 'Kuya Bert',
        date: '2026-11-28',
        serviceType: 'TIRES_BRAKES',
        odometer: 52400,
        replacedParts: 'Front & Rear Brake Shoes, Master Cylinder Bleeding',
        shopOrMechanic: 'Banawe Brakes Center',
        totalAmount: 9500,
        invoiceOrNumber: 'INV-88991',
        receiptPhotoDataUrl: 'data:image/png;base64,brakereceipt',
        beforeAfterPhotos: [],
        createdAt: '2026-11-28T11:00:00Z',
      },
      true,
      'Fleet Manager'
    );

    // Must be assigned to the project the vehicle is being used on
    expect(maint.projectId).toBe('proj-metro-rail-05');
    expect(maint.projectTitle).toBe('Metro Rail Line 7 Site Works');
    expect(maint.syncedToLedger).toBe(true);

    // Must exist directly in the project expenses ledger
    const ledger = listEntries(tenantId);
    const railExpense = ledger.find(
      (e): e is ExpenseEntry => e.kind === 'EXPENSE' && e.id === `maint-${maint.id}`
    );
    expect(railExpense).toBeDefined();
    expect(railExpense?.projectId).toBe('proj-metro-rail-05');
    expect(railExpense?.amountCents).toBe(950000);
    expect(railExpense?.category).toBe('VEHICLE_MAINTENANCE');
    expect(railExpense?.supplier).toBe('Banawe Brakes Center');
    expect(railExpense?.receipts.length).toBe(1);
  });

  it('records toll/tools and updates summary', () => {
    recordTollToolLog(
      tenantId,
      {
        id: 'toll-001',
        vehicleId: 'veh-1',
        vehiclePlate: 'NCA-9988',
        driverName: 'Carding Santos',
        date: '2026-11-28',
        category: 'TOLL_RFID',
        amount: 345,
        description: 'Easytrip NLEX Balintawak to San Fernando Exit',
        projectId: 'proj-bulacan-01',
        createdAt: '2026-11-28T09:00:00Z',
      },
      'Carding Santos'
    );

    const tolls = listTollToolLogs(tenantId);
    expect(tolls.length).toBe(1);
    expect(tolls[0].amount).toBe(345);

    const summary = getTransportSummary(tenantId);
    expect(summary.totalTollsToolsSpend).toBe(345);
  });
});
