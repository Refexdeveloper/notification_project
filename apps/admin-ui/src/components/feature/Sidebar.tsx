import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { sidebarNavigationItems } from '@/config/backendSurface';
import { REFEXONE_LOGO_URL } from '@/constants/branding';
import { CEO_DASHBOARD_BRAND, isCeoDashboardsHost } from '@/lib/ceoDashboardUrls';
import { duration, easeOutExpo } from '@/lib/motion';
import { useAuth } from '@/hooks/AuthContext';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onHoverChange?: (hover: boolean) => void;
}

function SidebarToggleButton({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="w-9 h-9 rounded-lg border border-[#E5E7EB] text-[#64748B] hover:bg-[#E8F3FC] hover:text-[#0F6CBD] cursor-pointer active:scale-95 transition-colors flex items-center justify-center shrink-0"
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
    >
      {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
    </button>
  );
}

export default function Sidebar({ collapsed, onToggle, onHoverChange }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [hovered, setHovered] = useState<string | null>(null);

  const isActive = useCallback(
    (path: string) => {
      if (path === '/' || path === '/applications') {
        return location.pathname === '/' || location.pathname.startsWith('/applications');
      }
      return location.pathname.startsWith(path);
    },
    [location.pathname],
  );

  return (
    <motion.aside
      className={`ne-side fixed left-0 top-0 bottom-0 z-40 flex flex-col overflow-hidden border-r border-[#D7E6F4]/90 bg-white/95 backdrop-blur-md ${
        collapsed ? '' : 'shadow-[8px_0_28px_rgba(15,23,42,0.08)]'
      }`}
      initial={false}
      animate={{ width: collapsed ? 72 : 264 }}
      transition={{ duration: duration.base, ease: easeOutExpo }}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
    >
      <div
        className={`flex items-center h-14 shrink-0 border-b border-[#EEF2F7] ${
          collapsed ? 'justify-center px-2' : 'px-4'
        }`}
      >
        {isCeoDashboardsHost() ? (
          <p
            className={`font-semibold leading-tight text-[#1E293B] ${
              collapsed ? 'px-1 text-center text-[10px]' : 'text-[13px]'
            }`}
          >
            {CEO_DASHBOARD_BRAND}
          </p>
        ) : (
          <img
            src={REFEXONE_LOGO_URL}
            alt="refexOne"
            className={`object-contain transition-[width,height] duration-200 ${
              collapsed ? 'h-7 w-7' : 'h-8 w-auto max-w-[132px]'
            }`}
          />
        )}
      </div>

      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-3 px-2 space-y-0.5">
        {!collapsed && (
          <p className="px-3 mb-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#94A3B8]">
            Workspace
          </p>
        )}

        {sidebarNavigationItems(user?.role).map((item) => {
          const active = isActive(item.path);
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.path)}
              onMouseEnter={() => setHovered(item.id)}
              onMouseLeave={() => setHovered(null)}
              className={`relative w-full flex items-center rounded-[10px] transition-[background-color,color] duration-150 ease-out cursor-pointer active:scale-[0.98] ${
                collapsed ? 'justify-center h-11' : 'gap-3 px-3 py-2.5 min-h-[44px]'
              } ${
                active
                  ? 'bg-[#EEF5FF] text-[#3977BE]'
                  : 'text-[#64748B] hover:text-[#1E293B] hover:bg-[#F8FAFC]'
              }`}
            >
              {active && (
                <span
                  className={`absolute w-[3px] rounded-r-full bg-[#3977BE] ${
                    collapsed
                      ? 'left-0 top-[10px] bottom-[10px]'
                      : 'left-0 top-2 bottom-2'
                  }`}
                  aria-hidden
                />
              )}
              <Icon
                className={`shrink-0 ${collapsed ? 'w-5 h-5' : 'w-5 h-5'}`}
                strokeWidth={active ? 2.2 : 1.85}
              />
              {!collapsed && (
                <span className="text-left min-w-0 flex-1">
                  <span className="block text-sm font-semibold leading-tight truncate">
                    {item.label}
                  </span>
                  <span className="block text-[10px] text-[#94A3B8] font-medium leading-tight mt-0.5 truncate">
                    {item.hint}
                  </span>
                </span>
              )}
              {collapsed && hovered === item.id && (
                <div
                  className="absolute left-[calc(100%+8px)] top-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-lg bg-[#1E293B] text-white text-xs font-medium whitespace-nowrap z-50 shadow-md pointer-events-none"
                  role="tooltip"
                >
                  {item.label}
                </div>
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 mt-auto border-t border-[#EEF2F7]">
        <div className={`h-12 flex items-center ${collapsed ? 'justify-center' : 'justify-end px-2.5'}`}>
          <SidebarToggleButton collapsed={collapsed} onToggle={onToggle} />
        </div>
      </div>
    </motion.aside>
  );
}
