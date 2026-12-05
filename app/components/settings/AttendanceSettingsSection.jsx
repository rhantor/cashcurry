"use client";
import React, { useState, useEffect } from "react";
import SettingsSection from "./SettingsSection";
import { FieldRow, NumberField, Toggle, SectionCard } from "./fields";
import ShiftRulesSection from "./ShiftRulesSection";
import { useGetStaffListQuery, useUpdateStaffMutation } from "@/lib/redux/api/staffApiSlice";
import { currentStaff } from "@/lib/staff/leaving";
import { registerBiometric, isBiometricAvailable } from "@/lib/attendance/biometric";
import { Fingerprint, CheckCircle2, ShieldAlert, Loader2 } from "lucide-react";
import { toast } from "@/app/components/ui/notify";

export default function AttendanceSettingsSection({ role, companyId, branchId, value, onChange }) {
  const v = value || {};
  const patch = (p) => onChange({ ...v, ...p });

  const { data: allStaff = [], isLoading: loadingStaff } = useGetStaffListQuery(
    companyId && branchId ? { companyId, branchId } : { skip: true }
  );
  const staffList = currentStaff(allStaff); // not those who left the job
  const [updateStaff] = useUpdateStaffMutation();

  const [biometricSupported, setBiometricSupported] = useState(false);
  const [enrollStatus, setEnrollStatus] = useState({}); // { staffId: 'idle' | 'loading' | 'success' | 'error' }

  useEffect(() => {
    isBiometricAvailable().then(setBiometricSupported);
  }, []);

  const handleEnroll = async (staff) => {
    setEnrollStatus(prev => ({ ...prev, [staff.id]: 'loading' }));
    try {
      const result = await registerBiometric(`${staff.firstName} ${staff.lastName}`, staff.id);
      
      await updateStaff({
        companyId,
        branchId,
        staffId: staff.id,
        data: {
          biometric: result,
          updatedAt: new Date().toISOString()
        }
      }).unwrap();

      setEnrollStatus(prev => ({ ...prev, [staff.id]: 'success' }));
    } catch (err) {
      console.error(err);
      setEnrollStatus(prev => ({ ...prev, [staff.id]: 'error' }));
      toast.error(err.message || "Enrollment failed. Make sure your device supports biometrics.");
    } finally {
      setTimeout(() => {
        setEnrollStatus(prev => ({ ...prev, [staff.id]: 'idle' }));
      }, 3000);
    }
  };

  return (
    <div className="space-y-8">
      <SettingsSection role={role} sectionKey="attendance">
        {(can) => (
          <div className="space-y-6">
            {/* Cycle & Reporting */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <SectionCard title="Pay Cycle & Reports" subtitle="Define your attendance periods and report styles.">
                <div className="space-y-4 mt-4">
                  <FieldRow label="Pay Period Start Date" hint="Day of the month (1-31)">
                    <NumberField
                      value={v.payPeriodStart}
                      onChange={(payPeriodStart) => patch({ payPeriodStart })}
                      disabled={!can("payPeriodStart")}
                    />
                  </FieldRow>
                  <FieldRow label="Start Day of Week">
                    <select
                      value={v.startDayOfWeek || "Monday"}
                      onChange={(e) => patch({ startDayOfWeek: e.target.value })}
                      disabled={!can("startDayOfWeek")}
                      className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-fg"
                    >
                      {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </FieldRow>
                  <FieldRow label="Hours Format">
                    <select
                      value={v.hoursFormat || "decimal"}
                      onChange={(e) => patch({ hoursFormat: e.target.value })}
                      disabled={!can("hoursFormat")}
                      className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-fg"
                    >
                      <option value="decimal">Decimal (e.g. 8.5h)</option>
                      <option value="hhmm">HH:mm (e.g. 08:30)</option>
                    </select>
                  </FieldRow>
                </div>
              </SectionCard>

              <SectionCard title="Punch Rules" subtitle="Logic for validating and processing punches.">
                <div className="space-y-4 mt-4">
                  <FieldRow label="Duplicate Interval (Min)" hint="Ignore punches within X minutes">
                    <NumberField
                      value={v.duplicatePunchInterval}
                      onChange={(duplicatePunchInterval) => patch({ duplicatePunchInterval })}
                      disabled={!can("duplicatePunchInterval")}
                    />
                  </FieldRow>
                  <FieldRow label="Max Work Hours / Day">
                    <NumberField
                      value={v.maxWorkHoursPerDay}
                      onChange={(maxWorkHoursPerDay) => patch({ maxWorkHoursPerDay })}
                      disabled={!can("maxWorkHoursPerDay")}
                    />
                  </FieldRow>
                </div>
              </SectionCard>
            </div>

            {/* Shift rules (opt-in; times live on each staff record) */}
            <ShiftRulesSection value={v} patch={patch} can={can} />

            {/* Pay rules (5 Dec 2026): how hours round for pay — off unless filled in */}
            <SectionCard title="Pay Rules" subtitle="How worked time turns into paid hours. Leave a box empty to count every minute.">
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <FieldRow label="Shortest Break (Min)" hint="A break punched shorter than this counts as this long, so the minutes saved aren't OT. Days with no break punched aren't touched. e.g. 60">
                  <NumberField value={v.minBreakMinutes} onChange={(minBreakMinutes) => patch({ minBreakMinutes })} disabled={!can("minBreakMinutes")} placeholder="—" />
                </FieldRow>
                <FieldRow label="OT Step (Min)" hint="OT is paid in steps of this. e.g. 30">
                  <NumberField value={v.otStepMinutes} onChange={(otStepMinutes) => patch({ otStepMinutes })} disabled={!can("otStepMinutes")} placeholder="—" />
                </FieldRow>
                <FieldRow label="OT Rounds Up After (Min)" hint="Over this into a step, OT goes up to the next step; up to it, down. With 30 and 15: 15 min → 0, 20 → 30, 45 → 30, 46 → 1 h">
                  <NumberField value={v.otRoundUpAfterMinutes} onChange={(otRoundUpAfterMinutes) => patch({ otRoundUpAfterMinutes })} disabled={!can("otRoundUpAfterMinutes")} placeholder="0" />
                </FieldRow>
                <FieldRow label="Short-Day Grace (Min)" hint="A day short of its basic hours by up to this (late in or early out) is paid in full. e.g. 15">
                  <NumberField value={v.shortDayGraceMinutes} onChange={(shortDayGraceMinutes) => patch({ shortDayGraceMinutes })} disabled={!can("shortDayGraceMinutes")} placeholder="—" />
                </FieldRow>
                <FieldRow label="Grace Days / Month" hint="At most this many such days a month (the first ones). e.g. 4">
                  <NumberField value={v.shortDayGraceDays} onChange={(shortDayGraceDays) => patch({ shortDayGraceDays })} disabled={!can("shortDayGraceDays")} placeholder="—" />
                </FieldRow>
                <FieldRow label="Monthly Basic (Days)" hint="A month with every scheduled day worked pays this many days of basic (26 × 12 h = 312 h), whatever the month's length. A missed day costs one day. Needs each person's weekly day off (Staff → Job). Not for part-time or anyone who joined or left in the month.">
                  <NumberField value={v.monthlyBasicDays} onChange={(monthlyBasicDays) => patch({ monthlyBasicDays })} disabled={!can("monthlyBasicDays")} placeholder="—" />
                </FieldRow>
                <div className="flex items-end">
                  <Toggle label="Work on the weekly day off is all OT" checked={v.offDayWorkIsOt} onChange={(offDayWorkIsOt) => patch({ offDayWorkIsOt })} disabled={!can("offDayWorkIsOt")} />
                </div>
              </div>
              <p className="mt-3 text-xs font-medium text-muted">The Attendance Log, the Time card, the staff app and payroll&apos;s &quot;hours from attendance&quot; all use these.</p>
            </SectionCard>

            {/* Kiosk Mode Toggles */}
            <SectionCard title="Kiosk Interaction" subtitle="Enable/disable verification methods.">
              <div className="flex flex-wrap gap-8 mt-4">
                <Toggle
                  label="Enable Biometric (Fingerprint)"
                  checked={v.useBiometrics}
                  onChange={(useBiometrics) => patch({ useBiometrics })}
                  disabled={!can("useBiometrics")}
                />
                <Toggle
                  label="Require Camera Snapshot"
                  checked={v.useCamera}
                  onChange={(useCamera) => patch({ useCamera })}
                  disabled={!can("useCamera")}
                />
              </div>
              {!biometricSupported && v.useBiometrics && (
                <div className="mt-4 p-3 bg-warning-soft border border-warning/30 rounded-xl flex items-center gap-3 text-warning text-sm font-medium">
                  <ShieldAlert size={18} />
                  Biometrics are enabled, but this browser/device does not seem to support them.
                </div>
              )}
            </SectionCard>
          </div>
        )}
      </SettingsSection>

      {/* Staff Biometric Enrollment */}
      <div className="bg-surface rounded-3xl border border-line overflow-hidden shadow-sm">
        <div className="p-6 border-b border-line flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-fg">Staff Biometric Enrollment</h3>
            <p className="text-sm text-muted">Supervisors: Register staff fingerprints here for kiosk use.</p>
          </div>
          <Fingerprint className="text-indigo-500" size={28} />
        </div>

        <div className="divide-y divide-line">
          {Object.values(enrollStatus).includes('loading') && (
            <div className="p-3 bg-info-soft text-info text-xs font-bold text-center animate-pulse">
              Please follow the prompt on your device to scan the fingerprint...
            </div>
          )}
          {loadingStaff ? (
            <div className="p-10 text-center text-subtle">Loading staff list...</div>
          ) : staffList.length === 0 ? (
            <div className="p-10 text-center text-subtle">No staff found in this branch.</div>
          ) : (
            staffList.map((staff) => {
              const status = enrollStatus[staff.id] || 'idle';
              const isEnrolled = !!staff.biometric?.credentialId;

              return (
                <div key={staff.id} className="p-4 flex items-center justify-between hover:bg-surface-2 transition-colors">
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-full bg-surface-2 flex items-center justify-center font-bold text-muted overflow-hidden">
                      {staff.photoUrl ? (
                        <img src={staff.photoUrl} className="w-full h-full object-cover" alt="" />
                      ) : (
                        <>{staff.firstName?.[0]}{staff.lastName?.[0]}</>
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-fg">{staff.firstName} {staff.lastName}</div>
                      <div className="text-xs text-subtle font-medium uppercase">{staff.role || "Staff"}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {isEnrolled ? (
                      <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-soft text-brand text-xs font-bold border border-green-100">
                        <CheckCircle2 size={14} /> Registered
                      </div>
                    ) : (
                      <div className="text-xs text-subtle font-medium italic">Not Enrolled</div>
                    )}

                    <button
                      onClick={() => handleEnroll(staff)}
                      disabled={status === 'loading'}
                      className={`min-w-[120px] px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2
                        ${status === 'loading' ? 'bg-surface-2 text-subtle' : 
                          isEnrolled ? 'bg-info-soft text-info hover:bg-info-soft' : 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-md shadow-indigo-200'}
                      `}
                    >
                      {status === 'loading' ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Scanning...
                        </>
                      ) : 
                       isEnrolled ? "Re-enroll" : "Enroll Finger"}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
