import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { createPortal } from 'react-dom';

export interface WorkspaceContentSlot {
  label: string;
  count?: number;
}

export interface WorkspaceSidebarContextValue {
  isWorkspaceActive: boolean;
  sidebarOpen: boolean;
  activePane: 'files' | 'contents';
  effectivePane: 'files' | 'contents';
  portalHost: HTMLDivElement | null;
  contentSlot: WorkspaceContentSlot | null;
  registerContentSlot: (slot: WorkspaceContentSlot | null) => void;
  setActivePane: (pane: 'files' | 'contents') => void;
  toggleContentsPane: () => void;
  closeSidebar: () => void;
}

export const WorkspaceSidebarContext = createContext<WorkspaceSidebarContextValue | null>(null);

interface UseWorkspaceSidebarSlotOptions {
  label: string;
  count?: number;
  available: boolean;
  localOpen: boolean;
  setLocalOpen: (updater: boolean | ((prev: boolean) => boolean)) => void;
}

export interface WorkspaceSidebarSlotResult {
  isPortaled: boolean;
  portalHost: HTMLDivElement | null;
  effectiveOpen: boolean;
  activePane: 'files' | 'contents';
  toggleSidebar: () => void;
  renderSidebar: (node: ReactNode) => ReactNode;
}

export function useWorkspaceSidebarSlot({
  label,
  count,
  available,
  localOpen,
  setLocalOpen,
}: UseWorkspaceSidebarSlotOptions): WorkspaceSidebarSlotResult {
  const ctx = useContext(WorkspaceSidebarContext);
  const registerContentSlot = ctx?.registerContentSlot;
  const isWorkspaceActive = Boolean(ctx?.isWorkspaceActive);

  useEffect(() => {
    if (!registerContentSlot) return;
    if (!isWorkspaceActive || !available) {
      registerContentSlot(null);
      return;
    }
    registerContentSlot({ label, count });
    return () => {
      registerContentSlot(null);
    };
  }, [registerContentSlot, isWorkspaceActive, available, label, count]);

  const portalHost = ctx?.portalHost ?? null;
  const isPortaled = Boolean(isWorkspaceActive && available && portalHost);

  const effectiveOpen = isPortaled
    ? Boolean(ctx!.sidebarOpen && ctx!.effectivePane === 'contents')
    : localOpen;

  const toggleSidebar = () => {
    if (isPortaled) {
      ctx!.toggleContentsPane();
    } else {
      setLocalOpen((prev) => !prev);
    }
  };

  const renderSidebar = (node: ReactNode): ReactNode => {
    if (isPortaled && portalHost) {
      return createPortal(node, portalHost);
    }
    return node;
  };

  return {
    isPortaled,
    portalHost: isPortaled ? portalHost : null,
    effectiveOpen,
    activePane: ctx?.effectivePane ?? 'files',
    toggleSidebar,
    renderSidebar,
  };
}
