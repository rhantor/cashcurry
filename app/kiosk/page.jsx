"use client";
// "Open Kiosk": on to this branch's setup page. Someone who looks after every
// branch goes to the one they are viewing; with none chosen yet, or on the
// kiosk's own address (1 Jan 2027), they pick the branch this tablet is for.
import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { skipToken } from "@reduxjs/toolkit/query";
import { Building2, ChevronRight } from "lucide-react";
import useSession from "@/app/hooks/useSession";
import useRetryOnError from "@/app/hooks/useRetryOnError";
import { useGetBranchesQuery } from "@/lib/redux/api/branchApiSlice";
import { isCompanyRole } from "@/lib/authz/permissions";
import { onKioskAddress } from "@/lib/shell/kioskAddress";
import { Loader } from "@/app/components/ui";

export default function KioskRedirect() {
  const router = useRouter();
  const { status, role, companyId, branchId, setActiveBranch } = useSession();
  const ready = status === "signedIn";
  const pick = ready && isCompanyRole(role) && (onKioskAddress() || !branchId);
  const branchesQ = useGetBranchesQuery(pick && companyId ? companyId : skipToken);
  useRetryOnError(branchesQ);
  const branches = useMemo(() => [...(branchesQ.data || [])].sort((a, b) => String(a.name).localeCompare(String(b.name))), [branchesQ.data]);

  // one branch only: nothing to pick
  const to = !ready ? null : pick ? (branches.length === 1 ? branches[0].id : null) : branchId;
  useEffect(() => {
    // a login with no branch has no kiosk to open
    if (ready && !pick && !branchId) router.replace("/");
    if (!to) return;
    if (pick) setActiveBranch(to);
    router.replace(`/kiosk/${to}`);
  }, [ready, to, pick, branchId, router, setActiveBranch]);

  if (!pick || to || branchesQ.isLoading || (!branchesQ.data && !branchesQ.isError)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <Loader label="Opening the kiosk" />
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-bg px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-xl space-y-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-subtle">Attendance kiosk</p>
          <h1 className="text-2xl font-bold text-fg">Which branch is this tablet at?</h1>
          <p className="mt-1 text-sm text-muted">Only that branch&apos;s staff can clock in on it.</p>
        </div>
        {branches.length ? (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {branches.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveBranch(b.id);
                    router.push(`/kiosk/${b.id}`);
                  }}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-surface-2"
                >
                  <Building2 className="size-5 shrink-0 text-brand" />
                  <span className="min-w-0 flex-1 truncate font-semibold text-fg">{b.name}</span>
                  <ChevronRight className="size-4 shrink-0 text-subtle" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{branchesQ.isError ? "Couldn't load the branches. Check the internet and open this page again." : "No branches yet. Add one in Finance first."}</p>
        )}
      </div>
    </main>
  );
}
