export type BuiltInOperationalRoleId = 'stock_accounting' | 'gl' | 'accounting';
export type OperationalRoleId = string;
export type AccountRole = 'admin' | OperationalRoleId;
export type RecordPrefix = string;
export type RecordDepartment = OperationalRoleId;
export type FormulaType = 'daily_plus_1' | 'weekly_plus_1' | 'memo_month' | 'ref_task';
export type TaskInputType = 'date' | 'week' | 'month';
export type TaskScheduleMode = 'always' | 'weekdays' | 'monthly_dates' | 'once';
export type InputLogActionType = 'input_harian' | 'kunjungan';
export type InputLogItemAction = 'set' | 'clear' | 'edit';

export interface TaskDefinition {
  key: string;
  label: string;
  shortLabel: string;
  defaultDate: string;
  inputType?: TaskInputType;
  formulaType: FormulaType;
  refTaskKey?: string;
  toleranceOffset?: number;
  formulaNote: string;
  scheduleMode?: TaskScheduleMode;
  scheduleWeekdays?: number[];
  scheduleMonthDays?: number[];
  scheduleDates?: string[];
  scheduleRepeatEnd?: string;
}

export interface OutletAssignment {
  code: string;
  person: string;
}

export type DayAdjustmentType =
  | 'off_day'
  | 'cuti_izin'
  | 'cuti_bersama'
  | 'libur_nasional';

export type DayAdjustmentScope = 'person' | 'role' | 'all';

export interface WorkingDayAdjustment {
  id: string;
  type: DayAdjustmentType;
  scope: DayAdjustmentScope;
  pic?: string;
  dateFrom: string;
  dateTo: string;
  note?: string;
}

export interface RoleConfig {
  roleId: OperationalRoleId;
  label: string;
  refPrefix?: RecordPrefix;
  start: string;
  ndays: number;
  openUntilMonth?: string;
  unlockedPastMonths?: string[];
  closedMonths?: string[];
  tasks: TaskDefinition[];
  outlets: OutletAssignment[];
  masterOutlets?: string[];
  outletsByPic?: Record<string, string[]>;
  dayAdjustments?: WorkingDayAdjustment[];
}

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  picName: string;
  refPrefix?: RecordPrefix;
  photoDataUrl?: string;
  active: boolean;
}

export interface EntryItem {
  d: string;
  n: string;
  ts?: string;
  byAdmin?: boolean;
}

export interface VisitEntry {
  id: string;
  outlet: string;
  f: string;
  t: string;
  n: string;
  assignEventId?: string;
  assignStatus?: CalendarAssignStatus;
  /** Hydrated in-memory from shared multi-PIC assigns (never persisted to Firestore) */
  assignCompanions?: string[];
}

export interface VisitItem {
  ok: boolean;
  outlet?: string;
  f: string;
  t: string;
  n: string;
  entries?: VisitEntry[];
}

export interface InputLogEntry {
  id: string;
  uid: string;
  userEmail: string;
  userName: string;
  userRole: AccountRole;
  roleId: OperationalRoleId;
  roleLabel: string;
  actionType: InputLogActionType;
  pic: string;
  outlet: string;
  day: string;
  details: string;
  itemCount: number;
  clientTs: string;
  taskKey?: string;
  prevDate?: string;
  newDate?: string;
  prevNote?: string;
  newNote?: string;
  action?: InputLogItemAction;
}

export interface OutletStoreState {
  ent: Record<string, Record<string, EntryItem>>;
  visit: Record<string, VisitItem>;
  start: string;
}

export type EntrySource = 'own' | 'inherited' | 'default';

export interface ResolvedEntry {
  d: string;
  n: string;
  ts?: string;
  byAdmin?: boolean;
  own: boolean;
  source: EntrySource;
  sourceDay?: string;
}

export interface CalculatedTask extends ResolvedEntry {
  task: string;
  label: string;
  rumus: string;
  pm: number;
  pend: boolean;
  backfillDays?: number;
}

export interface OutletRecap {
  outlet: string;
  person: string;
  avg: number;
  pend: number;
  latestDate: string;
  latestPm: number;
  latestPend: boolean;
  latestNote: string;
  hasAnyInput: boolean;
  backfillCount: number;
  effectiveDays?: number;
  totalDays?: number;
  adjustedDays?: number;
}

export interface VisitPersonStats {
  person: string;
  visitedCount: number;
  totalVisits: number;
  elapsedDays: number;
  adjustedDays?: number;
  rate: number;
}

export interface FirebaseStorageStats {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  usedPercent: number;
  totalDocs: number;
}

export type CalendarRecurrenceFreq = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type CalendarEventType = 'assign' | 'general';
export type CalendarAssignScope = 'pic' | 'division';
export type CalendarAssignStatus = 'assigned' | 'completed' | 'cancelled';

export interface CalendarPicResponse {
  status: CalendarAssignStatus;
  returnTime: string;
  cancelReason: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  startTime: string;
  visibleTo: OperationalRoleId[];
  notes: string;
  eventType?: CalendarEventType;
  assignScope?: CalendarAssignScope;
  assignedDivision?: OperationalRoleId | '';
  assignedPic?: string;
  assignedPicUpper?: string;
  assignedEmail?: string;
  assignedRole?: OperationalRoleId;
  assignedOutlet?: string;
  assignStatus?: CalendarAssignStatus;
  returnTime?: string;
  cancelReason?: string;
  dismissedBy?: string[];
  /** Hydrated in-memory from /calendarAssignResponses (never written to /calendarEvents) */
  picResponses?: Record<string, CalendarPicResponse>;
  repeatFreq?: CalendarRecurrenceFreq;
  repeatInterval?: number;
  repeatUntil?: string;
  repeatWeekdays?: number[];
  excludedDates?: string[];
  createdBy: string;
  updatedBy: string;
  createdByEmail: string;
  createdByName: string;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface PersonalReminder {
  id: string;
  title: string;
  date: string;
  startTime: string;
  notes: string;
  repeatFreq?: CalendarRecurrenceFreq;
  repeatInterval?: number;
  repeatUntil?: string;
  repeatWeekdays?: number[];
  excludedDates?: string[];
  createdBy: string;
  updatedBy: string;
  createdByEmail: string;
  createdByName: string;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface CalendarBannerMedia {
  id: string;
  imageDataUrl: string;
  caption: string;
  fileName: string;
  sortOrder?: number;
  visibleTo?: OperationalRoleId[];
  updatedBy: string;
  updatedByName: string;
  updatedAtIso?: string;
}

export interface SavedRecord {
  id: string;
  refCode: string;
  prefix: RecordPrefix;
  yymm: string;
  department: RecordDepartment;
  date: string;
  pic: string;
  outlet: string;
  summary: string;
  notes: string;
  createdBy: string;
  updatedBy: string;
  createdByEmail: string;
  createdByName: string;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface AdminResetSecurityRecord {
  passwordHash: string;
  salt: string;
  iterations: number;
  failedAttempts?: number;
  lockoutUntilMs?: number;
  updatedBy: string;
  updatedAtIso?: string;
}

export interface FullUserResetSummary {
  workspacesCleared: number;
  monthlyDocsDeleted: number;
  savedRecordsDeleted: number;
  countersDeleted: number;
  inputLogsDeleted: number;
  leaveRequestsDeleted?: number;
}

export type LeaveRequestType = 'cuti' | 'off_day' | 'izin' | 'sakit';
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: string;
  requesterUid: string;
  requesterEmail: string;
  requesterName: string;
  requesterPic: string;
  requesterRole: AccountRole;
  leaveType: LeaveRequestType;
  dateFrom: string;
  dateTo: string;
  workingDaysCount: number;
  reason: string;
  status: LeaveRequestStatus;
  reviewedByUid: string;
  reviewedByEmail: string;
  reviewedByName: string;
  reviewNote: string;
  reviewedAtIso?: string;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface LeaveApprovalFlowConfig {
  approverEmails: string[];
  approverNames: string[];
  updatedBy?: string;
  updatedByName?: string;
  updatedAtIso?: string;
}

export type AppView =
  | 'calendar'
  | 'leave'
  | 'input'
  | 'rekap'
  | 'kunj'
  | 'export'
  | 'admin_tasks'
  | 'admin_accounts'
  | 'admin_logs';
