"use client";

import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";

/** 首个 tooltip 的 hover 延迟（防误触发） */
const FIRST_DELAY = 500;
/** 关闭后此窗口内再触发：即时显示且无动画（工具栏加速感，emil-skills 规格） */
const INSTANT_GRACE = 1500;
/** 浮层与触发器间距 */
const GAP = 6;
/** 视口边缘最小留白 */
const EDGE = 8;

// 模块级共享：最近一次关闭时刻。跨实例记录，才能在相邻按钮间实现「首个延迟、后续即时」。
let lastClosedAt = 0;

/** 触摸设备不渲染任何 tooltip 逻辑（title 语义由触发器自身 aria-label 承担） */
function hoverCapable() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

interface TriggerProps {
  onMouseEnter?: React.MouseEventHandler;
  onMouseLeave?: React.MouseEventHandler;
  onFocus?: React.FocusEventHandler;
  onBlur?: React.FocusEventHandler;
  onPointerDown?: React.PointerEventHandler;
  "aria-describedby"?: string;
}

export interface TooltipProps {
  label: string;
  /** 单个可交互触发元素（图标按钮）；截断提示类场景请继续用原生 title */
  children: React.ReactElement<TriggerProps>;
}

/**
 * 图标按钮 tooltip（自写，不引库）：hover 与键盘 focus 触发；首个 500ms 延迟，
 * 关闭后 1.5s 内再触发即时且无动画；上方居中、越界翻下方并水平钳制在视口内；
 * 仅 hover+fine 指针设备生效，移动端零渲染。浮层 role="tooltip" + aria-describedby。
 */
export function Tooltip({ label, children }: TooltipProps) {
  const id = useId();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0, below: false });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  // 聚焦模态跟踪：focus 若紧随本元素 pointerdown，判为鼠标聚焦（不弹）；
  // 否则视为键盘聚焦（立即弹）。比 :focus-visible 匹配更确定（jsdom/浏览器行为一致）。
  const pointerDownAtRef = useRef(0);

  const show = useCallback((trigger: Element, immediate: boolean) => {
    const r = trigger.getBoundingClientRect();
    const below = r.top < 44 + GAP;
    setPos({
      x: r.left + r.width / 2,
      y: below ? r.bottom + GAP : r.top - GAP,
      below,
    });
    setInstant(immediate);
    setOpen(true);
  }, []);

  const hide = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen((o) => {
      if (o) lastClosedAt = Date.now();
      return false;
    });
  }, []);

  // 卸载清理挂起的显示定时器
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  // 打开期间监听 Esc
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, hide]);

  // 出现后按实际宽度做视口水平钳制（右上角按钮的浮层不许溢出屏幕）
  useLayoutEffect(() => {
    if (!open || !tipRef.current) return;
    const half = tipRef.current.offsetWidth / 2;
    setPos((p) => {
      const min = EDGE + half;
      const max = window.innerWidth - EDGE - half;
      const x = Math.min(Math.max(p.x, min), max);
      return x === p.x ? p : { ...p, x };
    });
  }, [open, label]);

  // 处理器全部经 useCallback 提升：既保证引用稳定，也让 react-hooks 规则能把
  // cloneElement 注入的函数正确归类为事件处理器（内联写法会被当作渲染期执行而误报）。
  const child = children;
  const {
    onMouseEnter: childEnter,
    onMouseLeave: childLeave,
    onFocus: childFocus,
    onBlur: childBlur,
    onPointerDown: childPointerDown,
  } = child.props;

  const onMouseEnter = useCallback(
    (e: React.MouseEvent) => {
      childEnter?.(e);
      if (!hoverCapable()) return;
      const target = e.currentTarget;
      if (Date.now() - lastClosedAt < INSTANT_GRACE) {
        show(target, true);
      } else {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => show(target, false), FIRST_DELAY);
      }
    },
    [childEnter, show],
  );
  const onMouseLeave = useCallback(
    (e: React.MouseEvent) => {
      childLeave?.(e);
      hide();
    },
    [childLeave, hide],
  );
  const onFocus = useCallback(
    (e: React.FocusEvent) => {
      childFocus?.(e);
      // 仅键盘焦点触发（鼠标点击带来的 focus 不弹），无延迟
      if (Date.now() - pointerDownAtRef.current > 300) {
        show(e.currentTarget, false);
      }
    },
    [childFocus, show],
  );
  const onBlur = useCallback(
    (e: React.FocusEvent) => {
      childBlur?.(e);
      hide();
    },
    [childBlur, hide],
  );
  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      childPointerDown?.(e);
      pointerDownAtRef.current = Date.now();
      // 点下即藏：动作本身已确认意图，浮层留着是噪音
      hide();
    },
    [childPointerDown, hide],
  );

  // cloneElement 只把 handler 存进新元素 props、不会渲染期调用；react-hooks/refs
  // 无法建模 cloneElement，将「闭包含 ref 的 handler 传入未知函数」按渲染期访问误报。
  // eslint-disable-next-line react-hooks/refs
  const trigger = cloneElement(child, {
    "aria-describedby": open ? id : child.props["aria-describedby"],
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
    onPointerDown,
  });

  const zero = instant || reduce;
  return (
    <>
      {trigger}
      {open &&
        createPortal(
          <AnimatePresence>
            <motion.div
              ref={tipRef}
              role="tooltip"
              id={id}
              className="pointer-events-none fixed z-[70] whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-medium text-canvas shadow-md"
              style={{
                left: pos.x,
                top: pos.y,
                // 居中/贴边用独立 translate 属性，与 FM 动画的 transform 叠加互不干扰
                translate: `-50% ${pos.below ? "0" : "-100%"}`,
                transformOrigin: pos.below ? "top center" : "bottom center",
              }}
              initial={{ opacity: 0, transform: "scale(0.97)" }}
              animate={{ opacity: 1, transform: "scale(1)" }}
              exit={{
                opacity: 0,
                transition: { duration: zero ? 0 : DUR.overlayOut },
              }}
              transition={{
                duration: zero ? 0 : 0.125,
                ease: EASE_OUT_STRONG,
              }}
            >
              {label}
            </motion.div>
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
