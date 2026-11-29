import React, { useMemo, useState } from 'react';
import { FraudAlert, Transaction } from '../../types/fraud';
import { authorizedFetch } from '../../services/authClient';
import {
  Users,
  Sparkles,
  Send,
  Download,
  UserCheck,
  MessageSquare,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert
} from 'lucide-react';

interface CaseNoteItem {
  id: string;
  alertId: string;
  authorName: string;
  content: string;
  tag: 'INVESTIGATION' | 'ESCALATION' | 'HANDOFF' | 'VERDICT';
  createdAt: string;
}

interface Props {
  alerts: FraudAlert[];
  transactions: Transaction[];
  currentAdminName: string;
  authToken?: string;
  backendConnected?: boolean;
}

const SOC_TEAM_ANALYSTS = [
  'Sarah Vance (Chief Risk Officer)',
  'David Chen (Lead Anomaly Engineer)',
  'Elena Morales (Fraud Ops Analyst)',
  'Marcus Reid (Sanctions Compliance)'
];

export const CaseCollaborationPanel: React.FC<Props> = ({
  alerts,
  transactions,
  currentAdminName,
  authToken = '',
  backendConnected = false
}) => {
  const [selectedAlertId, setSelectedAlertId] = useState<string>(alerts[0]?.id || '');
  const [assignments, setAssignments] = useState<Record<string, { analyst: string; status: 'OPEN' | 'INVESTIGATING' | 'ESCALATED' | 'RESOLVED' }>>({});
  const [notesByAlert, setNotesByAlert] = useState<Record<string, CaseNoteItem[]>>({});
  const [noteInput, setNoteInput] = useState('');
  const [noteTag, setNoteTag] = useState<CaseNoteItem['tag']>('INVESTIGATION');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedAlert = useMemo(
    () => alerts.find(a => a.id === selectedAlertId) || alerts[0] || null,
    [alerts, selectedAlertId]
  );

  const linkedTransaction = useMemo(
    () => (selectedAlert ? transactions.find(t => t.id === selectedAlert.transactionId) || null : null),
    [selectedAlert, transactions]
  );

  // Explainable AI (XAI) attribution calculation matching Java FraudDetectionEngine.explainTransaction()
  const xaiBreakdown = useMemo(() => {
    if (!linkedTransaction) return null;
    const rb = linkedTransaction.riskBreakdown;
    const weighted = [
      { label: 'Amount Deviation', weight: rb.amountRisk * 0.25 },
      { label: 'Transaction Velocity', weight: rb.velocityRisk * 0.25 },
      { label: 'Geolocation & Sanctions', weight: rb.geoRisk * 0.20 },
      { label: 'Merchant Category', weight: rb.merchantRisk * 0.10 },
      { label: 'Device & Proxy Integrity', weight: rb.deviceRisk * 0.10 },
      { label: 'Behavioral Ensemble', weight: rb.behavioralRisk * 0.10 }
    ];
    const total = weighted.reduce((acc, item) => acc + item.weight, 0);
    const items = weighted.map(item => ({
      label: item.label,
      points: Math.round(item.weight),
      percent: total > 0 ? Math.round((item.weight / total) * 1000) / 10 : 0
    }));
    const sorted = [...items].sort((a, b) => b.percent - a.percent);
    const primary = sorted[0];
    const reducedScore = Math.max(0, linkedTransaction.riskScore - primary.points);

    return {
      items,
      primaryDriver: primary.label,
      counterfactual:
        linkedTransaction.isFraud || linkedTransaction.status === 'BLOCKED' || linkedTransaction.status === 'FLAGGED'
          ? `Primary driver "${primary.label}" contributed ~${primary.points} points (${primary.percent}%). Resolving this signal via cardholder verification or trusted device confirmation would lower the composite score to ~${reducedScore}.`
          : 'Transaction satisfies institutional risk thresholds; no manual intervention required.'
    };
  }, [linkedTransaction]);

  const activeAssignment = selectedAlert
    ? assignments[selectedAlert.id] || { analyst: SOC_TEAM_ANALYSTS[0], status: 'OPEN' as const }
    : { analyst: SOC_TEAM_ANALYSTS[0], status: 'OPEN' as const };

  const activeNotes = selectedAlert ? notesByAlert[selectedAlert.id] || [] : [];

  const handleAssignCase = async (analyst: string, status: 'OPEN' | 'INVESTIGATING' | 'ESCALATED' | 'RESOLVED') => {
    if (!selectedAlert) return;

    if (backendConnected && authToken) {
      try {
        await authorizedFetch(`/api/v1/admin/cases/${encodeURIComponent(selectedAlert.id)}/assign`, authToken, {
          method: 'PATCH',
          body: JSON.stringify({ assignedAnalyst: analyst, workflowStatus: status })
        });
      } catch {
        // Fallback to local state if backend is unreachable
      }
    }

    setAssignments(prev => ({ ...prev, [selectedAlert.id]: { analyst, status } }));
    const handoffNote: CaseNoteItem = {
      id: `NOTE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      alertId: selectedAlert.id,
      authorName: currentAdminName,
      content: `Assigned case to ${analyst} with workflow status ${status}.`,
      tag: 'HANDOFF',
      createdAt: new Date().toLocaleTimeString()
    };
    setNotesByAlert(prev => ({
      ...prev,
      [selectedAlert.id]: [...(prev[selectedAlert.id] || []), handoffNote]
    }));
    setStatusMessage(`Case ${selectedAlert.id} updated (${status} · ${analyst.split(' ')[0]}).`);
    setTimeout(() => setStatusMessage(null), 3500);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert || noteInput.trim().length < 3) return;

    if (backendConnected && authToken) {
      try {
        await authorizedFetch(`/api/v1/admin/cases/${encodeURIComponent(selectedAlert.id)}/notes`, authToken, {
          method: 'POST',
          body: JSON.stringify({ content: noteInput.trim(), tag: noteTag })
        });
      } catch {
        // Fallback to local state if backend is unreachable
      }
    }

    const created: CaseNoteItem = {
      id: `NOTE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      alertId: selectedAlert.id,
      authorName: currentAdminName,
      content: noteInput.trim(),
      tag: noteTag,
      createdAt: new Date().toLocaleTimeString()
    };
    setNotesByAlert(prev => ({
      ...prev,
      [selectedAlert.id]: [...(prev[selectedAlert.id] || []), created]
    }));
    setNoteInput('');
  };

  const escapeCsvCell = (raw: string) => {
    const cleaned = raw.replace(/[\r\n]+/g, ' ');
    const safe = /^[=+\-@\t]/.test(cleaned) ? `'${cleaned}` : cleaned;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleExportCsv = async () => {
    if (backendConnected && authToken) {
      try {
        const res = await authorizedFetch('/api/v1/admin/reports/export.csv', authToken, { method: 'GET' });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'fraud-audit-report.csv';
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
      } catch {
        // Fall through to client-side formula-safe CSV generation
      }
    }

    const header = 'TransactionID,UserID,UserName,Amount,Currency,Category,Merchant,Country,RiskScore,Status,IsFraud\n';
    const rows = transactions
      .map(tx =>
        [
          escapeCsvCell(tx.id),
          escapeCsvCell(tx.userId),
          escapeCsvCell(tx.userName),
          tx.amount.toFixed(2),
          escapeCsvCell(tx.currency),
          escapeCsvCell(tx.category),
          escapeCsvCell(tx.merchantOrRecipient),
          escapeCsvCell(tx.location.country),
          tx.riskScore.toString(),
          escapeCsvCell(tx.status),
          String(tx.isFraud)
        ].join(',')
      )
      .join('\n');

    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fraud-audit-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Top Action Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-teal-50 border border-teal-200 text-teal-700">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">SOC Team Case Collaboration &amp; Explainable AI (XAI)</h2>
            <p className="text-xs text-slate-600">
              Assign fraud cases across analysts, record timestamped handoff notes, inspect XAI risk drivers, and export formula-safe CSV audit reports.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 shadow-xs transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Audit CSV</span>
        </button>
      </div>

      {statusMessage && (
        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Alert Queue */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">Active Case Queue</h3>
            <span className="text-[11px] font-mono text-slate-500">{alerts.length} cases</span>
          </div>

          <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
            {alerts.map(alert => {
              const assign = assignments[alert.id];
              const isSelected = selectedAlert?.id === alert.id;
              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => setSelectedAlertId(alert.id)}
                  className={`w-full text-left p-3 rounded-xl border transition-all space-y-1 ${
                    isSelected
                      ? 'bg-teal-50/70 border-teal-500 ring-1 ring-teal-500/20'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 truncate">{alert.title}</span>
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                        alert.severity === 'CRITICAL'
                          ? 'bg-rose-100 text-rose-800'
                          : alert.severity === 'HIGH'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {alert.riskScore}/100
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>{alert.userName}</span>
                    <span className="font-mono text-[10px] text-teal-700 font-semibold">
                      {assign?.status || 'OPEN'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: XAI Attribution + Team Handoff */}
        <div className="lg:col-span-8 space-y-4">
          {selectedAlert ? (
            <>
              {/* Explainable AI (XAI) Card */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-cyan-600" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Explainable AI (XAI) Attribution — {selectedAlert.transactionId}
                    </h3>
                  </div>
                  {xaiBreakdown && (
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200">
                      Primary Driver: {xaiBreakdown.primaryDriver}
                    </span>
                  )}
                </div>

                {xaiBreakdown ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {xaiBreakdown.items.map(item => (
                        <div key={item.label} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-700">{item.label}</span>
                            <span className="font-mono font-bold text-slate-900">{item.percent}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-teal-500 to-cyan-600"
                              style={{ width: `${Math.min(100, item.percent)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block mb-0.5">Counterfactual Guidance</span>
                        <span>{xaiBreakdown.counterfactual}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    No linked transaction payload found for this alert.
                  </p>
                )}
              </div>

              {/* Analyst Assignment & Collaboration Notes */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-teal-600" />
                    <h3 className="text-sm font-bold text-slate-900">Analyst Assignment &amp; Handoff Thread</h3>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">Case ID: {selectedAlert.id}</span>
                </div>

                {/* Assignment Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">Assigned SOC Analyst</label>
                    <select
                      value={activeAssignment.analyst}
                      onChange={e => handleAssignCase(e.target.value, activeAssignment.status)}
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500"
                    >
                      {SOC_TEAM_ANALYSTS.map(name => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">Case Workflow Status</label>
                    <select
                      value={activeAssignment.status}
                      onChange={e =>
                        handleAssignCase(
                          activeAssignment.analyst,
                          e.target.value as 'OPEN' | 'INVESTIGATING' | 'ESCALATED' | 'RESOLVED'
                        )
                      }
                      className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-teal-500"
                    >
                      <option value="OPEN">OPEN</option>
                      <option value="INVESTIGATING">INVESTIGATING</option>
                      <option value="ESCALATED">ESCALATED</option>
                      <option value="RESOLVED">RESOLVED</option>
                    </select>
                  </div>
                </div>

                {/* Notes List */}
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activeNotes.length === 0 ? (
                    <div className="p-3 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500 flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-slate-400" />
                      <span>No investigation notes yet. Record findings or assign a teammate to start the audit trail.</span>
                    </div>
                  ) : (
                    activeNotes.map(note => (
                      <div key={note.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-800">{note.authorName}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 font-mono text-[10px] font-semibold">
                              {note.tag}
                            </span>
                            <span className="text-slate-400 font-mono text-[10px]">{note.createdAt}</span>
                          </div>
                        </div>
                        <p className="text-xs text-slate-700">{note.content}</p>
                      </div>
                    ))
                  )}
                </div>

                {/* Add Note Form */}
                <form onSubmit={handleAddNote} className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={noteTag}
                    onChange={e => setNoteTag(e.target.value as CaseNoteItem['tag'])}
                    className="px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-medium"
                  >
                    <option value="INVESTIGATION">INVESTIGATION</option>
                    <option value="HANDOFF">HANDOFF</option>
                    <option value="ESCALATION">ESCALATION</option>
                    <option value="VERDICT">VERDICT</option>
                  </select>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={noteInput}
                    onChange={e => setNoteInput(e.target.value)}
                    placeholder="Add analyst investigation note or shift handoff..."
                    className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-teal-500 focus:bg-white"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-700 hover:to-cyan-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Post Note</span>
                  </button>
                </form>
              </div>
            </>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <ShieldAlert className="w-6 h-6 text-slate-400" />
              <span>No fraud alerts available for collaboration.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
