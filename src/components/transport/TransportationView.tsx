import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  Vehicle,
  TripMovementLog,
  FuelLog,
  MaintenanceRepairLog,
  TollToolLog,
  VehicleCategory,
  VehicleStatus,
  TripPurpose,
  SituationStatus,
  listVehicles,
  saveVehicle,
  listTrips,
  recordTrip,
  listFuelLogs,
  recordFuelLog,
  listMaintenanceLogs,
  recordMaintenanceLog,
  listTollToolLogs,
  recordTollToolLog,
  getVehicleActiveProject,
} from '../../utils/transportStore';
import { getAllProjectOptions, PROJECTS_UPDATED_EVENT, OpportunityProjectOption } from '../../utils/opportunityProjects';
import { prepareUpload } from '../../utils/fileCompression';
import { isSafeRasterImageDataUrl } from '../../utils/safeUrl';
import {
  Truck,
  Car,
  Fuel,
  Wrench,
  AlertTriangle,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  MapPin,
  Calendar,
  User,
  Users,
  Camera,
  FileText,
  DollarSign,
  Layers,
  ShieldAlert,
  ArrowRight,
  Eye,
  Check,
  X,
  Gauge,
  Sparkles,
  Receipt,
  Navigation,
  Activity,
} from 'lucide-react';

interface TransportationViewProps {
  setActiveTab?: (tab: string) => void;
}

export const TransportationView: React.FC<TransportationViewProps> = ({ setActiveTab }) => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || 'default';

  // Master Navigation Sub-Tabs
  const [activeSubTab, setActiveSubTab] = useState<
    'VEHICLES' | 'TRIPS' | 'FUEL' | 'MAINTENANCE' | 'TOLLS' | 'INCIDENTS'
  >('TRIPS');

  // Data States
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [trips, setTrips] = useState<TripMovementLog[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>([]);
  const [maintenanceLogs, setMaintenanceLogs] = useState<MaintenanceRepairLog[]>([]);
  const [tollLogs, setTollLogs] = useState<TollToolLog[]>([]);
  const [projects, setProjects] = useState<OpportunityProjectOption[]>([]);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVehicleFilter, setSelectedVehicleFilter] = useState('ALL');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');

  // Modals
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);

  const [showTripModal, setShowTripModal] = useState(false);
  const [showFuelModal, setShowFuelModal] = useState(false);
  const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
  const [showTollModal, setShowTollModal] = useState(false);
  const [inspectTrip, setInspectTrip] = useState<TripMovementLog | null>(null);

  // Initial Load
  const refreshAllData = () => {
    if (!tenantId) return;
    setVehicles(listVehicles(tenantId));
    setTrips(listTrips(tenantId));
    setFuelLogs(listFuelLogs(tenantId));
    setMaintenanceLogs(listMaintenanceLogs(tenantId));
    setTollLogs(listTollToolLogs(tenantId));
    const opps = getAllProjectOptions(tenantId);
    setProjects(opps);
  };

  useEffect(() => {
    refreshAllData();
    const onProjectsUpdated = () => setProjects(getAllProjectOptions(tenantId));
    window.addEventListener(PROJECTS_UPDATED_EVENT, onProjectsUpdated);
    return () => window.removeEventListener(PROJECTS_UPDATED_EVENT, onProjectsUpdated);
  }, [tenantId]);

  // Escape key closes whichever transport modal is open
  useEffect(() => {
    if (!showTripModal && !showFuelModal && !showMaintenanceModal && !showTollModal && !showVehicleModal && !inspectTrip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setShowTripModal(false);
      setShowFuelModal(false);
      setShowMaintenanceModal(false);
      setShowTollModal(false);
      setShowVehicleModal(false);
      setInspectTrip(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTripModal, showFuelModal, showMaintenanceModal, showTollModal, showVehicleModal, inspectTrip]);

  // Totals & Analytics
  const stats = useMemo(() => {
    const totalDistance = trips.reduce((sum, t) => sum + (t.distanceKm || 0), 0);
    const totalFuelSpent = fuelLogs.reduce((sum, f) => sum + (f.totalAmount || 0), 0);
    const totalFuelLiters = fuelLogs.reduce((sum, f) => sum + (f.liters || 0), 0);
    const totalMaintenanceSpent = maintenanceLogs.reduce((sum, m) => sum + (m.totalAmount || 0), 0);
    const totalIncidents = trips.filter(t => t.situationStatus === 'ACCIDENT' || t.situationStatus === 'NEAR_MISS').length;
    const activeVehicles = vehicles.filter(v => v.status === 'AVAILABLE' || v.status === 'IN_TRANSIT').length;

    return {
      totalDistance,
      totalFuelSpent,
      totalFuelLiters,
      totalMaintenanceSpent,
      totalIncidents,
      activeVehicles,
      totalVehicles: vehicles.length,
    };
  }, [vehicles, trips, fuelLogs, maintenanceLogs]);

  // Filtered Trips
  const filteredTrips = useMemo(() => {
    return trips.filter(t => {
      if (selectedVehicleFilter !== 'ALL' && t.vehicleId !== selectedVehicleFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        t.vehiclePlate.toLowerCase().includes(q) ||
        t.driverName.toLowerCase().includes(q) ||
        t.passengers.toLowerCase().includes(q) ||
        (t.startPoint && t.startPoint.toLowerCase().includes(q)) ||
        (t.endPoint && t.endPoint.toLowerCase().includes(q)) ||
        (t.projectTitle && t.projectTitle.toLowerCase().includes(q)) ||
        (t.situationDetails && t.situationDetails.toLowerCase().includes(q))
      );
    });
  }, [trips, selectedVehicleFilter, searchQuery]);

  // Filtered Incidents
  const incidentTrips = useMemo(() => {
    return trips.filter(t => t.situationStatus !== 'NORMAL');
  }, [trips]);

  // -------------------------------------------------------------------------
  // FORM STATES FOR NEW TRIP
  // -------------------------------------------------------------------------
  const [tripForm, setTripForm] = useState<{
    vehicleId: string;
    purpose: TripPurpose;
    driverName: string;
    driverContact: string;
    passengers: string;
    projectId: string;
    departureDate: string;
    departureTime: string;
    startPoint: string;
    startOdometer: number;
    arrivalDate: string;
    arrivalTime: string;
    endPoint: string;
    endOdometer: number;
    situationStatus: SituationStatus;
    situationDetails: string;
    photoEvidence: { id: string; title: string; dataUrl: string; timestamp: string }[];
  }>({
    vehicleId: '',
    purpose: 'PROJECT_OPERATIONS',
    driverName: currentUser?.fullName || '',
    driverContact: '',
    passengers: '',
    projectId: '',
    departureDate: new Date().toISOString().split('T')[0],
    departureTime: new Date().toTimeString().slice(0, 5),
    startPoint: 'Company Head Office',
    startOdometer: 0,
    arrivalDate: new Date().toISOString().split('T')[0],
    arrivalTime: new Date().toTimeString().slice(0, 5),
    endPoint: '',
    endOdometer: 0,
    situationStatus: 'NORMAL',
    situationDetails: '',
    photoEvidence: [],
  });

  const handleSelectTripVehicle = (vId: string) => {
    const v = vehicles.find(item => item.id === vId);
    if (v) {
      setTripForm(prev => ({
        ...prev,
        vehicleId: v.id,
        driverName: prev.driverName || v.defaultDriver || '',
        startOdometer: v.currentOdometer,
        endOdometer: v.currentOdometer,
      }));
    }
  };

  const handleSaveTrip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tripForm.vehicleId) {
      alert('Please select a vehicle.');
      return;
    }
    if (!tripForm.driverName.trim()) {
      alert('Please input the driver name.');
      return;
    }
    if (tripForm.endOdometer < tripForm.startOdometer) {
      alert('End Odometer cannot be lower than Start Odometer.');
      return;
    }

    const v = vehicles.find(item => item.id === tripForm.vehicleId);
    const p = projects.find(item => item.id === tripForm.projectId);
    const distanceKm = Math.max(0, tripForm.endOdometer - tripForm.startOdometer);

    const newTrip: TripMovementLog = {
      id: `trip-${Date.now()}`,
      vehicleId: tripForm.vehicleId,
      vehiclePlate: v?.plateNo || 'UNKNOWN',
      vehicleModel: v?.makeModel || 'Service Vehicle',
      purpose: tripForm.purpose,
      driverName: tripForm.driverName,
      driverContact: tripForm.driverContact,
      passengers: tripForm.passengers,
      projectId: tripForm.projectId || undefined,
      projectTitle: p ? `[${p.refNo}] ${p.title}` : undefined,
      departureDate: tripForm.departureDate,
      departureTime: tripForm.departureTime,
      startPoint: tripForm.startPoint,
      startOdometer: Number(tripForm.startOdometer),
      arrivalDate: tripForm.arrivalDate,
      arrivalTime: tripForm.arrivalTime,
      endPoint: tripForm.endPoint,
      endOdometer: Number(tripForm.endOdometer),
      distanceKm,
      situationStatus: tripForm.situationStatus,
      situationDetails: tripForm.situationDetails,
      photoEvidence: tripForm.photoEvidence,
      createdAt: new Date().toISOString(),
    };

    recordTrip(tenantId, newTrip, currentUser?.fullName || 'User');
    setShowTripModal(false);
    refreshAllData();
  };

  // -------------------------------------------------------------------------
  // FORM STATES FOR GASOLINE / FUEL
  // -------------------------------------------------------------------------
  const [fuelForm, setFuelForm] = useState<{
    vehicleId: string;
    driverName: string;
    date: string;
    time: string;
    gasStation: string;
    fuelType: string;
    odometer: number;
    liters: number;
    pricePerLiter: number;
    totalAmount: number;
    orNumber: string;
    receiptPhotoDataUrl: string;
    projectId: string;
    syncLedger: boolean;
  }>({
    vehicleId: '',
    driverName: currentUser?.fullName || '',
    date: new Date().toISOString().split('T')[0],
    time: new Date().toTimeString().slice(0, 5),
    gasStation: 'Shell Gas Station',
    fuelType: 'Diesel',
    odometer: 0,
    liters: 0,
    pricePerLiter: 62.5,
    totalAmount: 0,
    orNumber: '',
    receiptPhotoDataUrl: '',
    projectId: '',
    syncLedger: true,
  });

  const handleSaveFuel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuelForm.vehicleId) {
      alert('Please select a vehicle.');
      return;
    }
    const v = vehicles.find(item => item.id === fuelForm.vehicleId);
    const p = projects.find(item => item.id === fuelForm.projectId);

    const log: FuelLog = {
      id: `fuel-${Date.now()}`,
      vehicleId: fuelForm.vehicleId,
      vehiclePlate: v?.plateNo || 'VEHICLE',
      driverName: fuelForm.driverName,
      date: fuelForm.date,
      time: fuelForm.time,
      gasStation: fuelForm.gasStation,
      fuelType: fuelForm.fuelType,
      odometer: Number(fuelForm.odometer),
      liters: Number(fuelForm.liters),
      pricePerLiter: Number(fuelForm.pricePerLiter),
      totalAmount: Number(fuelForm.totalAmount),
      orNumber: fuelForm.orNumber,
      receiptPhotoDataUrl: fuelForm.receiptPhotoDataUrl,
      projectId: fuelForm.projectId || undefined,
      projectTitle: p ? `[${p.refNo}] ${p.title}` : undefined,
      createdAt: new Date().toISOString(),
    };

    recordFuelLog(tenantId, log, fuelForm.syncLedger, currentUser?.fullName || 'User');
    setShowFuelModal(false);
    refreshAllData();
  };

  // -------------------------------------------------------------------------
  // FORM STATES FOR MAINTENANCE / REPAIRS
  // -------------------------------------------------------------------------
  const [maintForm, setMaintForm] = useState<{
    vehicleId: string;
    driverOrCustodian: string;
    date: string;
    odometer: number;
    serviceType: MaintenanceRepairLog['serviceType'];
    replacedParts: string;
    shopOrMechanic: string;
    totalAmount: number;
    invoiceOrNumber: string;
    receiptPhotoDataUrl: string;
    beforeAfterPhotos: { id: string; title: string; dataUrl: string; timestamp: string }[];
    projectId: string;
    notes: string;
    syncLedger: boolean;
  }>({
    vehicleId: '',
    driverOrCustodian: currentUser?.fullName || '',
    date: new Date().toISOString().split('T')[0],
    odometer: 0,
    serviceType: 'PMS_CHANGE_OIL',
    replacedParts: 'Engine Oil 15W-40 (7L), OEM Oil Filter, Washer Fluid',
    shopOrMechanic: 'Toyota Authorized Service Center',
    totalAmount: 6500,
    invoiceOrNumber: '',
    receiptPhotoDataUrl: '',
    beforeAfterPhotos: [],
    projectId: '',
    notes: '',
    syncLedger: true,
  });

  const handleSaveMaintenance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintForm.vehicleId) {
      alert('Please select a vehicle.');
      return;
    }
    const v = vehicles.find(item => item.id === maintForm.vehicleId);
    let targetProjectId = maintForm.projectId;
    let targetProjectTitle: string | undefined;

    if (!targetProjectId || targetProjectId === 'GENERAL') {
      const activeProj = getVehicleActiveProject(tenantId, maintForm.vehicleId);
      if (activeProj.projectId) {
        targetProjectId = activeProj.projectId;
        targetProjectTitle = activeProj.projectTitle;
      }
    }

    if (targetProjectId && targetProjectId !== 'GENERAL') {
      const p = projects.find(item => item.id === targetProjectId);
      if (p) {
        targetProjectTitle = `[${p.refNo}] ${p.title}`;
      }
    }

    const log: MaintenanceRepairLog = {
      id: `maint-${Date.now()}`,
      vehicleId: maintForm.vehicleId,
      vehiclePlate: v?.plateNo || 'VEHICLE',
      driverOrCustodian: maintForm.driverOrCustodian,
      date: maintForm.date,
      odometer: Number(maintForm.odometer),
      serviceType: maintForm.serviceType,
      replacedParts: maintForm.replacedParts,
      shopOrMechanic: maintForm.shopOrMechanic,
      totalAmount: Number(maintForm.totalAmount),
      invoiceOrNumber: maintForm.invoiceOrNumber,
      receiptPhotoDataUrl: maintForm.receiptPhotoDataUrl,
      beforeAfterPhotos: maintForm.beforeAfterPhotos,
      projectId: targetProjectId || undefined,
      projectTitle: targetProjectTitle,
      notes: maintForm.notes,
      createdAt: new Date().toISOString(),
    };

    // Always records directly into Project Expenses in Company Ledger
    recordMaintenanceLog(tenantId, log, true, currentUser?.fullName || 'User');
    setShowMaintenanceModal(false);
    refreshAllData();
  };

  // -------------------------------------------------------------------------
  // FORM STATES FOR TOLL & TOOLS
  // -------------------------------------------------------------------------
  const [tollForm, setTollForm] = useState<{
    vehicleId: string;
    driverName: string;
    date: string;
    category: TollToolLog['category'];
    description: string;
    amount: number;
    receiptPhotoDataUrl: string;
    projectId: string;
  }>({
    vehicleId: '',
    driverName: currentUser?.fullName || '',
    date: new Date().toISOString().split('T')[0],
    category: 'TOLL_RFID',
    description: 'Easytrip RFID Reload - Balintawak Toll Plaza',
    amount: 1000,
    receiptPhotoDataUrl: '',
    projectId: '',
  });

  const handleSaveToll = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tollForm.vehicleId) {
      alert('Please select a vehicle.');
      return;
    }
    const v = vehicles.find(item => item.id === tollForm.vehicleId);
    const p = projects.find(item => item.id === tollForm.projectId);

    const log: TollToolLog = {
      id: `toll-${Date.now()}`,
      vehicleId: tollForm.vehicleId,
      vehiclePlate: v?.plateNo || 'VEHICLE',
      driverName: tollForm.driverName,
      date: tollForm.date,
      category: tollForm.category,
      description: tollForm.description,
      amount: Number(tollForm.amount),
      receiptPhotoDataUrl: tollForm.receiptPhotoDataUrl,
      projectId: tollForm.projectId || undefined,
      projectTitle: p ? `[${p.refNo}] ${p.title}` : undefined,
      createdAt: new Date().toISOString(),
    };

    recordTollToolLog(tenantId, log, currentUser?.fullName || 'User');
    setShowTollModal(false);
    refreshAllData();
  };

  // Photo upload helper
  const handleUploadPhoto = async (
    file: File,
    onSuccess: (dataUrl: string) => void
  ) => {
    try {
      const prepared = await prepareUpload(file);
      onSuccess(prepared.dataUrl);
    } catch (err) {
      console.error('Failed to compress/read photo:', err);
      alert('Failed to process image file.');
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-7xl mx-auto px-2 sm:px-4">
      {/* Top Banner Header */}
      <div className="p-6 rounded-3xl bg-linear-to-r from-slate-900 via-sky-950 to-blue-950 border border-sky-500/30 shadow-2xl relative overflow-hidden">
        <div className="absolute right-0 top-0 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30">
                <Truck className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2">
                  <span>Transportation &amp; Fleet Logistics</span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                    Odometer &amp; Driver Audited
                  </span>
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed mt-0.5">
                  Track project service vehicles, personnel transport, client meetings, onsite vehicles, gasoline, repairs, and accident evidence.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => {
                setTripForm({
                  vehicleId: vehicles[0]?.id || '',
                  purpose: 'PROJECT_OPERATIONS',
                  driverName: currentUser?.fullName || vehicles[0]?.defaultDriver || '',
                  driverContact: '',
                  passengers: '',
                  projectId: '',
                  departureDate: new Date().toISOString().split('T')[0],
                  departureTime: new Date().toTimeString().slice(0, 5),
                  startPoint: 'Company Head Office',
                  startOdometer: vehicles[0]?.currentOdometer || 0,
                  arrivalDate: new Date().toISOString().split('T')[0],
                  arrivalTime: new Date().toTimeString().slice(0, 5),
                  endPoint: '',
                  endOdometer: vehicles[0]?.currentOdometer || 0,
                  situationStatus: 'NORMAL',
                  situationDetails: '',
                  photoEvidence: [],
                });
                setShowTripModal(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-lg shadow-blue-600/30 transition"
            >
              <Navigation className="w-4 h-4" />
              <span>+ Log Trip / Movement</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setFuelForm(prev => ({
                  ...prev,
                  vehicleId: vehicles[0]?.id || '',
                  driverName: currentUser?.fullName || vehicles[0]?.defaultDriver || '',
                  odometer: vehicles[0]?.currentOdometer || 0,
                }));
                setShowFuelModal(true);
              }}
              className="px-3.5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-md transition"
            >
              <Fuel className="w-4 h-4" />
              <span>+ Gasoline / Fuel</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMaintForm(prev => ({
                  ...prev,
                  vehicleId: vehicles[0]?.id || '',
                  odometer: vehicles[0]?.currentOdometer || 0,
                }));
                setShowMaintenanceModal(true);
              }}
              className="px-3.5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-md transition"
            >
              <Wrench className="w-4 h-4" />
              <span>+ Repair / PMS</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingVehicle(null);
                setShowVehicleModal(true);
              }}
              className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Car className="w-4 h-4 text-sky-400" />
              <span>+ Vehicle</span>
            </button>
          </div>
        </div>

        {/* Quick KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6 pt-5 border-t border-slate-800/80">
          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Active Fleet</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xl font-black text-white">{stats.activeVehicles}</span>
              <span className="text-xs text-slate-500">/ {stats.totalVehicles} units</span>
            </div>
          </div>

          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Total Traveled</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xl font-black text-sky-400 font-mono">{stats.totalDistance.toLocaleString()}</span>
              <span className="text-xs text-slate-500 font-mono">km</span>
            </div>
          </div>

          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Total Fuel (Liters)</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xl font-black text-emerald-400 font-mono">{stats.totalFuelLiters.toLocaleString()}</span>
              <span className="text-xs text-slate-500 font-mono">L</span>
            </div>
          </div>

          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Gasoline Cost</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xs text-slate-400 font-mono">₱</span>
              <span className="text-lg font-black text-emerald-400 font-mono">{stats.totalFuelSpent.toLocaleString()}</span>
            </div>
          </div>

          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Repairs &amp; PMS</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-xs text-slate-400 font-mono">₱</span>
              <span className="text-lg font-black text-amber-400 font-mono">{stats.totalMaintenanceSpent.toLocaleString()}</span>
            </div>
          </div>

          <div className="bg-slate-900/90 rounded-2xl p-3 border border-slate-800">
            <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">Accidents / Incidents</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className={`text-xl font-black font-mono ${stats.totalIncidents > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {stats.totalIncidents}
              </span>
              <span className="text-xs text-slate-500 font-mono">{stats.totalIncidents > 0 ? 'Recorded' : 'Zero (Clean)'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs Selector */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-900 rounded-2xl border border-slate-800 overflow-x-auto text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveSubTab('TRIPS')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'TRIPS'
              ? 'bg-blue-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Navigation className="w-3.5 h-3.5" />
          <span>Trip &amp; Movement Logs</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/60 font-mono">
            {trips.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('VEHICLES')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'VEHICLES'
              ? 'bg-blue-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Truck className="w-3.5 h-3.5" />
          <span>Vehicles &amp; Onsite Fleet</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/60 font-mono">
            {vehicles.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('FUEL')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'FUEL'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Fuel className="w-3.5 h-3.5" />
          <span>Gasoline &amp; Fuel Records</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/60 font-mono">
            {fuelLogs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('MAINTENANCE')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'MAINTENANCE'
              ? 'bg-amber-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>Maintenance &amp; Repairs</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/60 font-mono">
            {maintenanceLogs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('TOLLS')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'TOLLS'
              ? 'bg-indigo-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <Receipt className="w-3.5 h-3.5" />
          <span>Tolls, Parking &amp; Tools</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/60 font-mono">
            {tollLogs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('INCIDENTS')}
          className={`px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer transition shrink-0 ${
            activeSubTab === 'INCIDENTS'
              ? 'bg-rose-600 text-white shadow-md'
              : 'text-slate-400 hover:text-rose-400 hover:bg-slate-800'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          <span>Accidents &amp; Situation Audit</span>
          {incidentTrips.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-950 text-rose-300 font-mono border border-rose-800">
              {incidentTrips.length}
            </span>
          )}
        </button>
      </div>

      {/* =====================================================================
          TAB 1: TRIPS & TRAVEL MOVEMENTS
         ===================================================================== */}
      {activeSubTab === 'TRIPS' && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 w-full md:w-auto flex-1 max-w-md">
              <div className="relative w-full">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search by driver, plate, passengers, route, or situation notes..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto justify-end">
              <label className="text-slate-400 text-[11px] font-mono">Filter Vehicle:</label>
              <select
                value={selectedVehicleFilter}
                onChange={e => setSelectedVehicleFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono"
              >
                <option value="ALL">All Vehicles</option>
                {vehicles.map(v => (
                  <option key={v.id} value={v.id}>
                    [{v.plateNo}] {v.makeModel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Trips Table */}
          {filteredTrips.length === 0 ? (
            <div className="p-12 text-center rounded-3xl bg-slate-900/60 border border-slate-800 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-sky-500/10 text-sky-400 mx-auto flex items-center justify-center">
                <Navigation className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-white">No Travel Movements Recorded</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Every vehicle movement, driver dispatch, odometer tracking, and passenger list will appear here with complete audit trail.
              </p>
              <button
                type="button"
                onClick={() => setShowTripModal(true)}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-md transition"
              >
                <Plus className="w-4 h-4" />
                <span>Log First Travel Movement</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800 font-mono">
                    <th className="px-3 py-3">Date / Time</th>
                    <th className="px-3 py-3">Vehicle</th>
                    <th className="px-3 py-3">Driver &amp; Passengers</th>
                    <th className="px-3 py-3">Route (Origin ➔ Destination)</th>
                    <th className="px-3 py-3 text-center">Odometer</th>
                    <th className="px-3 py-3 text-center">Distance</th>
                    <th className="px-3 py-3">Purpose &amp; Project</th>
                    <th className="px-3 py-3 text-center">Condition</th>
                    <th className="px-3 py-3 text-center">Evidence</th>
                    <th className="px-3 py-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredTrips.map(trip => {
                    const isAccident = trip.situationStatus === 'ACCIDENT';
                    const isIssue = trip.situationStatus !== 'NORMAL';

                    return (
                      <tr key={trip.id} className="hover:bg-slate-800/40 transition group">
                        <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px]">
                          <div className="text-white font-bold">{trip.departureDate}</div>
                          <div className="text-slate-500 text-[10px]">
                            {trip.departureTime} &rarr; {trip.arrivalTime || 'Ongoing'}
                          </div>
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded font-mono font-bold bg-slate-950 text-sky-300 border border-slate-800 text-xs">
                            {trip.vehiclePlate}
                          </span>
                          <p className="text-[10px] text-slate-400 truncate max-w-[140px] mt-0.5">
                            {trip.vehicleModel}
                          </p>
                        </td>

                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1 font-bold text-white text-xs">
                            <User className="w-3 h-3 text-blue-400" />
                            <span>{trip.driverName}</span>
                          </div>
                          {trip.passengers && (
                            <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5 truncate max-w-[160px]">
                              <Users className="w-3 h-3 text-slate-500 shrink-0" />
                              <span className="truncate" title={trip.passengers}>
                                {trip.passengers}
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 text-xs">
                          <div className="flex items-center gap-1.5 text-slate-300">
                            <span className="font-medium truncate max-w-[110px]" title={trip.startPoint}>
                              {trip.startPoint}
                            </span>
                            <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                            <span className="font-bold text-white truncate max-w-[120px]" title={trip.endPoint}>
                              {trip.endPoint}
                            </span>
                          </div>
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap font-mono text-[11px]">
                          <span className="text-slate-400">{trip.startOdometer.toLocaleString()}</span>
                          <span className="text-slate-600 mx-1">&rarr;</span>
                          <span className="text-sky-300 font-bold">{trip.endOdometer.toLocaleString()}</span>
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20 font-mono font-black text-xs">
                            {trip.distanceKm.toLocaleString()} km
                          </span>
                        </td>

                        <td className="px-3 py-3">
                          <span className="text-[10px] uppercase font-bold text-slate-300 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800">
                            {trip.purpose.replace(/_/g, ' ')}
                          </span>
                          {trip.projectTitle && (
                            <p className="text-[10px] text-blue-400 font-mono truncate max-w-[140px] mt-1" title={trip.projectTitle}>
                              {trip.projectTitle}
                            </p>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          {isAccident ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 inline-flex items-center gap-1 animate-pulse">
                              <AlertTriangle className="w-3 h-3" />
                              <span>ACCIDENT</span>
                            </span>
                          ) : isIssue ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              <span>{trip.situationStatus}</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>CLEAN</span>
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          {trip.photoEvidence.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setInspectTrip(trip)}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Camera className="w-3 h-3" />
                              <span>{trip.photoEvidence.length} Photos</span>
                            </button>
                          ) : (
                            <span className="text-slate-600 font-mono text-[10px]">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspectTrip(trip)}
                            className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition shadow"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Details</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 2: VEHICLES & ONSITE FLEET
         ===================================================================== */}
      {activeSubTab === 'VEHICLES' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {vehicles.map(v => (
              <div
                key={v.id}
                className="rounded-3xl bg-slate-900 border border-slate-800 p-5 space-y-4 shadow-lg hover:border-slate-700 transition flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <span className="px-3 py-1 rounded-xl bg-slate-950 border border-slate-700 font-mono font-black text-sky-300 text-sm tracking-wider">
                      {v.plateNo}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                        v.status === 'AVAILABLE'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : v.status === 'IN_TRANSIT'
                          ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                          : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      }`}
                    >
                      {v.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-white">{v.makeModel}</h3>
                    <p className="text-[11px] font-mono text-slate-400 uppercase mt-0.5">
                      Category: <strong className="text-slate-200">{v.category.replace(/_/g, ' ')}</strong>
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-slate-950 p-3 rounded-2xl border border-slate-800/80">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block">Odometer</span>
                      <strong className="text-sky-300 font-black text-sm">{v.currentOdometer.toLocaleString()} km</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block">Fuel Type</span>
                      <strong className="text-slate-300">{v.fuelType}</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-800/60">
                      <span className="text-[10px] text-slate-500 uppercase block">Driver / Custodian</span>
                      <strong className="text-white text-xs">{v.defaultDriver || 'No assigned driver'}</strong>
                      {v.driverLicenseNo && (
                        <span className="text-[10px] text-slate-400 block font-mono">License: {v.driverLicenseNo}</span>
                      )}
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-800/60 flex items-center justify-between">
                      <span className="text-[10px] text-slate-500 uppercase block">Project Used On</span>
                      <span className="text-amber-400 font-bold text-xs truncate max-w-[200px]" title={v.assignedProjectTitle || 'General Operations'}>
                        {v.assignedProjectTitle || (projects.find(p => p.id === v.assignedProjectId)?.title) || 'General Operations'}
                      </span>
                    </div>
                  </div>

                  {v.notes && <p className="text-[11px] text-slate-400 leading-relaxed italic">{v.notes}</p>}
                </div>

                <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTripForm(prev => ({
                        ...prev,
                        vehicleId: v.id,
                        driverName: v.defaultDriver || prev.driverName,
                        startOdometer: v.currentOdometer,
                        endOdometer: v.currentOdometer,
                      }));
                      setShowTripModal(true);
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow transition"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Dispatch</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const activeProj = getVehicleActiveProject(tenantId, v.id);
                      setMaintForm(prev => ({
                        ...prev,
                        vehicleId: v.id,
                        odometer: v.currentOdometer,
                        projectId: activeProj.projectId || v.assignedProjectId || '',
                        driverOrCustodian: v.defaultDriver || prev.driverOrCustodian,
                      }));
                      setShowMaintenanceModal(true);
                    }}
                    className="py-2 px-2.5 rounded-xl bg-amber-950/80 hover:bg-amber-900/90 text-amber-300 text-xs font-bold border border-amber-600/40 flex items-center gap-1 cursor-pointer transition"
                    title="Directly record repair / maintenance for this vehicle to project expenses"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>+ Repair</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingVehicle(v);
                      setShowVehicleModal(true);
                    }}
                    className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold border border-slate-700 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 3: GASOLINE & FUEL LOGS
         ===================================================================== */}
      {activeSubTab === 'FUEL' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Fuel className="w-4 h-4 text-emerald-400" />
              <span>Gasoline &amp; Fuel Purchases Log</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setFuelForm(prev => ({
                  ...prev,
                  vehicleId: vehicles[0]?.id || '',
                  driverName: currentUser?.fullName || vehicles[0]?.defaultDriver || '',
                  odometer: vehicles[0]?.currentOdometer || 0,
                }));
                setShowFuelModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow transition"
            >
              <Plus className="w-4 h-4" />
              <span>Record Gasoline Purchase</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800 font-mono">
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Vehicle</th>
                  <th className="px-3 py-3">Driver</th>
                  <th className="px-3 py-3">Gas Station</th>
                  <th className="px-3 py-3 text-center">Odometer</th>
                  <th className="px-3 py-3 text-center">Fuel</th>
                  <th className="px-3 py-3 text-right">Rate (₱/L)</th>
                  <th className="px-3 py-3 text-right">Total Amount</th>
                  <th className="px-3 py-3">Project / Tag</th>
                  <th className="px-3 py-3 text-center">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {fuelLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-800/40 transition">
                    <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] text-slate-300">
                      {log.date} <span className="text-slate-500 text-[10px]">{log.time}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap font-mono font-bold text-sky-300">
                      {log.vehiclePlate}
                    </td>
                    <td className="px-3 py-3 text-white font-medium">{log.driverName}</td>
                    <td className="px-3 py-3 text-slate-300">{log.gasStation}</td>
                    <td className="px-3 py-3 text-center font-mono text-slate-300">
                      {log.odometer.toLocaleString()} km
                    </td>
                    <td className="px-3 py-3 text-center font-mono text-emerald-400 font-bold">
                      {log.liters.toFixed(1)} L ({log.fuelType})
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-slate-400">
                      ₱{log.pricePerLiter.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-black text-emerald-400 text-sm">
                      ₱{log.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-3 text-xs text-blue-400 font-mono truncate max-w-[140px]">
                      {log.projectTitle || 'General Fleet'}
                    </td>
                    <td className="px-3 py-3 text-center">
                      {isSafeRasterImageDataUrl(log.receiptPhotoDataUrl) ? (
                        <a
                          href={log.receiptPhotoDataUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800 text-[10px] font-bold hover:underline inline-flex items-center gap-1"
                        >
                          <Camera className="w-3 h-3" /> View OR
                        </a>
                      ) : (
                        <span className="text-slate-600 font-mono text-[10px]">No Photo</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 4: MAINTENANCE & REPAIRS
         ===================================================================== */}
      {activeSubTab === 'MAINTENANCE' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-400" />
              <span>Vehicle Maintenance, PMS &amp; Repairs</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setMaintForm(prev => ({
                  ...prev,
                  vehicleId: vehicles[0]?.id || '',
                  odometer: vehicles[0]?.currentOdometer || 0,
                }));
                setShowMaintenanceModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow transition"
            >
              <Plus className="w-4 h-4" />
              <span>Record Repair / PMS</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800 font-mono">
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Vehicle</th>
                  <th className="px-3 py-3 text-center">Odometer at Repair</th>
                  <th className="px-3 py-3">Service Type</th>
                  <th className="px-3 py-3">Replaced Parts &amp; Work</th>
                  <th className="px-3 py-3">Shop / Mechanic</th>
                  <th className="px-3 py-3 text-right">Cost (₱)</th>
                  <th className="px-3 py-3">Project / Tag</th>
                  <th className="px-3 py-3 text-center">Receipt &amp; Photos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {maintenanceLogs.map(m => (
                  <tr key={m.id} className="hover:bg-slate-800/40 transition">
                    <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] text-slate-300">
                      {m.date}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap font-mono font-bold text-sky-300">
                      {m.vehiclePlate}
                    </td>
                    <td className="px-3 py-3 text-center font-mono font-black text-amber-400 text-xs">
                      {m.odometer.toLocaleString()} km
                    </td>
                    <td className="px-3 py-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-950 text-slate-300 border border-slate-800">
                        {m.serviceType.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-medium text-slate-200 max-w-[200px] truncate" title={m.replacedParts}>
                      {m.replacedParts}
                    </td>
                    <td className="px-3 py-3 text-slate-300">{m.shopOrMechanic}</td>
                    <td className="px-3 py-3 text-right font-mono font-black text-amber-400 text-sm">
                      ₱{m.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-3 text-xs font-mono">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-amber-400 font-bold truncate max-w-[180px]" title={m.projectTitle || m.projectId || 'General Operations'}>
                          {m.projectTitle || (projects.find(p => p.id === m.projectId)?.title) || 'General Operations'}
                        </span>
                        {m.syncedToLedger && (
                          <span className="text-[10px] text-emerald-400 inline-flex items-center gap-1 font-sans">
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Direct in Expenses
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      {isSafeRasterImageDataUrl(m.receiptPhotoDataUrl) ? (
                        <a
                          href={m.receiptPhotoDataUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800 text-[10px] font-bold hover:underline inline-flex items-center gap-1"
                        >
                          <Camera className="w-3 h-3" /> View Invoice
                        </a>
                      ) : (
                        <span className="text-slate-600 font-mono text-[10px]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 5: TOLLS, PARKING & VEHICLE TOOLS
         ===================================================================== */}
      {activeSubTab === 'TOLLS' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-indigo-400" />
              <span>Tolls, Parking &amp; Onboard Vehicle Tools</span>
            </h2>
            <button
              type="button"
              onClick={() => {
                setTollForm(prev => ({
                  ...prev,
                  vehicleId: vehicles[0]?.id || '',
                  driverName: currentUser?.fullName || vehicles[0]?.defaultDriver || '',
                }));
                setShowTollModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow transition"
            >
              <Plus className="w-4 h-4" />
              <span>Record Toll / Tool Expense</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800 font-mono">
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Vehicle</th>
                  <th className="px-3 py-3">Driver</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Description</th>
                  <th className="px-3 py-3 text-right">Amount (₱)</th>
                  <th className="px-3 py-3">Project / Tag</th>
                  <th className="px-3 py-3 text-center">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {tollLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-800/40 transition">
                    <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] text-slate-300">
                      {log.date}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap font-mono font-bold text-sky-300">
                      {log.vehiclePlate}
                    </td>
                    <td className="px-3 py-3 text-white font-medium">{log.driverName}</td>
                    <td className="px-3 py-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-950 text-slate-300 border border-slate-800">
                        {log.category.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-medium text-slate-200">{log.description}</td>
                    <td className="px-3 py-3 text-right font-mono font-black text-indigo-400 text-sm">
                      ₱{log.amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-3 text-xs text-blue-400 font-mono truncate max-w-[140px]">
                      {log.projectTitle || 'General Fleet'}
                    </td>
                    <td className="px-3 py-3 text-center">
                      {isSafeRasterImageDataUrl(log.receiptPhotoDataUrl) ? (
                        <a
                          href={log.receiptPhotoDataUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800 text-[10px] font-bold hover:underline inline-flex items-center gap-1"
                        >
                          <Camera className="w-3 h-3" /> View Slip
                        </a>
                      ) : (
                        <span className="text-slate-600 font-mono text-[10px]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 6: ACCIDENTS & SITUATION AUDIT
         ===================================================================== */}
      {activeSubTab === 'INCIDENTS' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-800/60 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Incident &amp; Accident Legal Audit Records</h3>
                <p className="text-xs text-rose-300">
                  Every collision, delay, and mechanical breakdown is sealed with driver name, odometer, time, location, and photos.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-xl bg-rose-900/80 text-rose-200 border border-rose-700 font-mono font-bold text-xs">
              {incidentTrips.length} Recorded Situations
            </span>
          </div>

          {incidentTrips.length === 0 ? (
            <div className="p-12 text-center rounded-3xl bg-slate-900 border border-slate-800 space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
              <h4 className="text-sm font-bold text-white">Zero Accidents Recorded</h4>
              <p className="text-xs text-slate-400">All drivers and fleet vehicles have a 100% clean safety audit record.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {incidentTrips.map(trip => (
                <div
                  key={trip.id}
                  className="p-5 rounded-2xl bg-slate-900 border border-rose-900/60 space-y-3 shadow-lg"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-800 pb-3">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>{trip.situationStatus}</span>
                      </span>
                      <span className="font-mono font-bold text-white text-sm">
                        Vehicle: {trip.vehiclePlate} ({trip.vehicleModel})
                      </span>
                    </div>

                    <div className="text-xs font-mono text-slate-400">
                      Date &amp; Time: <strong className="text-white">{trip.departureDate} {trip.departureTime}</strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-950 p-3 rounded-xl border border-slate-800">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-mono">Driver at the Wheel</span>
                      <strong className="text-white text-sm flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-blue-400" />
                        {trip.driverName}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-mono">Passengers / Crew</span>
                      <span className="text-slate-300">{trip.passengers || 'None'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase block font-mono">Odometer &amp; Distance</span>
                      <span className="font-mono text-sky-400 font-bold">
                        {trip.startOdometer.toLocaleString()} &rarr; {trip.endOdometer.toLocaleString()} ({trip.distanceKm} km)
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">
                      Situation &amp; Accident Detailed Report:
                    </span>
                    <p className="text-xs text-slate-200 leading-relaxed bg-slate-950 p-3 rounded-xl border border-slate-800/80">
                      {trip.situationDetails || 'No additional notes recorded.'}
                    </p>
                  </div>

                  {trip.photoEvidence.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">
                        Photographic Evidence ({trip.photoEvidence.length} Photos):
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {trip.photoEvidence.filter(photo => isSafeRasterImageDataUrl(photo.dataUrl)).map(photo => (
                          <a
                            key={photo.id}
                            href={photo.dataUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block rounded-lg overflow-hidden border border-slate-700 hover:border-sky-400 transition"
                          >
                            <img src={photo.dataUrl} alt={photo.title} className="w-24 h-24 object-cover" />
                            <span className="block text-[9px] text-slate-400 text-center py-0.5 bg-slate-950 truncate max-w-24 px-1">
                              {photo.title}
                            </span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          MODAL: LOG TRAVEL MOVEMENT / DISPATCH
         ===================================================================== */}
      {showTripModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-5 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/20 text-blue-400">
                  <Navigation className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Log Vehicle Movement &amp; Dispatch</h3>
                  <p className="text-xs text-slate-400">Records who drives, passengers, start/end odometer, and situation audit.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTripModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTrip} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Select Vehicle <span className="text-rose-400">*</span>
                  </label>
                  <select
                    value={tripForm.vehicleId}
                    onChange={e => handleSelectTripVehicle(e.target.value)}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                  >
                    <option value="">-- Choose Vehicle --</option>
                    {vehicles.map(v => (
                      <option key={v.id} value={v.id}>
                        [{v.plateNo}] {v.makeModel} (Current: {v.currentOdometer.toLocaleString()} km)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Trip Purpose <span className="text-rose-400">*</span>
                  </label>
                  <select
                    value={tripForm.purpose}
                    onChange={e => setTripForm({ ...tripForm, purpose: e.target.value as TripPurpose })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-medium"
                  >
                    <option value="PROJECT_OPERATIONS">Project Operations &amp; Site Service</option>
                    <option value="CLIENT_BIDDING_MEETING">Client &amp; Pre-Bid Conference Meeting</option>
                    <option value="PERSONNEL_TRANSPORT">Personnel / Crew &amp; Engineer Shuttle</option>
                    <option value="MATERIAL_HAULING">Material &amp; Equipment Delivery / Hauling</option>
                    <option value="ONSITE_MOVEMENT">Onsite Site Rover / Operations</option>
                    <option value="EMERGENCY">Emergency Dispatch</option>
                    <option value="OTHER">Other Administrative Travel</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Driver Name (Who will drive) <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={tripForm.driverName}
                    onChange={e => setTripForm({ ...tripForm, driverName: e.target.value })}
                    placeholder="Full name of driver"
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Passengers / Personnel Using the Vehicle
                  </label>
                  <input
                    type="text"
                    value={tripForm.passengers}
                    onChange={e => setTripForm({ ...tripForm, passengers: e.target.value })}
                    placeholder="e.g. Engr. Santos, BAC Team, 4 Site Laborers"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Tag to Bidding / Project Status (Optional)
                  </label>
                  <select
                    value={tripForm.projectId}
                    onChange={e => setTripForm({ ...tripForm, projectId: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono"
                  >
                    <option value="">-- General Company / Non-Project Travel --</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>
                        [{p.refNo}] {p.title} &mdash; {p.procuringEntity}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Route & Odometer */}
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                <span className="text-[10px] uppercase font-bold text-sky-400 block font-mono">
                  Route &amp; Odometer Tracking (Start ➔ End)
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-0.5">Start Point (Origin)</label>
                    <input
                      type="text"
                      value={tripForm.startPoint}
                      onChange={e => setTripForm({ ...tripForm, startPoint: e.target.value })}
                      required
                      placeholder="e.g. Office HQ / Site Barracks"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-0.5">Start Odometer (km)</label>
                    <input
                      type="number"
                      value={tripForm.startOdometer}
                      onChange={e => setTripForm({ ...tripForm, startOdometer: Number(e.target.value) })}
                      required
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-0.5">End Point (Destination)</label>
                    <input
                      type="text"
                      value={tripForm.endPoint}
                      onChange={e => setTripForm({ ...tripForm, endPoint: e.target.value })}
                      required
                      placeholder="e.g. DPWH Region 3 Site, City Hall, Clark"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-0.5">End Odometer (km)</label>
                    <input
                      type="number"
                      value={tripForm.endOdometer}
                      onChange={e => setTripForm({ ...tripForm, endOdometer: Number(e.target.value) })}
                      required
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-sky-400"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-400">Calculated Distance:</span>
                  <span className="text-sm font-bold text-emerald-400">
                    {Math.max(0, tripForm.endOdometer - tripForm.startOdometer).toLocaleString()} km
                  </span>
                </div>
              </div>

              {/* Accident / Situation Status */}
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                <span className="text-[10px] uppercase font-bold text-rose-400 block font-mono flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Accident, Incident &amp; Situation Logging</span>
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase mb-0.5">Condition Status</label>
                    <select
                      value={tripForm.situationStatus}
                      onChange={e => setTripForm({ ...tripForm, situationStatus: e.target.value as SituationStatus })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-bold"
                    >
                      <option value="NORMAL">✅ Normal / Clean Travel</option>
                      <option value="ACCIDENT">⚠️ Vehicular Accident / Collision</option>
                      <option value="DELAY">⏳ Road Delay / Heavy Traffic / Flat Tire</option>
                      <option value="NEAR_MISS">⚡ Near Miss / Police Encounter</option>
                      <option value="MECHANICAL_ISSUE">🔧 Mechanical Breakdown</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-0.5">
                    Situation &amp; Accident Notes (Who drove, what happened, damage details)
                  </label>
                  <textarea
                    rows={2}
                    value={tripForm.situationDetails}
                    onChange={e => setTripForm({ ...tripForm, situationDetails: e.target.value })}
                    placeholder="If any accident occurred, record time, location, other vehicle plate, police blotter, and road conditions..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white"
                  />
                </div>

                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-1">
                    Upload Photographic Evidence (Odometer, Vehicle condition, Incident)
                  </label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) {
                        handleUploadPhoto(file, dataUrl => {
                          setTripForm(prev => ({
                            ...prev,
                            photoEvidence: [
                              ...prev.photoEvidence,
                              {
                                id: `photo-${Date.now()}`,
                                title: file.name,
                                dataUrl,
                                timestamp: new Date().toISOString(),
                              },
                            ],
                          }));
                        });
                      }
                    }}
                    className="text-xs text-slate-400 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-sky-300 hover:file:bg-slate-700"
                  />
                  {tripForm.photoEvidence.length > 0 && (
                    <div className="flex gap-2 mt-2">
                      {tripForm.photoEvidence.map(p => (
                        <img key={p.id} src={p.dataUrl} alt={p.title} className="w-12 h-12 rounded object-cover border border-slate-700" />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTripModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold shadow-lg"
                >
                  Save Travel Movement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: RECORD GASOLINE / FUEL
         ===================================================================== */}
      {showFuelModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400">
                  <Fuel className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Record Gasoline / Fuel Refuel</h3>
                  <p className="text-xs text-slate-400">Logs odometer, liters, pump receipt, and optional ledger sync.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowFuelModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFuel} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Vehicle <span className="text-rose-400">*</span>
                </label>
                <select
                  value={fuelForm.vehicleId}
                  onChange={e => {
                    const v = vehicles.find(item => item.id === e.target.value);
                    setFuelForm({
                      ...fuelForm,
                      vehicleId: e.target.value,
                      driverName: v?.defaultDriver || fuelForm.driverName,
                      odometer: v?.currentOdometer || fuelForm.odometer,
                    });
                  }}
                  required
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  <option value="">-- Choose Vehicle --</option>
                  {vehicles.map(v => (
                    <option key={v.id} value={v.id}>
                      [{v.plateNo}] {v.makeModel}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Driver</label>
                  <input
                    type="text"
                    value={fuelForm.driverName}
                    onChange={e => setFuelForm({ ...fuelForm, driverName: e.target.value })}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Gas Station</label>
                  <input
                    type="text"
                    value={fuelForm.gasStation}
                    onChange={e => setFuelForm({ ...fuelForm, gasStation: e.target.value })}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Odometer (km)</label>
                  <input
                    type="number"
                    value={fuelForm.odometer}
                    onChange={e => setFuelForm({ ...fuelForm, odometer: Number(e.target.value) })}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Liters</label>
                  <input
                    type="number"
                    step="0.01"
                    value={fuelForm.liters}
                    onChange={e => {
                      const l = Number(e.target.value);
                      setFuelForm({ ...fuelForm, liters: l, totalAmount: Math.round(l * fuelForm.pricePerLiter * 100) / 100 });
                    }}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Total (₱)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={fuelForm.totalAmount}
                    onChange={e => setFuelForm({ ...fuelForm, totalAmount: Number(e.target.value) })}
                    required
                    className="w-full bg-slate-950 border border-emerald-500 rounded-xl px-3 py-2 text-emerald-400 font-mono font-black text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Tag to Project (Optional)
                </label>
                <select
                  value={fuelForm.projectId}
                  onChange={e => setFuelForm({ ...fuelForm, projectId: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono"
                >
                  <option value="">-- General Fleet / Company Operations --</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      [{p.refNo}] {p.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Upload Gas Receipt / Pump Slip
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadPhoto(file, dataUrl => setFuelForm(prev => ({ ...prev, receiptPhotoDataUrl: dataUrl })));
                  }}
                  className="text-xs text-slate-400 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-sky-300"
                />
              </div>

              <div className="pt-2">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={fuelForm.syncLedger}
                    onChange={e => setFuelForm({ ...fuelForm, syncLedger: e.target.checked })}
                    className="rounded bg-slate-900 border-slate-700 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Automatically sync this fuel cost into Company Expenses &amp; Ledger</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowFuelModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow"
                >
                  Record Fuel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: RECORD MAINTENANCE / REPAIR
         ===================================================================== */}
      {showMaintenanceModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Record Vehicle Maintenance &amp; Repair</h3>
                  <p className="text-xs text-slate-400">Logs what odometer parts changed, shop, cost, and before/after photos.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMaintenanceModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMaintenance} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Vehicle <span className="text-rose-400">*</span>
                </label>
                <select
                  value={maintForm.vehicleId}
                  onChange={e => {
                    const v = vehicles.find(item => item.id === e.target.value);
                    const activeProj = getVehicleActiveProject(tenantId, e.target.value);
                    setMaintForm({
                      ...maintForm,
                      vehicleId: e.target.value,
                      odometer: v?.currentOdometer || maintForm.odometer,
                      projectId: activeProj.projectId || v?.assignedProjectId || maintForm.projectId || '',
                    });
                  }}
                  required
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  <option value="">-- Choose Vehicle --</option>
                  {vehicles.map(v => (
                    <option key={v.id} value={v.id}>
                      [{v.plateNo}] {v.makeModel}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Odometer when repaired (km) <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="number"
                    value={maintForm.odometer}
                    onChange={e => setMaintForm({ ...maintForm, odometer: Number(e.target.value) })}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Service Type
                  </label>
                  <select
                    value={maintForm.serviceType}
                    onChange={e => setMaintForm({ ...maintForm, serviceType: e.target.value as any })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-medium"
                  >
                    <option value="PMS_CHANGE_OIL">Change Oil &amp; Preventive Maintenance (PMS)</option>
                    <option value="TIRES_BRAKES">Tires Replacement &amp; Brakes</option>
                    <option value="ENGINE_TRANSMISSION">Engine, Transmission &amp; Radiator</option>
                    <option value="ELECTRICAL_BATTERY">Battery &amp; Electrical System</option>
                    <option value="BODY_AIRCON">Air Conditioning &amp; Body Repair</option>
                    <option value="TOOL_EQUIPMENT_REPAIR">Onsite Tool / Equipment Overhaul</option>
                    <option value="EMERGENCY_REPAIR">Emergency Roadside Repair</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Replaced Parts &amp; Description <span className="text-rose-400">*</span>
                </label>
                <textarea
                  rows={2}
                  value={maintForm.replacedParts}
                  onChange={e => setMaintForm({ ...maintForm, replacedParts: e.target.value })}
                  required
                  placeholder="e.g. 4 pcs Dunlop All-Terrain 265/65R17, Front Brake Pads, Brake Fluid Bleeding"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Shop / Mechanic Name
                  </label>
                  <input
                    type="text"
                    value={maintForm.shopOrMechanic}
                    onChange={e => setMaintForm({ ...maintForm, shopOrMechanic: e.target.value })}
                    required
                    placeholder="e.g. Goodyear Autocare / Rapide"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Total Cost (₱)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={maintForm.totalAmount}
                    onChange={e => setMaintForm({ ...maintForm, totalAmount: Number(e.target.value) })}
                    required
                    className="w-full bg-slate-950 border border-amber-500 rounded-xl px-3 py-2 text-amber-400 font-mono font-black"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Project Where Vehicle Is Being Used <span className="text-amber-400">*</span>
                </label>
                {(() => {
                  const activeProj = getVehicleActiveProject(tenantId, maintForm.vehicleId);
                  const matchedProj = projects.find(p => p.id === (maintForm.projectId || activeProj.projectId));
                  return (
                    <div className="mb-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-600/40 text-amber-200 text-xs flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 truncate">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="truncate">
                          Vehicle Active Project: <strong className="text-white">{matchedProj ? `[${matchedProj.refNo}] ${matchedProj.title}` : (activeProj.projectTitle || 'General Operations')}</strong>
                        </span>
                      </div>
                      <span className="text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full border border-amber-500/30 shrink-0">
                        DIRECT TO EXPENSES
                      </span>
                    </div>
                  );
                })()}
                <select
                  value={maintForm.projectId}
                  onChange={e => setMaintForm({ ...maintForm, projectId: e.target.value })}
                  className="w-full bg-slate-950 border border-amber-500/50 rounded-xl px-3 py-2 text-white font-mono text-xs"
                >
                  <option value="">-- Choose Project Where Vehicle Is Used --</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      [{p.refNo}] {p.title}
                    </option>
                  ))}
                  <option value="GENERAL">General Operational Fleet (Not Project Specific)</option>
                </select>
                <p className="text-[11px] text-slate-400 mt-1">
                  This repair &amp; maintenance cost will directly debit under this project's expenses in the Company Ledger.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Upload Repair Invoice / Receipt Photo
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadPhoto(file, dataUrl => setMaintForm(prev => ({ ...prev, receiptPhotoDataUrl: dataUrl })));
                  }}
                  className="text-xs text-slate-400 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-sky-300"
                />
              </div>

              <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  <strong>100% Direct Expense Posting:</strong> Will automatically record ₱{Number(maintForm.totalAmount || 0).toLocaleString()} to the project's expense ledger under <code className="font-mono bg-emerald-950/80 px-1 py-0.5 rounded text-emerald-200">VEHICLE_MAINTENANCE</code>.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowMaintenanceModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shadow"
                >
                  Save Repair Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: TOLL / TOOLS / EQUIPMENT
         ===================================================================== */}
      {showTollModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-md max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
                  <Receipt className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Record Toll, Parking or Vehicle Tool</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTollModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveToll} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Vehicle</label>
                <select
                  value={tollForm.vehicleId}
                  onChange={e => setTollForm({ ...tollForm, vehicleId: e.target.value })}
                  required
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                >
                  <option value="">-- Choose Vehicle --</option>
                  {vehicles.map(v => (
                    <option key={v.id} value={v.id}>
                      [{v.plateNo}] {v.makeModel}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Category</label>
                <select
                  value={tollForm.category}
                  onChange={e => setTollForm({ ...tollForm, category: e.target.value as any })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-semibold"
                >
                  <option value="TOLL_RFID">Expressway Toll (Easytrip / Autosweep RFID)</option>
                  <option value="PARKING">Parking Fee</option>
                  <option value="VEHICLE_TOOL">Onboard Vehicle Tool (Jack, wrench, inflator)</option>
                  <option value="ROAD_SUPPLIES">Road Supplies (Coolant, wiper, emergency kit)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Description</label>
                <input
                  type="text"
                  value={tollForm.description}
                  onChange={e => setTollForm({ ...tollForm, description: e.target.value })}
                  required
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Amount (₱)</label>
                <input
                  type="number"
                  step="0.01"
                  value={tollForm.amount}
                  onChange={e => setTollForm({ ...tollForm, amount: Number(e.target.value) })}
                  required
                  className="w-full bg-slate-950 border border-indigo-500 rounded-xl px-3 py-2 text-indigo-400 font-mono font-black"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Upload Receipt</label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadPhoto(file, dataUrl => setTollForm(prev => ({ ...prev, receiptPhotoDataUrl: dataUrl })));
                  }}
                  className="text-xs text-slate-400 file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-sky-300"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTollModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow"
                >
                  Save Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: ADD / EDIT VEHICLE
         ===================================================================== */}
      {showVehicleModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-sky-500/20 text-sky-400">
                  <Car className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingVehicle ? 'Edit Fleet Vehicle' : 'Register New Fleet Vehicle'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVehicleModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={e => {
                e.preventDefault();
                const form = e.currentTarget;
                const fd = new FormData(form);
                const selProjectId = String(fd.get('assignedProjectId') || '').trim();
                const matchedProj = projects.find(p => p.id === selProjectId);
                const veh: Vehicle = {
                  id: editingVehicle?.id || `veh-${Date.now()}`,
                  plateNo: String(fd.get('plateNo') || '').toUpperCase().trim(),
                  makeModel: String(fd.get('makeModel') || '').trim(),
                  category: fd.get('category') as VehicleCategory,
                  fuelType: fd.get('fuelType') as any,
                  currentOdometer: Number(fd.get('currentOdometer') || 0),
                  defaultDriver: String(fd.get('defaultDriver') || '').trim(),
                  driverLicenseNo: String(fd.get('driverLicenseNo') || '').trim(),
                  assignedProjectId: selProjectId || undefined,
                  assignedProjectTitle: matchedProj ? `[${matchedProj.refNo}] ${matchedProj.title}` : undefined,
                  status: (fd.get('status') as VehicleStatus) || 'AVAILABLE',
                  notes: String(fd.get('notes') || '').trim(),
                  createdAt: editingVehicle?.createdAt || new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };
                saveVehicle(tenantId, veh, currentUser?.fullName || 'User');
                setShowVehicleModal(false);
                refreshAllData();
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Plate No / Conduction Sticker <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    name="plateNo"
                    defaultValue={editingVehicle?.plateNo || ''}
                    required
                    placeholder="e.g. NDB-8421"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono font-black"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Current Odometer (km) <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="number"
                    name="currentOdometer"
                    defaultValue={editingVehicle?.currentOdometer || 0}
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Make &amp; Model <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  name="makeModel"
                  defaultValue={editingVehicle?.makeModel || ''}
                  required
                  placeholder="e.g. Toyota Hilux 4x4 / Isuzu Elf Dropside"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Category</label>
                  <select
                    name="category"
                    defaultValue={editingVehicle?.category || 'PROJECT_SERVICE'}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="PROJECT_SERVICE">Project Service Vehicle</option>
                    <option value="EVERYDAY_TRANSPO">Everyday Office Transpo</option>
                    <option value="PEOPLE_TRANSPORT">Personnel / Crew Carrier</option>
                    <option value="EXECUTIVE_MEETING">Executive &amp; Bidding Meetings</option>
                    <option value="ONSITE_VEHICLE">Onsite Vehicle / Heavy Equipment</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Fuel Type</label>
                  <select
                    name="fuelType"
                    defaultValue={editingVehicle?.fuelType || 'DIESEL'}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  >
                    <option value="DIESEL">Diesel</option>
                    <option value="GASOLINE_REGULAR">Regular Gasoline</option>
                    <option value="GASOLINE_PREMIUM">Premium Gasoline</option>
                    <option value="ELECTRIC">Electric (EV)</option>
                    <option value="HYBRID">Hybrid</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Default Driver</label>
                  <input
                    type="text"
                    name="defaultDriver"
                    defaultValue={editingVehicle?.defaultDriver || ''}
                    placeholder="Full name of driver"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Driver License No.</label>
                  <input
                    type="text"
                    name="driverLicenseNo"
                    defaultValue={editingVehicle?.driverLicenseNo || ''}
                    placeholder="e.g. N02-14-082914"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Project Where Vehicle Is Being Used
                </label>
                <select
                  name="assignedProjectId"
                  defaultValue={editingVehicle?.assignedProjectId || ''}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs"
                >
                  <option value="">-- General Operational Fleet (No Assigned Project) --</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      [{p.refNo}] {p.title}
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-slate-500 block mt-1">
                  All repairs, maintenance, and fuel will automatically allocate directly to this project's expenses.
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Notes / Equipment Assigned</label>
                <textarea
                  name="notes"
                  rows={2}
                  defaultValue={editingVehicle?.notes || ''}
                  placeholder="Utility equipment, tools, dashcam, RFID numbers..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowVehicleModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold shadow"
                >
                  Save Vehicle
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: INSPECT TRIP & INCIDENT DETAILS
         ===================================================================== */}
      {inspectTrip && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-scaleIn my-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Navigation className="w-5 h-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">Travel Movement &amp; Situation Audit Details</h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectTrip(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800 font-mono">
                <div>
                  <span className="text-[10px] text-slate-500 uppercase block">Vehicle</span>
                  <strong className="text-sky-300 text-sm">{inspectTrip.vehiclePlate}</strong>
                  <span className="text-slate-400 text-xs block">{inspectTrip.vehicleModel}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 uppercase block">Distance</span>
                  <strong className="text-emerald-400 text-sm">{inspectTrip.distanceKm} km</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-slate-950 p-3 rounded-2xl border border-slate-800">
                <div>
                  <span className="text-[10px] text-slate-500 uppercase block font-mono">Driver</span>
                  <strong className="text-white text-xs">{inspectTrip.driverName}</strong>
                  {inspectTrip.driverContact && <span className="text-[10px] text-slate-400 block">{inspectTrip.driverContact}</span>}
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase block font-mono">Passengers / Personnel</span>
                  <span className="text-slate-300 text-xs">{inspectTrip.passengers || 'None'}</span>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-800">
                  <span className="text-[10px] text-slate-500 uppercase block font-mono">Route</span>
                  <div className="flex items-center gap-2 text-slate-200 mt-0.5">
                    <strong>{inspectTrip.startPoint}</strong>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                    <strong className="text-white">{inspectTrip.endPoint}</strong>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-slate-950 p-3 rounded-2xl border border-slate-800 font-mono">
                <div>
                  <span className="text-[10px] text-slate-500 uppercase block">Departure</span>
                  <strong className="text-slate-200">{inspectTrip.departureDate} {inspectTrip.departureTime}</strong>
                  <span className="text-slate-400 block text-[10px]">Odo: {inspectTrip.startOdometer.toLocaleString()} km</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase block">Arrival</span>
                  <strong className="text-slate-200">{inspectTrip.arrivalDate} {inspectTrip.arrivalTime}</strong>
                  <span className="text-slate-400 block text-[10px]">Odo: {inspectTrip.endOdometer.toLocaleString()} km</span>
                </div>
              </div>

              {inspectTrip.situationStatus !== 'NORMAL' && (
                <div className="p-3 rounded-2xl bg-rose-950/40 border border-rose-800 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-rose-300 font-mono flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                    <span>Incident Status: {inspectTrip.situationStatus}</span>
                  </span>
                  <p className="text-slate-200 leading-relaxed text-xs">{inspectTrip.situationDetails}</p>
                </div>
              )}

              {inspectTrip.photoEvidence.length > 0 && (
                <div className="space-y-2 pt-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">
                    Photographic Proof ({inspectTrip.photoEvidence.length} Photos):
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {inspectTrip.photoEvidence.filter(p => isSafeRasterImageDataUrl(p.dataUrl)).map(p => (
                      <a
                        key={p.id}
                        href={p.dataUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-xl overflow-hidden border border-slate-700 hover:border-blue-400"
                      >
                        <img src={p.dataUrl} alt={p.title} className="w-full h-24 object-cover" />
                        <span className="block text-[9px] text-slate-400 text-center py-1 bg-slate-950 truncate px-1 font-mono">
                          {p.title}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setInspectTrip(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TransportationView;
