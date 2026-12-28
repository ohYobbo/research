"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface HistoryContextValue {
  /** 自增版本号：变化即触发侧边栏会话列表重新拉取 */
  version: number;
  /** 触发一次列表刷新（如某轮会话保存后，让新会话出现 / 重排到最前） */
  refresh: () => void;
}

const HistoryContext = createContext<HistoryContextValue | null>(null);

/**
 * 历史列表刷新信号：侧边栏（layout，持久）与主聊天区（page）分属不同子树，
 * 无法共享 React state，用此 context 在保存后通知侧边栏刷新。
 */
export function HistoryProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const value = useMemo(() => ({ version, refresh }), [version, refresh]);
  return (
    <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>
  );
}

export function useHistory(): HistoryContextValue {
  const ctx = useContext(HistoryContext);
  if (!ctx) throw new Error("useHistory 必须在 HistoryProvider 内使用");
  return ctx;
}
