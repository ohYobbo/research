"use client";

import { createContext, useCallback, useContext, useMemo, useRef } from "react";

/**
 * 「把一段文字投进输入框」的通道。
 *
 * 用途：侧边栏的热榜抽屉与聊天输入框在组件树上没有共同的状态持有者
 * （输入框在 page 子树深处、抽屉在外壳侧栏），需要一条不靠层层传 prop 的通路。
 *
 * 走**登记回调**而不是「provider 存一段 pending 文本 + 输入框 effect 里消费」：
 * 后者要在 effect 里 setState（项目 lint 明令禁止的 `set-state-in-effect`），
 * 而且多一个「已投递未消费」的中间态要维护。登记式与项目里已有的
 * 「向上层登记取值器（传 null 注销）」是同一个路子。
 *
 * 两条行为约定：
 * - **只填，不发送**：热榜条目是外部平台 UGC，得让用户看清将要发出的内容；
 * - **不覆盖已有输入**：用户可能正打着字，追加而不是替换（见 PromptInput 的实现）。
 */
export interface ComposerInbox {
  /** 投一段文字给输入框；没有输入框在监听时静默丢弃 */
  push: (text: string) => void;
  /** 输入框登记接收器；传 null 注销 */
  register: (receive: ((text: string) => void) | null) => void;
}

const ComposerInboxContext = createContext<ComposerInbox | null>(null);

export function ComposerInboxProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const receiverRef = useRef<((text: string) => void) | null>(null);

  const push = useCallback((text: string) => {
    const trimmed = text.trim();
    if (trimmed) receiverRef.current?.(trimmed);
  }, []);

  const register = useCallback((receive: ((text: string) => void) | null) => {
    receiverRef.current = receive;
  }, []);

  const value = useMemo<ComposerInbox>(
    () => ({ push, register }),
    [push, register],
  );

  return (
    <ComposerInboxContext.Provider value={value}>
      {children}
    </ComposerInboxContext.Provider>
  );
}

/** 取通道；不在 Provider 内时返回 null（分享页等受限外壳就是这种情况） */
export function useComposerInbox(): ComposerInbox | null {
  return useContext(ComposerInboxContext);
}
