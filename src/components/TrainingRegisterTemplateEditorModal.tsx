import React, { useState } from 'react';
import { X, Save, Plus, Trash2, FileCheck, Mail, Calendar, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { TrainingRegisterTemplateConfig } from '../types';
import { trainingRegisterService } from '../services/trainingRegisterService';

interface TrainingRegisterTemplateEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: TrainingRegisterTemplateConfig;
  onSaved: (updatedConfig: TrainingRegisterTemplateConfig) => void;
  userId?: string;
}

export const TrainingRegisterTemplateEditorModal: React.FC<TrainingRegisterTemplateEditorModalProps> = ({
  isOpen,
  onClose,
  config,
  onSaved,
  userId
}) => {
  const [formData, setFormData] = useState<TrainingRegisterTemplateConfig>({ ...config });
  const [newMode, setNewMode] = useState('');
  const [newQaEmail, setNewQaEmail] = useState('');
  const [newItEmail, setNewItEmail] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen) return null;

  const handleAddMode = () => {
    if (!newMode.trim()) return;
    if (formData.availableModes.includes(newMode.trim())) {
      toast.error('Training mode already exists');
      return;
    }
    setFormData({
      ...formData,
      availableModes: [...formData.availableModes, newMode.trim()]
    });
    setNewMode('');
  };

  const handleRemoveMode = (mode: string) => {
    if (formData.availableModes.length <= 1) {
      toast.error('At least one training mode is required');
      return;
    }
    setFormData({
      ...formData,
      availableModes: formData.availableModes.filter((m) => m !== mode)
    });
  };

  const handleAddQaEmail = () => {
    if (!newQaEmail.trim() || !newQaEmail.includes('@')) {
      toast.error('Please provide a valid email address');
      return;
    }
    if (formData.qualityTeamEmails.includes(newQaEmail.trim())) return;
    setFormData({
      ...formData,
      qualityTeamEmails: [...formData.qualityTeamEmails, newQaEmail.trim()]
    });
    setNewQaEmail('');
  };

  const handleRemoveQaEmail = (email: string) => {
    setFormData({
      ...formData,
      qualityTeamEmails: formData.qualityTeamEmails.filter((e) => e !== email)
    });
  };

  const handleAddItEmail = () => {
    if (!newItEmail.trim() || !newItEmail.includes('@')) {
      toast.error('Please provide a valid email address');
      return;
    }
    if (formData.itTeamEmails.includes(newItEmail.trim())) return;
    setFormData({
      ...formData,
      itTeamEmails: [...formData.itTeamEmails, newItEmail.trim()]
    });
    setNewItEmail('');
  };

  const handleRemoveItEmail = (email: string) => {
    setFormData({
      ...formData,
      itTeamEmails: formData.itTeamEmails.filter((e) => e !== email)
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.documentCode.trim()) {
      toast.error('Document Code is required (e.g. OPS-TRG-REG)');
      return;
    }
    if (!formData.version.trim()) {
      toast.error('Template Version is required (e.g. V1.1.3)');
      return;
    }
    if (!formData.effectiveDate.trim()) {
      toast.error('Effective Date is required (e.g. 27-Jul-2026)');
      return;
    }

    setIsSaving(true);
    try {
      await trainingRegisterService.saveTemplateConfig(formData, userId);
      toast.success('Training Register Template specifications updated successfully');
      onSaved(formData);
      onClose();
    } catch (err) {
      console.error('Failed to save template config:', err);
      toast.error('Failed to update template configuration');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trg-template-cfg-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[92dvh] sm:max-h-[90dvh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50/80 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/15 text-primary flex items-center justify-center shrink-0">
              <FileCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="trg-template-cfg-title" className="font-semibold text-base text-slate-900 truncate">Configure Training Register Template</h3>
              <p className="text-xs text-slate-600 truncate">Standardized header, footer, metadata &amp; recipient workflows</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close template settings modal"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 hover:bg-slate-200/60 rounded-lg text-slate-500 hover:text-slate-900 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Form */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto touch-scroll p-4 sm:p-6 space-y-6">
          {/* Template Identification */}
          <div className="space-y-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-2">
              <Shield className="w-4 h-4 text-primary" /> SOP Template Metadata &amp; Footer Specifications
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="cfg-doc-code" className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Document Code <span className="text-rose-600">*</span>
                </label>
                <input
                  id="cfg-doc-code"
                  type="text"
                  value={formData.documentCode}
                  onChange={(e) => setFormData({ ...formData, documentCode: e.target.value })}
                  placeholder="e.g. OPS-TRG-REG"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  required
                />
              </div>

              <div>
                <label htmlFor="cfg-doc-ver" className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Template Version <span className="text-rose-600">*</span>
                </label>
                <input
                  id="cfg-doc-ver"
                  type="text"
                  value={formData.version}
                  onChange={(e) => setFormData({ ...formData, version: e.target.value })}
                  placeholder="e.g. V1.1.3"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  required
                />
              </div>

              <div>
                <label htmlFor="cfg-eff-date" className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Effective Date (DD-MMM-YYYY) <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cfg-eff-date"
                    type="text"
                    value={formData.effectiveDate}
                    onChange={(e) => setFormData({ ...formData, effectiveDate: e.target.value })}
                    placeholder="e.g. 27-Jul-2026"
                    className="w-full h-10 pl-9 pr-3 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    required
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="cfg-conf-text" className="text-xs font-semibold text-slate-700 block mb-1.5">
                Footer Confidentiality Text
              </label>
              <input
                id="cfg-conf-text"
                type="text"
                value={formData.confidentialText}
                onChange={(e) => setFormData({ ...formData, confidentialText: e.target.value })}
                placeholder="e.g. Confidential"
                className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>

            {/* Live Footer Preview */}
            <div className="bg-slate-50 p-3 rounded-lg border border-dashed border-slate-300 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 font-mono">
              <span className="break-words">{formData.documentCode || 'OPS-TRG-REG'} {formData.version || 'V1.1.3'} | Date: {formData.effectiveDate || '27-Jul-2026'}</span>
              <span className="font-semibold text-slate-900">{formData.confidentialText || 'Confidential'}</span>
              <span>Page 1 of 1</span>
            </div>
          </div>

          {/* Available Training Modes */}
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Dropdown Modes of Training
            </h4>
            <div className="flex gap-2">
              <input
                type="text"
                aria-label="New training mode"
                value={newMode}
                onChange={(e) => setNewMode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddMode();
                  }
                }}
                placeholder="Add new mode (e.g. Workshop Training)..."
                className="flex-1 h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
              <button
                type="button"
                onClick={handleAddMode}
                className="inline-flex items-center gap-1.5 px-3.5 h-10 bg-primary/10 text-primary border border-primary/20 hover:bg-primary/15 rounded-lg text-xs font-semibold transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Add Mode
              </button>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {formData.availableModes.map((mode) => (
                <div
                  key={mode}
                  className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-lg text-xs font-medium text-slate-800 border border-slate-200"
                >
                  <span>{mode}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveMode(mode)}
                    aria-label={`Remove mode ${mode}`}
                    className="text-slate-400 hover:text-rose-600 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Workflow Notification Recipients */}
          <div className="space-y-4 pt-4 border-t border-slate-200">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-2">
              <Mail className="w-4 h-4 text-primary" /> Post-Completion Notification Distribution
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              When all attendee signatures and the trainer signature are fully captured, completion notifications and registers are automatically dispatched to these teams:
            </p>

            {/* Quality Team Emails */}
            <div className="space-y-2">
              <label htmlFor="cfg-qa-email" className="text-xs font-semibold block text-slate-800">Quality Team Email List</label>
              <div className="flex gap-2">
                <input
                  id="cfg-qa-email"
                  type="email"
                  value={newQaEmail}
                  onChange={(e) => setNewQaEmail(e.target.value)}
                  placeholder="quality@company.com"
                  className="flex-1 h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <button
                  type="button"
                  onClick={handleAddQaEmail}
                  className="px-3.5 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
                >
                  Add Email
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {formData.qualityTeamEmails.map((email) => (
                  <span key={email} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs rounded-md border border-emerald-200">
                    {email}
                    <button type="button" onClick={() => handleRemoveQaEmail(email)} aria-label={`Remove QA email ${email}`}>
                      <X className="w-3 h-3 hover:text-rose-600" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {/* IT Team Emails */}
            <div className="space-y-2">
              <label htmlFor="cfg-it-email" className="text-xs font-semibold block text-slate-800">IT Team Email List</label>
              <div className="flex gap-2">
                <input
                  id="cfg-it-email"
                  type="email"
                  value={newItEmail}
                  onChange={(e) => setNewItEmail(e.target.value)}
                  placeholder="it@company.com"
                  className="flex-1 h-9 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <button
                  type="button"
                  onClick={handleAddItEmail}
                  className="px-3.5 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
                >
                  Add Email
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {formData.itTeamEmails.map((email) => (
                  <span key={email} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 text-xs rounded-md border border-blue-200">
                    {email}
                    <button type="button" onClick={() => handleRemoveItEmail(email)} aria-label={`Remove IT email ${email}`}>
                      <X className="w-3 h-3 hover:text-rose-600" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 px-4 sm:px-6 py-3.5 sm:py-4 pb-safe border-t border-slate-200 bg-slate-50/80 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-0 px-4 h-10 text-sm font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={handleSubmit}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-5 h-10 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {isSaving ? 'Saving...' : 'Save Template Settings'}
          </button>
        </div>
      </div>
    </div>
  );
};
