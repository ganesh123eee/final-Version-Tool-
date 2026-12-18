import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50],
  itemLabel = 'records',
  className
}) => {
  if (totalItems === 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(totalItems, safePage * pageSize);

  return (
    <div
      className={cn(
        'px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3 text-xs text-slate-600',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-3">
        <span className="tabular-nums">
          Showing <strong className="text-slate-900">{startItem}</strong>–<strong className="text-slate-900">{endItem}</strong> of{' '}
          <strong className="text-slate-900">{totalItems}</strong> {itemLabel}
        </span>
        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5 text-slate-500">
            <span>Rows:</span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="min-h-[40px] sm:min-h-0 h-9 sm:h-7 px-2.5 sm:px-2 bg-white border border-slate-200 rounded-md text-xs font-medium text-slate-700 outline-none focus:border-primary"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between sm:justify-end gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Previous page"
            className="min-h-[44px] sm:min-h-0 h-10 sm:h-8 px-3.5 sm:px-2.5 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 font-medium transition-colors"
          >
            <ChevronLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span>Prev</span>
          </button>
          <span className="px-2.5 font-medium text-slate-700 tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Next page"
            className="min-h-[44px] sm:min-h-0 h-10 sm:h-8 px-3.5 sm:px-2.5 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 font-medium transition-colors"
          >
            <span>Next</span>
            <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
