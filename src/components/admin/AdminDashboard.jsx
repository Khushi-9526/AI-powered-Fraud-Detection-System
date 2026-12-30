import React, { useState } from 'react';
import { SystemConfiguration } from './SystemConfiguration.jsx';
import { DetectionReports } from './DetectionReports.jsx';
import { AlgorithmManagement } from './AlgorithmManagement.jsx';
import { CaseCollaborationPanel } from './CaseCollaborationPanel.jsx';
import { Sliders, BarChart3, Cpu, Users } from 'lucide-react';

export const AdminDashboard = ({
  systemConfig,
  transactions,
  alerts,
  models,
  activeModel,
  feedbacks,
  currentAdminName,
  authToken,
  backendConnected,
  onSaveConfig,
  onResetDefaults,
  onAddFeedback,
  onUpdateTransactionStatus,
  onUpdateActiveModel,
  onAddNewModel
}) => {
  const [activeTab, setActiveTab] = useState('REPORTS');

  return (
    <div className="space-y-4">
      {/* Admin Sub-navigation Header */}
      <div className="bg-white rounded-2xl p-1.5 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('REPORTS')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              activeTab === 'REPORTS'
                ? 'bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Detection Reports</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('COLLAB')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              activeTab === 'COLLAB'
                ? 'bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Team Cases &amp; XAI</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('CONFIG')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              activeTab === 'CONFIG'
                ? 'bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Configuration Settings</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ALGORITHM')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${
              activeTab === 'ALGORITHM'
                ? 'bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Algorithm Management</span>
          </button>
        </div>

        <div className="flex items-center gap-2 px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-50 rounded-lg border border-slate-200">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-semibold text-slate-800">Threat Engine Active</span>
          <span className="text-slate-300">·</span>
          <span className="text-teal-700 font-semibold">Real-Time Protection</span>
          <span className="text-slate-300">·</span>
          <span className="text-slate-500">v{systemConfig.version}</span>
        </div>
      </div>

      {/* Render Active View */}
      {activeTab === 'REPORTS' && (
        <DetectionReports
          transactions={transactions}
          onAddFeedback={onAddFeedback}
          onUpdateTransactionStatus={onUpdateTransactionStatus}
        />
      )}

      {activeTab === 'COLLAB' && (
        <CaseCollaborationPanel
          alerts={alerts}
          transactions={transactions}
          currentAdminName={currentAdminName}
          authToken={authToken}
          backendConnected={backendConnected}
        />
      )}

      {activeTab === 'CONFIG' && (
        <SystemConfiguration
          config={systemConfig}
          onSaveConfig={onSaveConfig}
          onResetDefaults={onResetDefaults}
        />
      )}

      {activeTab === 'ALGORITHM' && (
        <AlgorithmManagement
          models={models}
          activeModel={activeModel}
          feedbacks={feedbacks}
          transactions={transactions}
          onUpdateActiveModel={onUpdateActiveModel}
          onAddNewModel={onAddNewModel}
        />
      )}
    </div>
  );
};
